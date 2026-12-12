import { User } from '../models/User.js';
import { MembershipTier } from '../models/MembershipTier.js';
import { PointsTransaction } from '../models/PointsTransaction.js';
import { CheckoutError } from '../utils/CheckoutError.js';

// ---- the rules of the program, in one place ----
// Only members earn and spend points (not lenders, not admins).
export const EARN_RULES = {
    'rental-completed': 50, // every returned rental
    'on-time-return': 20,   // returned by the end date
    'clean-return': 10,     // returned without a damage report
};
export const POINTS_PER_BLOCK = 100;     // points are spent in blocks of 100
export const CENTS_PER_POINT = 5;        // 100 points = 500 cents = 5 €
export const MAX_DELIVERY_SHARE = 0.5;   // points pay at most half of each delivery fee
const BLOCK_VALUE_CENTS = POINTS_PER_BLOCK * CENTS_PER_POINT;
const HISTORY_LIMIT = 50;

// ---- pure calculations (no database), tested in tests/loyaltyService.test.js ----

// Which points a returned rental earns, already multiplied by the member's tier.
// Example: an on-time, clean return by a Premium member (x1.5) earns 75 + 30 + 15 points.
export function calculateRentalPoints({ onTime, damaged, multiplier = 1 }) {
    const reasons = ['rental-completed'];
    if (onTime) reasons.push('on-time-return');
    if (!damaged) reasons.push('clean-return');
    return reasons.map(reason => ({ reason, amount: Math.round(EARN_RULES[reason] * multiplier) }));
}

// Same rule as the trust score: on time means returned no later than the end date.
export function isReturnedOnTime(reservation) {
    const returnedAt = reservation.handover?.returnedAt;
    if (!returnedAt || !reservation.endDate) return true;
    return new Date(returnedAt) <= new Date(reservation.endDate);
}

// How many cents of one delivery fee points may cover: half the fee, rounded down to whole points.
function maxPointsCents(fee = 0) {
    const feeCents = Math.round(fee * 100);
    return Math.floor((feeCents * MAX_DELIVERY_SHARE) / CENTS_PER_POINT) * CENTS_PER_POINT;
}

// Spends as many whole blocks of points as the balance and the delivery fees allow.
// The discount is shared out over the items' delivery fees, so every reservation (and its refund later)
// knows exactly which fee was paid and how many points it used.
export function applyPointsToPricing(pricing, balance) {
    const items = pricing.items.map(item => ({ ...item }));
    const caps = items.map(item => maxPointsCents(item.delivery?.fee));
    const totalCap = caps.reduce((sum, cap) => sum + cap, 0);
    const blocks = Math.max(0, Math.min(
        Math.floor(balance / POINTS_PER_BLOCK),
        Math.floor(totalCap / BLOCK_VALUE_CENTS)
    ));
    const discountCents = blocks * BLOCK_VALUE_CENTS;
    if (discountCents === 0) return { ...pricing, pointsRedeemed: 0, pointsDiscount: 0 };

    let remaining = discountCents;
    items.forEach((item, index) => {
        const cents = Math.min(remaining, caps[index]);
        if (cents === 0) return;
        remaining -= cents;
        item.delivery = { ...item.delivery, fee: (Math.round(item.delivery.fee * 100) - cents) / 100 };
        item.pointsUsed = cents / CENTS_PER_POINT;
    });

    const totalCents = pricing.totalCents - discountCents;
    return {
        ...pricing,
        items,
        deliveryFee: (Math.round(pricing.deliveryFee * 100) - discountCents) / 100,
        total: totalCents / 100,
        totalCents,
        pointsRedeemed: blocks * POINTS_PER_BLOCK,
        pointsDiscount: discountCents / 100,
    };
}

// ---- database work ----

// The points a user can spend: only members have any.
export async function getPointsBalance(userId, session = null) {
    const user = await User.findById(userId).select('role loyalty').session(session).lean();
    return user?.role === 'member' ? user.loyalty?.points ?? 0 : 0;
}

// Checkout: adds the points discount to a price when the member asked to use their points.
export async function applyMemberPoints(userId, pricing, usePoints, session = null) {
    if (!usePoints) return { ...pricing, pointsRedeemed: 0, pointsDiscount: 0 };
    return applyPointsToPricing(pricing, await getPointsBalance(userId, session));
}

// Checkout: takes the points off the member, inside the checkout transaction.
// items[i] belongs to reservationIds[i]. Throws when the member spent the points elsewhere in the meantime.
export async function redeemCheckoutPoints(userId, items, reservationIds, session) {
    const redemptions = items
        .map((item, index) => ({ reservation: reservationIds[index], points: item.pointsUsed ?? 0 }))
        .filter(redemption => redemption.points > 0);
    const total = redemptions.reduce((sum, redemption) => sum + redemption.points, 0);
    if (total === 0) return 0;

    // the balance filter makes the check and the deduction one atomic step, so two checkouts can't spend the same points
    const result = await User.updateOne(
        { _id: userId, role: 'member', 'loyalty.points': { $gte: total } },
        { $inc: { 'loyalty.points': -total } },
        { session }
    );
    if (result.modifiedCount !== 1) {
        throw new CheckoutError(409, 'POINTS_NO_LONGER_AVAILABLE', 'You no longer have enough loyalty points for this checkout.');
    }
    await PointsTransaction.create(redemptions.map(redemption => ({
        user: userId,
        amount: -redemption.points,
        reason: 'redeemed',
        reservation: redemption.reservation,
    })), { session, ordered: true });
    return total;
}

// Return: gives a member points for a finished rental. Call it inside the return transaction.
// Returns the number of points earned (0 for lenders, or when this rental already earned its points).
export async function awardRentalPoints(reservation, session) {
    const borrower = await User.findById(reservation.borrower).select('role membership.tier').session(session).lean();
    if (borrower?.role !== 'member') return 0;
    if (await PointsTransaction.exists({ reservation: reservation._id, reason: 'rental-completed' }).session(session)) return 0;

    const tier = await MembershipTier.findById(borrower.membership?.tier ?? 'Basic').session(session).lean();
    const multiplier = tier?.pointsMultiplier ?? 1;
    const earned = calculateRentalPoints({
        onTime: isReturnedOnTime(reservation),
        damaged: reservation.handover?.returnCondition === 'damaged',
        multiplier,
    });
    const total = earned.reduce((sum, entry) => sum + entry.amount, 0);

    await PointsTransaction.create(earned.map(entry => ({
        user: borrower._id,
        amount: entry.amount,
        reason: entry.reason,
        reservation: reservation._id,
        multiplier,
    })), { session, ordered: true });
    await User.updateOne({ _id: borrower._id }, { $inc: { 'loyalty.points': total } }, { session });
    return total;
}

// Cancellation or rejection: the delivery fee is refunded, so the points spent on it come back too.
export async function returnRedeemedPoints(reservationId, session) {
    const redeemed = await PointsTransaction.findOne({ reservation: reservationId, reason: 'redeemed' }).session(session).lean();
    if (!redeemed) return 0;
    if (await PointsTransaction.exists({ reservation: reservationId, reason: 'redemption-returned' }).session(session)) return 0;

    const points = -redeemed.amount;
    await PointsTransaction.create([{
        user: redeemed.user,
        amount: points,
        reason: 'redemption-returned',
        reservation: reservationId,
    }], { session });
    await User.updateOne({ _id: redeemed.user }, { $inc: { 'loyalty.points': points } }, { session });
    return points;
}

// The member's points page: balance, latest history and the rules to show.
export async function getLoyaltySummary(userId) {
    const [user, history] = await Promise.all([
        User.findById(userId).select('loyalty membership.tier').lean(),
        PointsTransaction.find({ user: userId })
            .sort({ createdAt: -1 })
            .limit(HISTORY_LIMIT)
            .select('amount reason reservation multiplier createdAt')
            .lean(),
    ]);
    const tier = await MembershipTier.findById(user?.membership?.tier ?? 'Basic').lean();
    return {
        points: user?.loyalty?.points ?? 0,
        tier: user?.membership?.tier ?? 'Basic',
        multiplier: tier?.pointsMultiplier ?? 1,
        history,
        rules: {
            earn: EARN_RULES,
            pointsPerBlock: POINTS_PER_BLOCK,
            blockValue: BLOCK_VALUE_CENTS / 100,
            maxDeliveryShare: MAX_DELIVERY_SHARE,
        },
    };
}
