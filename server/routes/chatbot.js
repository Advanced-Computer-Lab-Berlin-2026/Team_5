import { Router } from 'express';
import { chatWithBot } from '../controllers/chatbotController.js';
import { optionalAuth } from '../middleware/auth.js';
import { createAuthLimiter } from '../middleware/authSecurity.js';

const router = Router();

// at most 30 chat messages per 15 minutes from one computer
const chatLimiter = createAuthLimiter(30);

// everyone can chat, guests included; logged-in users get answers for their role
router.post('/', chatLimiter, optionalAuth, chatWithBot);

export default router;