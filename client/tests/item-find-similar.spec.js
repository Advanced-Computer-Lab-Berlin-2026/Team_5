import { expect, test } from '@playwright/test';

test('Find similar opens Google Lens for a public photo URL only', async ({ page }) => {
    const publicUrl = 'https://res.cloudinary.com/demo/item photos/a.jpg?format=webp&v=1';
    const photos = {
        valid: [{ url: publicUrl }],
        blob: [{ url: 'blob:https://localhost/photo-id' }],
        data: [{ url: 'data:image/png;base64,abc' }],
        missing: [{}],
    };

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => {
        window.open = (...args) => {
            window.openedArgs = args;
            return null;
        };
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (!path.startsWith('/api/')) return route.continue();
        if (path.startsWith('/api/items/')) {
            const id = path.split('/').pop();
            return route.fulfill({ json: { item: { _id: id, name: 'Test item', category: 'Tools', photos: photos[id] ?? [] } } });
        }
        if (path.startsWith('/api/alternatives/')) return route.fulfill({ json: { items: [] } });
        return route.fulfill({ json: {} });
    });

    await page.goto('/items/valid');
    await expect(page.getByRole('heading', { name: 'Test item' })).toBeVisible();
    await page.getByRole('button', { name: 'Find similar on Google, photo 1' }).click();
    expect(await page.evaluate(() => window.openedArgs)).toEqual([
        `https://lens.google.com/uploadbyurl?url=${encodeURIComponent(publicUrl)}`,
        '_blank',
        'noopener,noreferrer',
    ]);

    for (const id of ['blob', 'data', 'missing']) {
        await page.goto(`/items/${id}`);
        await expect(page.getByRole('button', { name: /Find similar/ })).toHaveCount(0);
    }
});
