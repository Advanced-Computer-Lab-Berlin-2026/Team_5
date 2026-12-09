import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '../config/env.js';
import { askChatbot, warmUpChatbot } from '../services/chatbotService.js';

const messages = [{ role: 'user', content: 'Where is my wishlist?' }];

// Replaces fetch so the tests never need Ollama running.
function ollamaAnswers(status, body) {
    const fetchMock = vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
}

// The guide a role gets, as sent to Ollama
async function guideFor(role) {
    const fetchMock = ollamaAnswers(200, { message: { content: 'ok' } });
    await askChatbot({ role, messages });
    return JSON.parse(fetchMock.mock.calls[0][1].body).messages[0].content;
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('askChatbot', () => {
    it('sends the conversation to Ollama with the app guide and the user role', async () => {
        const fetchMock = ollamaAnswers(200, { message: { content: '  Press "Wishlist" in the header.  ' } });

        const reply = await askChatbot({ role: 'member', messages });

        expect(reply).toBe('Press "Wishlist" in the header.');
        const [url, options] = fetchMock.mock.calls[0];
        expect(url).toBe(`${env.ollamaUrl}/api/chat`);
        const body = JSON.parse(options.body);
        expect(body).toMatchObject({ model: env.chatbotModel, stream: false });
        expect(body.messages[0].role).toBe('system');
        expect(body.messages[0].content).toContain("The user's role is: member.");
        expect(body.messages.slice(1)).toEqual(messages);
    });

    it('only asks Ollama for text and never gives it tools to run actions', async () => {
        const fetchMock = ollamaAnswers(200, { message: { content: 'Press "Discover" in the header.' } });

        await askChatbot({ role: 'lender', messages });

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(Object.keys(body).sort()).toEqual(['keep_alive', 'messages', 'model', 'options', 'stream', 'think']);
        expect(body.options).toEqual({ num_ctx: 8192, num_batch: 128 });
        expect(body.tools).toBeUndefined();
    });

    it.each(['guest', 'member', 'lender', 'admin'])('tells the bot to point at buttons, never at page addresses (%s)', async role => {
        const guide = await guideFor(role);

        const rule = 'Never show web addresses or page paths (such as /wishlist)';
        expect(guide).toContain(rule);
        // apart from the example in that rule, the guide must not mention any page address
        expect(guide.replace(rule, '')).not.toMatch(/(^|[\s("])\/[a-z]/i);
    });

    it('gives each role only its own part of the guide', async () => {
        const guest = await guideFor('guest');
        const member = await guideFor('member');
        const lender = await guideFor('lender');
        const admin = await guideFor('admin');

        expect(guest).toContain('"Join In Your Shed"');
        expect(guest).not.toContain('"Mods"');
        expect(guest).not.toContain('"My items"');
        expect(guest.length).toBeLessThan(member.length / 2);

        expect(member).toContain('"Report this item"');
        expect(member).not.toContain('"Approve"');
        expect(member).not.toContain('"Mods"');

        expect(lender).toContain('"Approve"');
        expect(lender).not.toContain('"Report this item"');

        expect(admin).toContain('"Mods"');
        expect(admin).not.toContain('"Go to checkout"');
        expect(admin).toContain("The user's role is: admin.");
    });

    // Questions more than one role asks: each role's guide must hold that role's own answer, and not another role's
    it.each([
        ['changing the password', { member: '"Save password"', lender: '"Save password"', admin: 'admins have no "Profile"', guest: '"Forgot password?"' }, { admin: '"Save password"' }],
        ['reporting someone', { member: '"Report this person"', lender: 'Lenders have no report buttons', admin: '"Mods"' }, { lender: '"Report this person"', admin: '"Report this person"' }],
        ['adding an item', { lender: '"Add an item"', member: 'members cannot list items', guest: '"Apply to become a lender"', admin: 'cannot borrow or lend' }, { member: '"Create item"' }],
        ['cancelling', { member: '"Cancel reservation"', lender: 'Cancelling a booking on your item: not possible' }, {}],
        ['where my bookings are', { member: '"My bookings"', lender: 'mention both' }, { member: '"Reservations"' }],
        ['reserving', { member: '"Go to checkout"', lender: '"Go to checkout"', guest: 'log in or create one first', admin: 'no "Reserve" or "Add to wishlist" button' }, {}],
        ['asking for help', { member: '"Help"', lender: '"Help"', admin: '"Support"', guest: 'log in or create an account first' }, { admin: 'press "Help"' }],
        ['becoming a lender', { member: '"Lend"', lender: 'you already are one', guest: '"Apply to become a lender"', admin: 'cannot borrow or lend' }, { lender: '"Submit request"' }],
        ['damage', { member: 'only the lender reports damage', lender: '"Report damage"', admin: '"Decide"' }, { member: '"Mark as returned"' }],
        ['notifications', { member: 'bell icon', lender: 'bell icon', admin: 'bell icon', guest: 'no menu, bell or basket' }, {}],
    ])('answers "%s" for each role', async (_question, mustHave, mustNotHave) => {
        for (const [role, text] of Object.entries(mustHave)) expect(await guideFor(role), `${role} guide`).toContain(text);
        for (const [role, text] of Object.entries(mustNotHave)) expect(await guideFor(role), `${role} guide`).not.toContain(text);
    });

    it('tells guests about the log in card, because the home page has no header bar', async () => {
        const guide = await guideFor('guest');

        expect(guide).toContain('The home page has no header bar');
        expect(guide).toContain('press "Register" on the card');
    });

    it.each(['guest', 'member', 'lender', 'admin'])('gives the off-topic answer as a full sentence, without a label the bot could copy (%s)', async role => {
        const guide = await guideFor(role);

        expect(guide).not.toContain('Other questions:');
        expect(guide).toContain('answer exactly: "I can only help you find your way around In Your Shed.');
    });

    it('starts the member and lender guides the same way, so Ollama can reuse what it read', async () => {
        const member = await guideFor('member');
        const lender = await guideFor('lender');

        const shared = member.indexOf('This user is a member.');
        expect(shared).toBeGreaterThan(0);
        expect(lender.slice(0, shared)).toBe(member.slice(0, shared));
    });

    it('uses the guest guide for a role it does not know', async () => {
        const guide = await guideFor('visitor');

        expect(guide).toContain('This user is a guest');
        expect(guide).toContain("The user's role is: guest.");
    });

    it.each([
        ['hello', 'Hi! What would you like to find or do in In Your Shed?'],
        ['Hey there!!', 'Hi! What would you like to find or do in In Your Shed?'],
        ['Thank you :)', 'You are welcome! Is there anything else I can help you find?'],
        ['bye', 'Bye! Come back any time you need help finding something.'],
    ])('answers "%s" right away without asking Ollama', async (text, reply) => {
        const fetchMock = ollamaAnswers(200, { message: { content: 'should not be used' } });

        expect(await askChatbot({ role: 'guest', messages: [{ role: 'user', content: text }] })).toBe(reply);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('still asks Ollama when a greeting comes with a question', async () => {
        const fetchMock = ollamaAnswers(200, { message: { content: 'Press "Discover" in the header.' } });

        await askChatbot({ role: 'guest', messages: [{ role: 'user', content: 'Hello, how do I find a drill?' }] });

        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('throws when Ollama answers with an error', async () => {
        ollamaAnswers(404, { error: 'model not found' });

        await expect(askChatbot({ role: 'guest', messages })).rejects.toThrow('Ollama answered with status 404');
    });

    it('returns an empty reply when Ollama sends no text', async () => {
        ollamaAnswers(200, {});

        expect(await askChatbot({ role: 'guest', messages })).toBe('');
    });
});

describe('warmUpChatbot', () => {
    it('has Ollama read the members guide once, with the same settings as a real question', async () => {
        vi.spyOn(console, 'log').mockImplementation(() => {});
        const fetchMock = ollamaAnswers(200, { message: { content: 'H' } });

        await warmUpChatbot();

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.messages).toHaveLength(1);
        expect(body.messages[0].content).toContain("The user's role is: member.");
        expect(body.keep_alive).toBe('1h');
        expect(body.options).toEqual({ num_ctx: 8192, num_batch: 128, num_predict: 1 });
    });

    it('does not crash the server when Ollama is not running', async () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fetch failed')));

        await expect(warmUpChatbot()).resolves.toBeUndefined();
        expect(log).toHaveBeenCalledWith('Chatbot warm-up skipped (is Ollama running?): fetch failed');
    });
});
