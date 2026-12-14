import QRCode from 'qrcode'
import { Item } from '../models/Item.js'
import { Reservation } from '../models/Reservation.js'
import { env } from '../config/env.js'

const ITEM_ID_PATTERN = /^ITM-[0-9a-f]{8}$/

// the page the label opens: the React confirm-return page for this item (lender-only route on the client)
export function itemReturnPageUrl(itemId) {
    return `${env.clientUrl}/lender/items/${encodeURIComponent(itemId)}/return`
}

// loads the item and checks the logged-in lender owns it.
// Returns { item } or { status, message } so each handler can answer the same way.
async function findOwnedItem(itemId, lenderId, action) {
    if (!ITEM_ID_PATTERN.test(itemId)) return { status: 404, message: 'Item not found' }
    const item = await Item.findById(itemId).lean()
    if (!item) return { status: 404, message: 'Item not found' }
    if (item.owner !== lenderId) return { status: 403, message: `You do not have permission to ${action} this item` }
    return { item }
}

// GET /api/lender/items/:id/qr
// PNG of a QR code pointing at the item's confirm-return page, for the lender to print and stick on the item.
// Archived items still get one: an archived item can still be out on loan.
export async function getItemQrCode(req, res, next) {
    try {
        const { item, status, message } = await findOwnedItem(req.params.id, req.user.id, 'get a QR label for')
        if (!item) return res.status(status).json({ message })

        const png = await QRCode.toBuffer(itemReturnPageUrl(item._id), {
            type: 'png',
            width: 512,
            margin: 2,
            errorCorrectionLevel: 'M' // survives a bit of wear on a sticker
        })

        res.set('Content-Type', 'image/png')
        res.set('Content-Disposition', `inline; filename="shareshed-${item._id}.png"`)
        return res.status(200).send(png)
    } catch (error) {
        next(error)
    }
}

// GET /api/lender/items/:id/active-reservation
// What the scanned label's page loads: the reservation currently out for this item, so the lender can
// confirm the return (PATCH /api/lender/reservations/:id/return) or report damage on it.
export async function getItemActiveReservation(req, res, next) {
    try {
        const { item, status, message } = await findOwnedItem(req.params.id, req.user.id, 'view returns for')
        if (!item) return res.status(status).json({ message })

        // only active reservations can be marked as returned, the same rule the return endpoint applies
        const reservation = await Reservation.findOne({ item: item._id, lender: req.user.id, status: 'active' })
            .sort({ startDate: 1 })
            .populate('borrower', 'username profile.name')
            .lean()
        if (!reservation) return res.status(404).json({ message: "This item isn't currently borrowed" })

        return res.status(200).json({
            item: { _id: item._id, name: item.name, photos: item.photos },
            reservation: {
                _id: reservation._id,
                status: reservation.status,
                startDate: reservation.startDate,
                endDate: reservation.endDate,
                borrower: reservation.borrower,
                depositAmount: reservation.payment?.depositAmount ?? 0,
                overdue: new Date(reservation.endDate) < new Date()
            }
        })
    } catch (error) {
        next(error)
    }
}
