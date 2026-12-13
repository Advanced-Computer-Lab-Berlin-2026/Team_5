import { getLoyaltySummary } from '../services/loyaltyService.js';

// GET /api/loyalty   the member's points balance, latest history and the program rules
export async function getMyLoyalty(req, res, next) {
    try {
        const summary = await getLoyaltySummary(req.user.id);
        res.status(200).json(summary);
    } catch (error) {
        next(error);
    }
}
