import { expect, test } from '@playwright/test';

const ITEM_ID = 'ITM-1234abcd';
const RES_ID = 'RES-1234abcd';
// a 1x1 PNG, enough for the dialog to show an image
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const item = { _id: ITEM_ID, name: 'Bosch drill', category: 'Tools', depositAmount: 40, photos: [], archived: false };

async function loginAsLender(page) {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => {
        localStorage.setItem('acl.user', JSON.stringify({ username: 'lender1', role: 'lender' }));
    });
}

// answers the requests every page makes; `routes` maps an API path to a handler for the ones a test cares about
async function mockApi(page, routes) {
    await page.route(url => url.pathname.startsWith('/api/'), route => {
        const path = new URL(route.request().url()).pathname;
        if (routes[path]) return routes[path](route);
        if (path === '/api/lender/items') return route.fulfill({ json: { items: [item] } });
        if (path === '/api/lender/dashboard') {
            return route.fulfill({ json: { dashboard: { listedItems: 1, itemsLent: { timesLent: 0, distinctItems: 0 }, totalDepositsCollected: 0, damageIncidents: 0, damageIncidentRate: 0 } } });
        }
        if (path === '/api/wallet') return route.fulfill({ json: { balance: 0 } });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [] } });
        if (path === '/api/borrow-list') return route.fulfill({ json: { borrowList: [] } });
        if (path === '/api/categories') return route.fulfill({ json: { categories: [] } });
        return route.fulfill({ status: 404, json: { message: 'Not found' } });
    });
}

test('a lender opens the QR label of an item from My items', async ({ page }) => {
    const qrRequests = [];
    await loginAsLender(page);
    await mockApi(page, {
        [`/api/lender/items/${ITEM_ID}/qr`]: route => {
            qrRequests.push(route.request().url());
            return route.fulfill({ status: 200, contentType: 'image/png', body: PNG });
        }
    });

    await page.goto('/lender/items');
    // the buttons are on the back of the card
    await page.getByRole('heading', { name: 'Bosch drill' }).first().click();
    await page.getByRole('button', { name: 'QR label for Bosch drill' }).click();

    const dialog = page.getByRole('dialog', { name: 'QR label' });
    await expect(dialog).toBeVisible();
    const image = dialog.getByRole('img', { name: 'QR label for Bosch drill' });
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute('src', /^blob:/);
    await expect(dialog.getByRole('button', { name: 'Print' })).toBeEnabled();
    expect(qrRequests).toHaveLength(1);

    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
});

test('the QR label dialog shows the server error', async ({ page }) => {
    await loginAsLender(page);
    await mockApi(page, {
        [`/api/lender/items/${ITEM_ID}/qr`]: route => route.fulfill({ status: 403, json: { message: 'You do not have permission to get a QR label for this item' } })
    });

    await page.goto('/lender/items');
    await page.getByRole('heading', { name: 'Bosch drill' }).first().click();
    await page.getByRole('button', { name: 'QR label for Bosch drill' }).click();

    const dialog = page.getByRole('dialog', { name: 'QR label' });
    await expect(dialog.getByRole('alert')).toHaveText('You do not have permission to get a QR label for this item');
    await expect(dialog.getByRole('button', { name: 'Print' })).toBeDisabled();
});

test('scanning a label lets the lender confirm the return', async ({ page }) => {
    let returned = 0;
    await loginAsLender(page);
    await mockApi(page, {
        [`/api/lender/items/${ITEM_ID}/active-reservation`]: route => route.fulfill({ json: {
            item: { _id: ITEM_ID, name: 'Bosch drill', photos: [] },
            reservation: {
                _id: RES_ID, status: 'active', startDate: '2026-12-01T10:00:00.000Z', endDate: '2026-12-05T10:00:00.000Z',
                borrower: { _id: 'member1', username: 'member1', profile: { name: 'Mona' } }, depositAmount: 40, overdue: true
            }
        } }),
        [`/api/lender/reservations/${RES_ID}/return`]: route => {
            returned += 1;
            expect(route.request().method()).toBe('PATCH');
            return route.fulfill({ json: { reservation: { _id: RES_ID, status: 'completed' }, refunded: 40 } });
        }
    });

    await page.goto(`/lender/items/${ITEM_ID}/return`);
    await expect(page.getByRole('heading', { name: 'Confirm return' })).toBeVisible();
    await expect(page.getByText('Mona', { exact: true })).toBeVisible();
    await expect(page.getByText(/\(overdue\)/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Report damage instead' })).toHaveAttribute('href', `/reservations/${RES_ID}`);

    await page.getByRole('button', { name: 'Returned in good condition' }).click();
    const confirm = page.getByRole('dialog', { name: 'Confirm the return?' });
    await expect(confirm).toContainText('The 40 ₥ deposit goes back to Mona');
    await confirm.getByRole('button', { name: "Yes, it's back" }).click();

    await expect(page.getByRole('status').filter({ hasText: 'Marked as returned' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Returned in good condition' })).toHaveCount(0);
    expect(returned).toBe(1);
});

test('scanning a label of an item nobody is borrowing says there is nothing to return', async ({ page }) => {
    await loginAsLender(page);
    await mockApi(page, {
        [`/api/lender/items/${ITEM_ID}/active-reservation`]: route => route.fulfill({ status: 404, json: { message: "This item isn't currently borrowed" } })
    });

    await page.goto(`/lender/items/${ITEM_ID}/return`);
    await expect(page.getByRole('heading', { name: 'Nothing to return' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Returned in good condition' })).toHaveCount(0);
});

test('a logged-out scan goes to login first', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockApi(page, {});
    await page.goto(`/lender/items/${ITEM_ID}/return`);
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('form', { name: 'Log in' })).toBeVisible();
});
