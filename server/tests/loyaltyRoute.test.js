import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

vi.mock('../services/loyaltyService.js', () => ({
    getLoyaltySummary: vi.fn(),
    applyMemberPoints: vi.fn(),
    getPointsBalance: vi.fn(),
    redeemCheckoutPoints: vi.fn(),
    awardRentalPoints: vi.fn(),
    returnRedeemedPoints: vi.fn(),
}));

import app from '../app.js';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { getLoyaltySummary } from '../services/loyaltyService.js';

const url = '/api/loyalty';
const summary = { points: 320, tier: 'Plus', multiplier: 1.25, history: [], rules: {} };

function asRole(role) {
    vi.spyOn(User, 'findById').mockResolvedValue({ role, suspended: false });
    const token = jwt.sign({ id: 'mia' }, env.jwtSecret, { expiresIn: '1m' });
    return request(app).get(url).set('Cookie', `accessToken=${token}`);
}

describe('GET /api/loyalty', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        getLoyaltySummary.mockReset().mockResolvedValue(summary);
    });

    it('requires authentication', async () => {
        const response = await request(app).get(url);
        expect(response.status).toBe(401);
        expect(getLoyaltySummary).not.toHaveBeenCalled();
    });

    it.each(['lender', 'admin'])('is members only, so a %s gets 403', async (role) => {
        const response = await asRole(role);
        expect(response.status).toBe(403);
        expect(getLoyaltySummary).not.toHaveBeenCalled();
    });

    it("returns the member's own summary", async () => {
        const response = await asRole('member');
        expect(response.status).toBe(200);
        expect(response.body).toEqual(summary);
        expect(getLoyaltySummary).toHaveBeenCalledWith('mia');
    });

    it('passes a database failure to the error handler', async () => {
        getLoyaltySummary.mockRejectedValue(new Error('db down'));
        const response = await asRole('member');
        expect(response.status).toBe(500);
    });
});
