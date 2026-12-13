import mongoose from 'mongoose';
import joi from 'joi';
import { Reservation } from '../models/Reservation.js';
import { Item } from '../models/Item.js';
import { User } from '../models/User.js';
import { Payment } from '../models/Payment.js';
import { DamageReport } from '../models/DamageReport.js';
import { uploadPhotos, deletePhotos } from '../services/photoUpload.js';
import { MAX_PHOTOS } from '../middleware/uploadItemPhotos.js';
import { recalculateTrustScore } from '../services/trustScoreService.js';
import { rewardReferralIfEligible } from '../services/referralService.js';
import { awardRentalPoints, returnRedeemedPoints } from '../services/loyaltyService.js';
import { notify, notifyReservationConfirmed, notifyReservationRejected, notifyWishlistItemAvailable } from '../services/notificationService.js';
import { decideExtension, getPendingExtensions } from '../services/extensionService.js';
import { CheckoutError } from '../utils/CheckoutError.js';
import { chargeLateFeeForReturn } from '../services/lateFeeService.js';
import { checkWaitlistAvailability, releaseWaitlistEntry } from '../services/waitlistAvailability.js';
import { promoteWaitlistAfterCancellation } from '../services/waitlistPromotion.js';
import { getCollectedReservationDeposit } from '../services/reservationCancellationService.js';

// Finds the reservation and checks that it belongs to this lender and has one of the allowed statuses.
// Returns { reservation } or { status, message } for the error response.
async function findLenderReservation(id, lenderId, allowedStatuses, action) {
    const reservation = await Reservation.findById(id);
    if (!reservation) return { status: 404, message: 'Reservation not found' };
    if (reservation.lender !== lenderId) return { status: 403, message: 'You do not have permission to update this reservation' };
    if (!allowedStatuses.includes(reservation.status)) {
        return { status: 409, message: `Only ${allowedStatuses.join(' or ')} reservations can ${action}` };
    }
    return { reservation };
}

// GET /api/lender/reservations            pending requests to approve or reject (oldest first)
// GET /api/lender/reservations?view=accepted   approved and in-progress bookings of the lender's items (soonest first)
const LENDER_VIEWS = {
    pending: { status: 'pending', sort: { createdAt: 1 } },
    accepted: { status: { $in: ['upcoming', 'active'] }, sort: { startDate: 1 } },
    completed: { status: 'completed', sort: { startDate: -1 } },
};

export async function listIncomingReservations(req, res, next) {
    try {
        const view = LENDER_VIEWS[req.query.view ?? 'pending'];
        if (!view) return res.status(400).json({ message: 'view must be pending, accepted or completed' });
        const reservations = await Reservation.find({ lender: req.user.id, status: view.status })
            .sort(view.sort)
            .populate('item', 'name photos')
            .populate('borrower', 'username profile.name')
            .lean();

        res.status(200).json({ reservations });
    } catch (error) {
        next(error);
    }
}

async function decideIncomingReservation(req, res, next, decision) {
    let session;
    try {
        const { reservation, status, message } = await findLenderReservation(
            req.params.id, req.user.id, ['pending'], `be ${decision}`
        );
        if (!reservation) return res.status(status).json({ message });

        const approved = decision === 'approved';
        if (approved && new Date(reservation.startDate) <= new Date()) {
            return res.status(409).json({ message: 'This request has expired. Decline it to refund the borrower.' });
        }
        const nextStatus = approved ? 'upcoming' : 'rejected';
        const fee = reservation.delivery?.feeCollected ? reservation.delivery.fee : 0;
        let refund = 0;
        let updated = null;

        session = await mongoose.startSession();
        await session.withTransaction(async () => {
            if (approved) {
                const locked = await Item.updateOne({ _id: reservation.item }, { $inc: { checkoutVersion: 1 } }, { session });
                if (!locked.matchedCount || await Reservation.findOverlap(
                    reservation.item, reservation.startDate, reservation.endDate, session, reservation._id, false
                )) {
                    throw new CheckoutError(409, 'ITEM_ALREADY_RESERVED', 'The item is unavailable for these dates.');
                }
                await checkWaitlistAvailability({ _id: reservation.item, owner: req.user.id },
                    reservation.borrower, reservation.startDate, reservation.endDate, session);
            }
            updated = await Reservation.findOneAndUpdate(
                { _id: reservation._id, lender: req.user.id, status: 'pending' },
                { $set: { status: nextStatus } },
                { new: true, session }
            );
            if (!updated) return;
            await releaseWaitlistEntry(reservation, session);

            if (!approved) {
                const deposit = await getCollectedReservationDeposit(reservation, session);
                refund = Math.round((deposit + fee) * 100) / 100;
            }
            if (!approved && refund > 0) {
                await User.updateOne({ _id: reservation.borrower }, { $inc: { wallet: refund } }, { session });
                await Payment.create([{
                    user: reservation.borrower,
                    reservation: reservation._id,
                    type: 'deposit-refund',
                    amount: refund,
                    direction: 'receive',
                    method: 'wallet',
                    description: `Deposit returned for rejected reservation ${reservation._id}`,
                }], { session });
            }
            // the delivery fee was refunded, so the loyalty points spent on it come back too
            if (!approved) await returnRedeemedPoints(reservation._id, session);
        });

        if (!updated) return res.status(409).json({ message: 'Only pending reservations can be approved or rejected' });
        await notifyAfterCommit(`notify reservation ${decision}`, updated._id, () =>
            approved ? notifyReservationConfirmed(updated) : notifyReservationRejected(updated, refund)
        );
        if (!approved) await notifyAfterCommit('notify next waitlist member', updated._id, () => promoteWaitlistAfterCancellation(updated));
        res.status(200).json(approved ? { reservation: updated } : { reservation: updated, refunded: refund });
    } catch (error) {
        if (error instanceof CheckoutError) return res.status(error.statusCode).json({ error: error.code, message: error.message });
        next(error);
    } finally {
        await session?.endSession();
    }
}

// PATCH /api/lender/reservations/:id/approve
export async function approveReservation(req, res, next) {
    return decideIncomingReservation(req, res, next, 'approved');
}

// PATCH /api/lender/reservations/:id/reject
export async function rejectReservation(req, res, next) {
    return decideIncomingReservation(req, res, next, 'rejected');
}

// after commit so a failed notify never rolls back pickup/return, and prefs/email can run
async function notifyAfterCommit(label, about, work) {
    try {
        await work();
    } catch (error) {
        console.error(`failed to ${label} for ${about}`, error);
    }
}

// PATCH /api/lender/reservations/:id/pickup
export async function markPickedUp(req, res, next) {
    try {
        const { reservation, status, message } = await findLenderReservation(req.params.id, req.user.id, ['upcoming'], 'be marked as picked up');
        if (!reservation) return res.status(status).json({ message });

        reservation.status = 'active';
        // set only this field, so pickup photos added before the handover are kept
        reservation.handover.pickedUpAt = new Date();
        await reservation.save();

        await notifyAfterCommit('notify pickup', reservation._id, () => notify(reservation.borrower, {
            type: 'other',
            subject: 'Item picked up',
            reservation: reservation._id,
            message: 'Your lender marked the item as picked up. Enjoy!',
        }));

        res.status(200).json({ reservation });
    } catch (error) {
        next(error);
    }
}

// PATCH /api/lender/reservations/:id/return
// Marks the item as returned in good condition and refunds the deposit to the borrower's wallet.
export async function markReturnedGood(req, res, next) {
    let session;
    try {
        const { reservation, status, message } = await findLenderReservation(req.params.id, req.user.id, ['active'], 'be marked as returned');
        if (!reservation) return res.status(status).json({ message });

        let refund = 0;
        let pointsEarned = 0;
        let updated = null;

        session = await mongoose.startSession();
        await session.withTransaction(async () => {
            // the status filter stops a second click from refunding twice
            updated = await Reservation.findOneAndUpdate(
                { _id: reservation._id, status: 'active' },
                { $set: { status: 'completed', 'handover.returnedAt': new Date(), 'handover.returnCondition': 'good' } },
                { new: true, session }
            );
            if (!updated) return;
            refund = await getCollectedReservationDeposit(updated, session);

            if (refund > 0) {
                await User.updateOne({ _id: reservation.borrower }, { $inc: { wallet: refund } }, { session });
            }
            await chargeLateFeeForReturn(updated, session);
            if (refund > 0) {
                await Payment.create([{
                    user: reservation.borrower,
                    reservation: reservation._id,
                    type: 'deposit-refund',
                    amount: refund,
                    direction: 'receive',
                    method: 'wallet',
                    description: `Deposit returned for reservation ${reservation._id}`,
                }], { session });
            }
            await recalculateTrustScore(reservation.borrower, session);
            await recalculateTrustScore(reservation.lender, session);
            await rewardReferralIfEligible(reservation.borrower, reservation._id, session);
            pointsEarned = await awardRentalPoints(updated, session);
        });

        if (!updated) return res.status(409).json({ message: 'Only active reservations can be marked as returned' });

        await notifyAfterCommit('notify good return', reservation._id, async () => {
            await notify(reservation.borrower, {
                type: 'other',
                subject: 'Item returned',
                reservation: reservation._id,
                message: (refund > 0
                    ? `The item was returned in good condition. Your deposit of ${refund} was added to your wallet.`
                    : 'The item was returned in good condition.')
                    + (pointsEarned > 0 ? ` You earned ${pointsEarned} loyalty points.` : ''),
            });
            // item is available again for wishlisters (358)
            await notifyWishlistItemAvailable(reservation.item);
        });
        await notifyAfterCommit('notify next waitlist member', updated._id, () => promoteWaitlistAfterCancellation(updated));

        res.status(200).json({ reservation: updated, refunded: refund });
    } catch (error) {
        if (error instanceof CheckoutError) {return res.status(error.statusCode).json({error: error.code,message: error.message}); }
        next(error);
    } finally {
        await session?.endSession();
    }
}

// which reservation statuses allow photos for each stage, and where they are stored
const PHOTO_STAGES = {
    pickup: { statuses: ['upcoming', 'active'], field: 'pickupPhotos' },
    return: { statuses: ['active', 'completed'], field: 'returnPhotos' },
};

// POST /api/lender/reservations/:id/photos/:stage   (stage = pickup | return, form field "photos")
export async function addConditionPhotos(req, res, next) {
    let uploaded = [];
    try {
        const stage = PHOTO_STAGES[req.params.stage];
        if (!stage) return res.status(400).json({ message: 'Stage must be "pickup" or "return"' });
        if (!req.files?.length) return res.status(400).json({ message: 'Please choose at least one photo to upload' });

        const { reservation, status, message } = await findLenderReservation(
            req.params.id, req.user.id, stage.statuses, `get ${req.params.stage} photos`
        );
        if (!reservation) return res.status(status).json({ message });

        const photos = reservation.handover[stage.field];
        if (photos.length + req.files.length > MAX_PHOTOS) {
            return res.status(400).json({ message: `A reservation can have at most ${MAX_PHOTOS} ${req.params.stage} photos` });
        }

        uploaded = await uploadPhotos(req.files);
        photos.push(...uploaded.map((file) => ({ url: file.secure_url })));
        await reservation.save();

        res.status(200).json({ reservation });
    } catch (error) {
        await deletePhotos(uploaded);
        next(error);
    }
}

const damageSchema = joi.object({
    returnCondition: joi.string().trim().required(), // short description, e.g. "Lens is scratched"
    message: joi.string().trim().required(),
});

// POST /api/lender/reservations/:id/damage   (form fields: returnCondition, message, and optional files in "photos")
// Marks the item as returned damaged and opens a damage report. The deposit stays held.
// The return photos are the evidence: new photos are added to them, and the report gets all of them.
export async function reportDamage(req, res, next) {
    let uploaded = [];
    let session;
    try {
        const { value, error } = damageSchema.validate(req.body ?? {}, { stripUnknown: true });
        if (error) return res.status(400).json({ message: error.message });

        const { reservation, status, message } = await findLenderReservation(
            req.params.id, req.user.id, ['active'], 'be reported as damaged'
        );
        if (!reservation) return res.status(status).json({ message });

        const newFiles = req.files ?? [];
        const photoCount = reservation.handover.returnPhotos.length + newFiles.length;
        if (photoCount === 0) return res.status(400).json({ message: 'Please add at least one photo of the damage' });
        if (photoCount > MAX_PHOTOS) {
            return res.status(400).json({ message: `A reservation can have at most ${MAX_PHOTOS} return photos` });
        }

        uploaded = await uploadPhotos(newFiles);
        const newPhotos = uploaded.map((file) => ({ url: file.secure_url }));
        let report = null;

        session = await mongoose.startSession();
        await session.withTransaction(async () => {
            // the status filter stops a second click from opening two reports
            const updated = await Reservation.findOneAndUpdate(
                { _id: reservation._id, status: 'active' },
                {
                    $set: { status: 'completed', 'handover.returnedAt': new Date(), 'handover.returnCondition': 'damaged' },
                    $push: { 'handover.returnPhotos': { $each: newPhotos } },
                },
                { new: true, session }
            );
            if (!updated) return;
            await chargeLateFeeForReturn(updated, session);
            [report] = await DamageReport.create([{
                reservation: reservation._id,
                type: 'report',
                returnCondition: value.returnCondition,
                report: {
                    photos: updated.handover.returnPhotos.map((photo) => ({ url: photo.url })),
                    message: value.message,
                },
            }], { session });
            await recalculateTrustScore(reservation.borrower, session);
            await recalculateTrustScore(reservation.lender, session);
            await rewardReferralIfEligible(reservation.borrower, reservation._id, session);
            // a damaged return still earns the base points, just no clean-return bonus
            await awardRentalPoints(updated, session);
        });

        if (!report) {
            await deletePhotos(uploaded);
            return res.status(409).json({ message: 'Only active reservations can be reported as damaged' });
        }

        await notifyAfterCommit('notify damage return', reservation._id, async () => {
            await notify(reservation.borrower, {
                type: 'other',
                subject: 'Damage reported',
                reservation: reservation._id,
                message: 'Your lender reported the returned item as damaged. Your deposit is held until the report is resolved.',
            });
            // item is available again for wishlisters (358)
            await notifyWishlistItemAvailable(reservation.item);
        });
        await notifyAfterCommit('notify next waitlist member', reservation._id, () => promoteWaitlistAfterCancellation(reservation));

        res.status(201).json({ report });
    } catch (error) {
        await deletePhotos(uploaded);
        if (error instanceof CheckoutError) {return res.status(error.statusCode).json({error: error.code,message: error.message });}
        next(error);
    } finally {
        await session?.endSession();
    }
}

export async function listPendingExtensionRequests(req, res, next) {
    try {
        const requests = await getPendingExtensions(req.user.id);
        return res.status(200).json({ requests });
    } catch (error) {
        return next(error);
    }
}

export async function decideReservationExtension(req, res, next) {
    try {
        const result = await decideExtension(
            req.params.id,
            req.params.requestId,
            req.user.id,
            req.body?.decision
        );

        return res.status(200).json(result);
    } catch (error) {
        if (error instanceof CheckoutError) {
            return res.status(error.statusCode).json({
                error: error.code,
                message: error.message
            });
        }

        return next(error);
    }
}
