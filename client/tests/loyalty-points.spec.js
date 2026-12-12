import { expect, test } from '@playwright/test';

const entry = {
    item: { _id: 'ITM-1234abcd', name: 'Test drill', depositAmount: 100 },
    startDate: '2029-03-10', endDate: '2029-03-12', deliveryAddress: 'Street 1'
};

// The server's quote: 100 deposit + 30 delivery; with points, 200 points take 10 off the delivery fee.
function quoteFor(usePoints) {
    return usePoints
        ? { totalDeposit: 100, originalTotal: 100, deliveryFee: 20, total: 120, pointsRedeemed: 200, pointsDiscount: 10, pointsBalance: 250 }
        : { totalDeposit: 100, originalTotal: 100, deliveryFee: 30, total: 130, pointsRedeemed: 0, pointsDiscount: 0, pointsBalance: 250 };
}

async function signIn(page, role) {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(user => localStorage.setItem('acl.user', JSON.stringify(user)), { id: 'mia', username: 'mia', role });
}

test('a member can pay part of the delivery fee with loyalty points', async ({ page }) => {
    const bodies = { quote: [], checkout: [] };
    await signIn(page, 'member');
    await page.route(url => url.pathname.startsWith('/api/'), route => {
        const path = new URL(route.request().url()).pathname;
        const body = route.request().postDataJSON?.() ?? {};
        switch (path) {
            case '/api/wallet': return route.fulfill({ json: { balance: 500 } });
            case '/api/borrow-list': return route.fulfill({ json: { borrowList: [entry] } });
            case '/api/wallet/checkout/quote':
                bodies.quote.push(body);
                return route.fulfill({ json: quoteFor(body.usePoints) });
            case '/api/wallet/checkout':
                bodies.checkout.push(body);
                return route.fulfill({ status: 201, json: { reservations: ['RES-1'], total: 120, pointsRedeemed: 200 } });
            default: return route.fulfill({ status: 403, json: {} });
        }
    });

    await page.goto('/borrow-list');
    const option = page.getByRole('checkbox', { name: /Use my loyalty points \(you have 250\)/ });
    await expect(option).not.toBeChecked();
    await expect(page.getByText('130 ₥')).toBeVisible();

    await option.check();
    await expect(page.getByText('Loyalty points (200 pts)')).toBeVisible();
    await expect(page.getByText('10 ₥ off')).toBeVisible();
    await expect(page.getByText('120 ₥').first()).toBeVisible();
    expect(bodies.quote.at(-1)).toEqual({ usePoints: true });

    await page.getByRole('button', { name: 'Pay from wallet' }).click();
    await expect(page.getByRole('heading', { name: 'Requests sent' })).toBeVisible();
    expect(bodies.checkout).toEqual([{ usePoints: true }]);
});

test('a lender is not offered loyalty points at checkout', async ({ page }) => {
    await signIn(page, 'lender');
    await page.route(url => url.pathname.startsWith('/api/'), route => {
        const path = new URL(route.request().url()).pathname;
        switch (path) {
            case '/api/wallet': return route.fulfill({ json: { balance: 500 } });
            case '/api/borrow-list': return route.fulfill({ json: { borrowList: [entry] } });
            // the app recognises a lender by this route answering, so the role really is 'lender'
            case '/api/lender/items': return route.fulfill({ json: { items: [] } });
            // a lender has no points to spend; the page must not offer them even if a balance came back
            case '/api/wallet/checkout/quote': return route.fulfill({ json: quoteFor(false) });
            default: return route.fulfill({ status: 403, json: {} });
        }
    });

    await page.goto('/borrow-list');
    await expect(page.getByRole('button', { name: 'Pay from wallet' })).toBeEnabled();
    await expect(page.getByRole('checkbox', { name: /loyalty points/ })).toHaveCount(0);
});

test('the points page shows the balance, the rules and the history', async ({ page }) => {
    await signIn(page, 'member');
    await page.route(url => url.pathname.startsWith('/api/'), route => {
        const path = new URL(route.request().url()).pathname;
        // the app checks the session with the wallet before showing a members-only page
        if (path === '/api/wallet') return route.fulfill({ json: { balance: 0 } });
        if (path === '/api/loyalty') return route.fulfill({ json: {
            points: 250, tier: 'Plus', multiplier: 1.25,
            history: [
                { _id: 'PTS-2', amount: -200, reason: 'redeemed', reservation: 'RES-2', createdAt: '2026-12-02T10:00:00Z' },
                { _id: 'PTS-1', amount: 63, reason: 'rental-completed', reservation: 'RES-1', multiplier: 1.25, createdAt: '2026-12-01T10:00:00Z' },
            ],
            rules: { earn: { 'rental-completed': 50, 'on-time-return': 20, 'clean-return': 10 }, pointsPerBlock: 100, blockValue: 5, maxDeliveryShare: 0.5 },
        } });
        return route.fulfill({ status: 403, json: {} });
    });

    await page.goto('/points');
    await expect(page.getByRole('heading', { name: 'Loyalty points' })).toBeVisible();
    await expect(page.getByText('Worth 10 ₥ off delivery fees.')).toBeVisible();
    await expect(page.getByText('Your Plus membership earns 1.25× points')).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Used on a delivery fee' })).toBeVisible();
    await expect(page.getByRole('cell', { name: '+63' })).toBeVisible();
    await expect(page.getByRole('cell', { name: '-200' })).toBeVisible();
});
