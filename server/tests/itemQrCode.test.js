import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import QRCode from 'qrcode';
import app from '../app.js';
import { Item, Reservation, User } from '../models/index.js';
import { env } from '../config/env.js';
import { itemReturnPageUrl } from '../controllers/itemQrController.js';

vi.mock('../models/User.js', () => ({
    User: { findById: vi.fn() }
}));

const ORIGIN = 'http://localhost:3000';
const ITEM_ID = 'ITM-1234abcd';
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function cookieFor(id, role) {
    User.findById.mockResolvedValue({ id, role });
    const token = jwt.sign({ id, role }, env.jwtSecret, { expiresIn: '15m' });
    return `accessToken=${token}`;
}

// Item.findById(id).lean()
function mockItem(item) {
    return vi.spyOn(Item, 'findById').mockReturnValue({ lean: vi.fn().mockResolvedValue(item) });
}

// Reservation.findOne(filter).sort().populate().lean()
function mockActiveReservation(reservation) {
    const query = {
        sort: vi.fn().mockReturnThis(),
        populate: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue(reservation)
    };
    return vi.spyOn(Reservation, 'findOne').mockReturnValue(query);
}

const ownedItem = { _id: ITEM_ID, name: 'Bosch drill', owner: 'lender1', photos: [], archived: false };

beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetAllMocks();
});

describe('itemReturnPageUrl', () => {
    it('points at the client confirm-return page for the item', () => {
        expect(itemReturnPageUrl(ITEM_ID)).toBe(`${env.clientUrl}/lender/items/${ITEM_ID}/return`);
    });
});

describe('GET /api/lender/items/:id/qr', () => {
    const url = `/api/lender/items/${ITEM_ID}/qr`;

    it('returns 401 without a cookie', async () => {
        const res = await request(app).get(url).set('Origin', ORIGIN);
        expect(res.status).toBe(401);
    });

    it('returns 403 for a member', async () => {
        const res = await request(app).get(url).set('Origin', ORIGIN).set('Cookie', cookieFor('member1', 'member'));
        expect(res.status).toBe(403);
    });

    it('returns 404 for a malformed item id without querying the database', async () => {
        const findById = mockItem(ownedItem);
        const res = await request(app).get('/api/lender/items/not-an-id/qr').set('Origin', ORIGIN).set('Cookie', cookieFor('lender1', 'lender'));
        expect(res.status).toBe(404);
        expect(findById).not.toHaveBeenCalled();
    });

    it('returns 404 when the item does not exist', async () => {
        mockItem(null);
        const res = await request(app).get(url).set('Origin', ORIGIN).set('Cookie', cookieFor('lender1', 'lender'));
        expect(res.status).toBe(404);
        expect(res.body.message).toBe('Item not found');
    });

    it("returns 403 for another lender's item", async () => {
        mockItem({ ...ownedItem, owner: 'lender2' });
        const toBuffer = vi.spyOn(QRCode, 'toBuffer');
        const res = await request(app).get(url).set('Origin', ORIGIN).set('Cookie', cookieFor('lender1', 'lender'));
        expect(res.status).toBe(403);
        expect(toBuffer).not.toHaveBeenCalled();
    });

    it('returns a PNG for the owner', async () => {
        mockItem(ownedItem);
        const res = await request(app).get(url).set('Origin', ORIGIN).set('Cookie', cookieFor('lender1', 'lender'));
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toBe('image/png');
        expect(res.headers['content-disposition']).toContain(`shareshed-${ITEM_ID}.png`);
        expect(Buffer.from(res.body).subarray(0, 8)).toEqual(PNG_SIGNATURE);
    });

    it('encodes the confirm-return page URL in the QR code', async () => {
        mockItem(ownedItem);
        const toBuffer = vi.spyOn(QRCode, 'toBuffer').mockResolvedValue(PNG_SIGNATURE);
        const res = await request(app).get(url).set('Origin', ORIGIN).set('Cookie', cookieFor('lender1', 'lender'));
        expect(res.status).toBe(200);
        expect(toBuffer).toHaveBeenCalledWith(itemReturnPageUrl(ITEM_ID), expect.objectContaining({ type: 'png' }));
    });

    it('still works for an archived item', async () => {
        mockItem({ ...ownedItem, archived: true });
        vi.spyOn(QRCode, 'toBuffer').mockResolvedValue(PNG_SIGNATURE);
        const res = await request(app).get(url).set('Origin', ORIGIN).set('Cookie', cookieFor('lender1', 'lender'));
        expect(res.status).toBe(200);
    });

    it('passes QR generation errors to the error handler', async () => {
        mockItem(ownedItem);
        vi.spyOn(QRCode, 'toBuffer').mockRejectedValue(new Error('boom'));
        const res = await request(app).get(url).set('Origin', ORIGIN).set('Cookie', cookieFor('lender1', 'lender'));
        expect(res.status).toBe(500);
    });
});

describe('GET /api/lender/items/:id/active-reservation', () => {
    const url = `/api/lender/items/${ITEM_ID}/active-reservation`;
    const activeReservation = {
        _id: 'RES-12345678',
        item: ITEM_ID,
        lender: 'lender1',
        borrower: { _id: 'member1', username: 'member1', profile: { name: 'Mona' } },
        status: 'active',
        startDate: new Date('2026-12-01T10:00:00Z'),
        endDate: new Date('2099-12-05T10:00:00Z'),
        payment: { depositAmount: 40 }
    };

    it('returns 401 without a cookie', async () => {
        const res = await request(app).get(url).set('Origin', ORIGIN);
        expect(res.status).toBe(401);
    });

    it('returns 403 for a member', async () => {
        const res = await request(app).get(url).set('Origin', ORIGIN).set('Cookie', cookieFor('member1', 'member'));
        expect(res.status).toBe(403);
    });

    it('returns 404 when the item does not exist', async () => {
        mockItem(null);
        const res = await request(app).get(url).set('Origin', ORIGIN).set('Cookie', cookieFor('lender1', 'lender'));
        expect(res.status).toBe(404);
    });

    it("returns 403 for another lender's item without looking up reservations", async () => {
        mockItem({ ...ownedItem, owner: 'lender2' });
        const findOne = mockActiveReservation(activeReservation);
        const res = await request(app).get(url).set('Origin', ORIGIN).set('Cookie', cookieFor('lender1', 'lender'));
        expect(res.status).toBe(403);
        expect(findOne).not.toHaveBeenCalled();
    });

    it('returns 404 when the item is not currently borrowed', async () => {
        mockItem(ownedItem);
        mockActiveReservation(null);
        const res = await request(app).get(url).set('Origin', ORIGIN).set('Cookie', cookieFor('lender1', 'lender'));
        expect(res.status).toBe(404);
        expect(res.body.message).toBe("This item isn't currently borrowed");
    });

    it('only looks for active reservations of this lender', async () => {
        mockItem(ownedItem);
        const findOne = mockActiveReservation(activeReservation);
        await request(app).get(url).set('Origin', ORIGIN).set('Cookie', cookieFor('lender1', 'lender'));
        expect(findOne).toHaveBeenCalledWith({ item: ITEM_ID, lender: 'lender1', status: 'active' });
    });

    it('returns the item and its active reservation', async () => {
        mockItem(ownedItem);
        mockActiveReservation(activeReservation);
        const res = await request(app).get(url).set('Origin', ORIGIN).set('Cookie', cookieFor('lender1', 'lender'));
        expect(res.status).toBe(200);
        expect(res.body.item).toEqual({ _id: ITEM_ID, name: 'Bosch drill', photos: [] });
        expect(res.body.reservation).toMatchObject({
            _id: 'RES-12345678',
            status: 'active',
            depositAmount: 40,
            overdue: false,
            borrower: { username: 'member1', profile: { name: 'Mona' } }
        });
    });

    it('flags an overdue reservation', async () => {
        mockItem(ownedItem);
        mockActiveReservation({ ...activeReservation, endDate: new Date('2020-01-01T00:00:00Z') });
        const res = await request(app).get(url).set('Origin', ORIGIN).set('Cookie', cookieFor('lender1', 'lender'));
        expect(res.status).toBe(200);
        expect(res.body.reservation.overdue).toBe(true);
    });
});
