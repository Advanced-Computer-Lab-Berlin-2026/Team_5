import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    userFindById: vi.fn(),
    userUpdateOne: vi.fn(),
    tierFindById: vi.fn(),
    txCreate: vi.fn(),
    txExists: vi.fn(),
    txFindOne: vi.fn(),
}));

vi.mock('../models/User.js', () => ({ User: { findById: mocks.userFindById, updateOne: mocks.userUpdateOne } }));
vi.mock('../models/MembershipTier.js', () => ({ MembershipTier: { findById: mocks.tierFindById } }));
vi.mock('../models/PointsTransaction.js', () => ({
    PointsTransaction: { create: mocks.txCreate, exists: mocks.txExists, findOne: mocks.txFindOne },
}));

import {
    applyPointsToPricing,
    awardRentalPoints,
    calculateRentalPoints,
    isReturnedOnTime,
    redeemCheckoutPoints,
    returnRedeemedPoints,
} from '../services/loyaltyService.js';

// a mongoose query stand-in: .select().session().lean() all chain, and awaiting it gives the value
function query(value) {
    const q = {
        select: () => q,
        session: () => q,
        lean: async () => value,
        then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
    };
    return q;
}

// a checkout price as calculateCheckoutPricing returns it
function pricing(deliveryFees) {
    const items = deliveryFees.map((fee, index) => ({
        itemId: `ITEM-${index}`,
        depositAmount: 100,
        ...(fee > 0 && { delivery: { address: 'Street 1', fee } }),
    }));
    const deliveryCents = deliveryFees.reduce((sum, fee) => sum + Math.round(fee * 100), 0);
    const totalCents = items.length * 10000 + deliveryCents;
    return { items, totalDeposit: items.length * 100, deliveryFee: deliveryCents / 100, total: totalCents / 100, totalCents };
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.userUpdateOne.mockResolvedValue({ modifiedCount: 1 });
    mocks.txCreate.mockResolvedValue([]);
    mocks.txExists.mockReturnValue(query(null));
});

describe('calculateRentalPoints', () => {
    it('gives a Basic member 50 + 20 + 10 for an on-time, clean return', () => {
        expect(calculateRentalPoints({ onTime: true, damaged: false })).toEqual([
            { reason: 'rental-completed', amount: 50 },
            { reason: 'on-time-return', amount: 20 },
            { reason: 'clean-return', amount: 10 },
        ]);
    });

    it('multiplies every reason by the tier and rounds to whole points', () => {
        const premium = calculateRentalPoints({ onTime: true, damaged: false, multiplier: 1.5 });
        expect(premium.map(entry => entry.amount)).toEqual([75, 30, 15]);
        const plus = calculateRentalPoints({ onTime: true, damaged: false, multiplier: 1.25 });
        expect(plus.map(entry => entry.amount)).toEqual([63, 25, 13]);
    });

    it('drops the on-time bonus for a late return and the clean bonus for a damaged one', () => {
        expect(calculateRentalPoints({ onTime: false, damaged: true })).toEqual([{ reason: 'rental-completed', amount: 50 }]);
    });
});

describe('isReturnedOnTime', () => {
    const endDate = '2026-05-10T12:00:00Z';

    it('counts a return up to the end date as on time', () => {
        expect(isReturnedOnTime({ endDate, handover: { returnedAt: '2026-05-10T12:00:00Z' } })).toBe(true);
    });

    it('counts a return after the end date as late', () => {
        expect(isReturnedOnTime({ endDate, handover: { returnedAt: '2026-05-10T12:00:01Z' } })).toBe(false);
    });
});

describe('applyPointsToPricing', () => {
    it('changes nothing when the member has fewer than 100 points', () => {
        const result = applyPointsToPricing(pricing([30]), 99);
        expect(result.total).toBe(130);
        expect(result.pointsRedeemed).toBe(0);
        expect(result.items[0].delivery.fee).toBe(30);
    });

    it('changes nothing when no item has a delivery fee', () => {
        const result = applyPointsToPricing(pricing([0, 0]), 5000);
        expect(result.total).toBe(200);
        expect(result.pointsRedeemed).toBe(0);
    });

    it('spends whole blocks of 100 points, limited by the balance', () => {
        const result = applyPointsToPricing(pricing([30]), 250);
        expect(result.pointsRedeemed).toBe(200);
        expect(result.pointsDiscount).toBe(10);
        expect(result.items[0].delivery.fee).toBe(20);
        expect(result.items[0].pointsUsed).toBe(200);
        expect(result.deliveryFee).toBe(20);
        expect(result.total).toBe(120);
        expect(result.totalCents).toBe(12000);
    });

    it('never pays more than half a delivery fee, even with plenty of points', () => {
        // half of 25 is 12.50: only two blocks (10 €) fit, a third would go over
        const result = applyPointsToPricing(pricing([25]), 10000);
        expect(result.pointsRedeemed).toBe(200);
        expect(result.items[0].delivery.fee).toBe(15);
    });

    it('shares the discount over several delivery fees and keeps the totals in step', () => {
        // caps: 15 € + 20 € = 35 €, so 7 blocks (700 points = 35 €)
        const result = applyPointsToPricing(pricing([30, 0, 40]), 10000);
        expect(result.pointsRedeemed).toBe(700);
        expect(result.items[0].delivery.fee).toBe(15);
        expect(result.items[0].pointsUsed).toBe(300);
        expect(result.items[1].delivery).toBeUndefined();
        expect(result.items[2].delivery.fee).toBe(20);
        expect(result.items[2].pointsUsed).toBe(400);
        const itemFees = result.items.reduce((sum, item) => sum + (item.delivery?.fee ?? 0), 0);
        expect(itemFees).toBe(result.deliveryFee);
        expect(result.total).toBe(335);
    });

    it('does not change the original price object', () => {
        const original = pricing([30]);
        applyPointsToPricing(original, 1000);
        expect(original.items[0].delivery.fee).toBe(30);
        expect(original.total).toBe(130);
    });
});

describe('awardRentalPoints', () => {
    const reservation = {
        _id: 'RES-1',
        borrower: 'mia',
        endDate: '2026-05-10T12:00:00Z',
        handover: { returnedAt: '2026-05-09T12:00:00Z', returnCondition: 'good' },
    };

    it('gives a lender nothing', async () => {
        mocks.userFindById.mockReturnValue(query({ _id: 'mia', role: 'lender' }));
        expect(await awardRentalPoints(reservation, 'session')).toBe(0);
        expect(mocks.txCreate).not.toHaveBeenCalled();
        expect(mocks.userUpdateOne).not.toHaveBeenCalled();
    });

    it('records each reason and adds the total to a Premium member', async () => {
        mocks.userFindById.mockReturnValue(query({ _id: 'mia', role: 'member', membership: { tier: 'Premium' } }));
        mocks.tierFindById.mockReturnValue(query({ pointsMultiplier: 1.5 }));

        expect(await awardRentalPoints(reservation, 'session')).toBe(120);

        const [rows, options] = mocks.txCreate.mock.calls[0];
        expect(rows).toEqual([
            { user: 'mia', amount: 75, reason: 'rental-completed', reservation: 'RES-1', multiplier: 1.5 },
            { user: 'mia', amount: 30, reason: 'on-time-return', reservation: 'RES-1', multiplier: 1.5 },
            { user: 'mia', amount: 15, reason: 'clean-return', reservation: 'RES-1', multiplier: 1.5 },
        ]);
        expect(options).toEqual({ session: 'session', ordered: true });
        expect(mocks.userUpdateOne).toHaveBeenCalledWith({ _id: 'mia' }, { $inc: { 'loyalty.points': 120 } }, { session: 'session' });
    });

    it('treats a tier without a multiplier as x1', async () => {
        mocks.userFindById.mockReturnValue(query({ _id: 'mia', role: 'member', membership: { tier: 'Basic' } }));
        mocks.tierFindById.mockReturnValue(query(null));
        expect(await awardRentalPoints(reservation, 'session')).toBe(80);
    });

    it('does not award the same rental twice', async () => {
        mocks.userFindById.mockReturnValue(query({ _id: 'mia', role: 'member' }));
        mocks.txExists.mockReturnValue(query({ _id: 'PTS-1' }));
        expect(await awardRentalPoints(reservation, 'session')).toBe(0);
        expect(mocks.txCreate).not.toHaveBeenCalled();
    });
});

describe('redeemCheckoutPoints', () => {
    const items = [{ pointsUsed: 300 }, {}, { pointsUsed: 100 }];

    it('does nothing when no points were used', async () => {
        expect(await redeemCheckoutPoints('mia', [{}, {}], ['RES-1', 'RES-2'], 'session')).toBe(0);
        expect(mocks.userUpdateOne).not.toHaveBeenCalled();
    });

    it('takes the points in one atomic step and records them per reservation', async () => {
        expect(await redeemCheckoutPoints('mia', items, ['RES-1', 'RES-2', 'RES-3'], 'session')).toBe(400);
        expect(mocks.userUpdateOne).toHaveBeenCalledWith(
            { _id: 'mia', role: 'member', 'loyalty.points': { $gte: 400 } },
            { $inc: { 'loyalty.points': -400 } },
            { session: 'session' }
        );
        expect(mocks.txCreate.mock.calls[0][0]).toEqual([
            { user: 'mia', amount: -300, reason: 'redeemed', reservation: 'RES-1' },
            { user: 'mia', amount: -100, reason: 'redeemed', reservation: 'RES-3' },
        ]);
    });

    it('fails the checkout when the points were spent meanwhile', async () => {
        mocks.userUpdateOne.mockResolvedValue({ modifiedCount: 0 });
        await expect(redeemCheckoutPoints('mia', items, ['RES-1', 'RES-2', 'RES-3'], 'session'))
            .rejects.toMatchObject({ statusCode: 409, code: 'POINTS_NO_LONGER_AVAILABLE' });
        expect(mocks.txCreate).not.toHaveBeenCalled();
    });
});

describe('returnRedeemedPoints', () => {
    it('does nothing when the reservation used no points', async () => {
        mocks.txFindOne.mockReturnValue(query(null));
        expect(await returnRedeemedPoints('RES-1', 'session')).toBe(0);
        expect(mocks.userUpdateOne).not.toHaveBeenCalled();
    });

    it('gives the spent points back once', async () => {
        mocks.txFindOne.mockReturnValue(query({ user: 'mia', amount: -300 }));
        expect(await returnRedeemedPoints('RES-1', 'session')).toBe(300);
        expect(mocks.txCreate.mock.calls[0][0]).toEqual([
            { user: 'mia', amount: 300, reason: 'redemption-returned', reservation: 'RES-1' },
        ]);
        expect(mocks.userUpdateOne).toHaveBeenCalledWith({ _id: 'mia' }, { $inc: { 'loyalty.points': 300 } }, { session: 'session' });
    });

    it('does not give them back twice', async () => {
        mocks.txFindOne.mockReturnValue(query({ user: 'mia', amount: -300 }));
        mocks.txExists.mockReturnValue(query({ _id: 'PTS-2' }));
        expect(await returnRedeemedPoints('RES-1', 'session')).toBe(0);
        expect(mocks.txCreate).not.toHaveBeenCalled();
    });
});
