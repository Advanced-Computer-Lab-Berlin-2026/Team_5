import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createAuthLimiter, requireTrustedOrigin } from '../middleware/authSecurity.js';
import app from '../app.js';

describe('API-wide CSRF protection', () => {
    it.each(['post', 'put', 'patch', 'delete'])(
        'blocks %s outside auth routes even with an auth cookie', async method => {
            const response = await request(app)[method]('/api/future-resource')
                .set('Cookie', 'accessToken=some-token')
                .set('Origin', 'https://evil.example');
            expect(response.status).toBe(403);
            expect(response.body.message).toBe('Untrusted request origin');
        }
    );

    it('rejects missing origin and accepts trusted Origin or Referer before routing', async () => {
        expect((await request(app).post('/api/future-resource')).status).toBe(403);
        // A 404 means the request passed CSRF protection and reached routing.
        expect((await request(app).post('/api/future-resource')
            .set('Origin', 'http://localhost:3000')).status).toBe(404);
        expect((await request(app).post('/api/future-resource')
            .set('Referer', 'http://localhost:3000/items')).status).toBe(404);
    });

    it('allows read-only requests and preflight requests without origin', async () => {
        expect((await request(app).get('/api/health')).status).toBe(200);
        expect((await request(app).head('/api/health')).status).toBe(200);
        expect((await request(app).options('/api/auth/login')).status).toBe(200);
    });
});

describe('auth origin protection', () => {
    const app = express();
    app.post('/', requireTrustedOrigin, (req, res) => res.sendStatus(204));

    it.each([undefined, 'null', 'https://evil.example', 'http://localhost:3000.evil.example'])(
    'rejects untrusted or missing origin %s', async origin => {
        const pending = request(app).post('/');
        if (origin) pending.set('Origin', origin);
        expect((await pending).status).toBe(403);
    });

    it('accepts the trusted localhost origin and Referer fallback', async () => {
        expect((await request(app).post('/').set('Origin', 'http://localhost:3000')).status).toBe(204);
        expect((await request(app).post('/').set('Referer', 'http://localhost:3000/login')).status).toBe(204);
        expect((await request(app).post('/').set('Referer', 'invalid')).status).toBe(403);
        expect((await request(app).post('/').set('Origin', 'null')
            .set('Referer', 'http://localhost:3000/login')).status).toBe(403);
    });

    it('accepts the configured production frontend origin', async () => {
        vi.stubEnv('NODE_ENV', 'production');
        vi.stubEnv('FRONTEND_URL', 'https://shareshed.netlify.app');

        try {
            expect((await request(app).post('/')
                .set('Origin', 'https://shareshed.netlify.app')).status).toBe(204);

            expect((await request(app).post('/')
                .set('Origin', 'http://localhost:3000')).status).toBe(403);

            expect((await request(app).post('/')
                .set('Origin', 'https://evil.example')).status).toBe(403);
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it('rejects writes when the production frontend origin is missing', async () => {
        vi.stubEnv('NODE_ENV', 'production');
        vi.stubEnv('FRONTEND_URL', '');

        try {
            expect((await request(app).post('/')
                .set('Origin', 'http://localhost:3000')).status).toBe(403);
        } finally {
            vi.unstubAllEnvs();
        }
    });
});

it('limits repeated requests, ignores spoofed forwarding headers, and recovers after the window', async () => {
    const app = express();
    app.post('/', createAuthLimiter(2, 1000), (req, res) => res.sendStatus(204));
    expect((await request(app).post('/')).status).toBe(204);
    expect((await request(app).post('/')).status).toBe(204);
    const blocked = await request(app).post('/').set('Forwarded', 'for=192.0.2.1');
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1100);
    try {
        expect((await request(app).post('/')).status).toBe(204);
    } finally {
        vi.restoreAllMocks();
    }
});

describe('Netlify proxy rate limiting', () => {
    const secret = 'netlify-proxy-test-only';
    const clientIp = '192.0.2.1';

    function proxyClaims() {
        return {
            exp: Math.floor(Date.now() / 1000) + 60,
            iss: 'netlify',
            netlify_id: '290da0db-06ca-4506-82db-7b62a35f3cfc',
            deploy_context: 'production',
            site_url: 'https://shareshed.netlify.app'
        };
    }

    function sign(claims = proxyClaims(), key = secret, algorithm = 'HS256') {
        return jwt.sign(claims, key, { algorithm, noTimestamp: true });
    }

    function limitedApp() {
        const app = express();
        app.post('/', createAuthLimiter(1), (req, res) => res.sendStatus(204));
        return app;
    }

    function proxyRequest(app, ip, signature = sign()) {
        const pending = request(app).post('/').set('X-Nf-Sign', signature);
        if (ip !== undefined) pending.set('X-Nf-Client-Connection-Ip', ip);
        return pending;
    }

    beforeEach(() => {
        vi.stubEnv('NODE_ENV', 'production');
        vi.stubEnv('NETLIFY_PROXY_SECRET', secret);
    });

    afterEach(() => vi.unstubAllEnvs());

    it('uses separate buckets for the socket and each verified client', async () => {
        const app = limitedApp();
        expect((await request(app).post('/')).status).toBe(204);
        expect((await proxyRequest(app, clientIp)).status).toBe(204);
        expect((await proxyRequest(app, clientIp).set('X-Forwarded-For', '192.0.2.3')).status).toBe(429);
        expect((await proxyRequest(app, '192.0.2.2')).status).toBe(204);
    });

    it.each([
        ['malformed token', () => 'invalid'],
        ['different secret', () => sign(proxyClaims(), 'different-test-only-secret')],
        ['wrong algorithm', () => sign(proxyClaims(), secret, 'HS384')],
        ['expired token', () => sign({ ...proxyClaims(), exp: 1 })],
        ['missing expiration', () => {
            const claims = proxyClaims();
            delete claims.exp;
            return sign(claims);
        }],
        ['wrong issuer', () => sign({ ...proxyClaims(), iss: 'other' })],
        ['wrong site ID', () => sign({ ...proxyClaims(), netlify_id: 'other-site' })],
        ['wrong site URL', () => sign({ ...proxyClaims(), site_url: 'https://other.netlify.app' })],
        ['wrong deploy context', () => sign({ ...proxyClaims(), deploy_context: 'deploy-preview' })]
    ])('uses the socket bucket for a %s', async (_label, signature) => {
        const app = limitedApp();
        expect((await request(app).post('/')).status).toBe(204);
        expect((await proxyRequest(app, clientIp, signature())).status).toBe(429);
    });

    it('ignores forwarding headers on unsigned requests', async () => {
        const app = limitedApp();
        const directRequest = () => request(app).post('/')
            .set('X-Nf-Client-Connection-Ip', clientIp)
            .set('X-Forwarded-For', '192.0.2.2')
            .set('Forwarded', 'for=192.0.2.3');
        expect((await directRequest()).status).toBe(204);
        expect((await request(app).post('/')).status).toBe(429);
        expect((await proxyRequest(app, clientIp)).status).toBe(204);
    });

    it.each([undefined, 'not-an-ip', '192.0.2.1:123', '192.0.2.1, 192.0.2.2', 'fe80::1%eth0'])(
        'uses the socket bucket for an invalid or absent client IP (%s)', async ip => {
            const app = limitedApp();
            expect((await request(app).post('/')).status).toBe(204);
            expect((await proxyRequest(app, ip)).status).toBe(429);
        });

    it('groups verified IPv6 clients by /56', async () => {
        const app = limitedApp();
        expect((await proxyRequest(app, '2001:db8:abcd:1200::1')).status).toBe(204);
        expect((await proxyRequest(app, '2001:0db8:abcd:12ff::2')).status).toBe(429);
        expect((await proxyRequest(app, '2001:db8:abcd:1300::1')).status).toBe(204);
    });

    it('uses the socket bucket when the production secret is absent', async () => {
        vi.stubEnv('NETLIFY_PROXY_SECRET', undefined);
        const app = limitedApp();
        expect((await request(app).post('/')).status).toBe(204);
        expect((await proxyRequest(app, clientIp)).status).toBe(429);
    });

    it.each(['development', 'test'])('ignores signed proxy headers in %s', async mode => {
        vi.stubEnv('NODE_ENV', mode);
        const app = limitedApp();
        expect((await request(app).post('/')).status).toBe(204);
        expect((await proxyRequest(app, clientIp)).status).toBe(429);
    });
});
