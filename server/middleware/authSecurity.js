import { isIP } from 'node:net';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import jwt from 'jsonwebtoken';

const NETLIFY_SITE_ID = '290da0db-06ca-4506-82db-7b62a35f3cfc';
const NETLIFY_SITE_URL = 'https://shareshed.netlify.app';

// Read-only requests need no CSRF check. Never change data in GET/HEAD handlers.
export function csrfProtection(req, res, next) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    return requireTrustedOrigin(req, res, next);
}

// Compare exact origins, including scheme and port. Never derive trust from Host.
export function requireTrustedOrigin(req, res, next) {
    const allowed = (
        process.env.NODE_ENV === 'production'
            ? (process.env.FRONTEND_URL || '')
            : 'http://localhost:3000'
    ).split(',').map(value => value.trim()).filter(Boolean);
    const origin = req.get('Origin');
    const referer = req.get('Referer');
    let source;
    try {
        source = origin ?? (referer ? new URL(referer).origin : undefined);
    } catch {
        return res.status(403).json({ message: 'Untrusted request origin' });
    }
    if (!source || source === 'null' || !allowed.includes(source)) {
        return res.status(403).json({ message: 'Untrusted request origin' });
    }
    next();
}

function getNetlifyClientIp(req) {
    const secret = process.env.NETLIFY_PROXY_SECRET;
    const signature = req.get('X-Nf-Sign');
    const clientIp = req.get('X-Nf-Client-Connection-Ip');
    if (!secret || !signature || !clientIp || clientIp.includes('%') || !isIP(clientIp)) return;

    try {
        const claims = jwt.verify(signature, secret, { algorithms: ['HS256'], issuer: 'netlify' });
        if (Number.isFinite(claims.exp)
            && claims.netlify_id === NETLIFY_SITE_ID
            && claims.deploy_context === 'production'
            && claims.site_url === NETLIFY_SITE_URL) {
            // Netlify signs the site claims and overwrites the separate client IP header.
            return clientIp;
        }
    } catch {
        // Invalid signatures fall back to the socket peer.
    }
}

export function createAuthLimiter(limit, windowMs = 15 * 60 * 1000) {
    return rateLimit({
        windowMs,
        limit,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        ...(process.env.NODE_ENV === 'production' ? {
            keyGenerator: req => ipKeyGenerator(getNetlifyClientIp(req) ?? req.socket.remoteAddress)
        } : {}),
        message: { message: 'Too many requests. Please try again later.' }
    });
}

// Separate budgets stop refresh traffic from exhausting the login allowance.
export const authLimiters = {
    login: createAuthLimiter(20),
    register: createAuthLimiter(10),
    passwordReset: createAuthLimiter(10),
    refresh: createAuthLimiter(60, 60 * 1000),
    logout: createAuthLimiter(30, 60 * 1000)
};
