import { Router } from 'express';
import { getMyLoyalty } from '../controllers/loyaltyController.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

// loyalty points are a member-only program
router.get('/', requireAuth, requireRole('member'), getMyLoyalty);

export default router;
