import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../config/env.js';
import { streamChatbot } from '../services/chatbotService.js';

// Replaces Google's SDK so the tests never call Gemini over the internet
const { generateContentStream, GoogleGenAI } = vi.hoisted(() => {
    const generateContentStream = vi.fn();
    const GoogleGenAI = vi.fn(function () {
        this.models = { generateContentStream };
    });
    return { generateContentStream, GoogleGenAI };
});
vi.mock('@google/genai', async importOriginal => ({ ...(await importOriginal()), GoogleGenAI }));

const messages = [{ role: 'user', content: 'Where is my wishlist?' }];

// How Gemini streams an answer: chunks, each with the next few words in .text
function geminiStreams(...pieces) {
    generateContentStream.mockImplementation(async () => (async function* () {
        for (const text of pieces) yield { text };
    })());
}

// The whole answer, put back together from its pieces
async function ask(args) {
    let text = '';
    for await (const piece of streamChatbot(args)) text += piece;
    return text;
}

// What the service sent to Gemini
function request() {
    return generateContentStream.mock.calls.at(-1)[0];
}

// The guide a role gets, as sent to Gemini
async function guideFor(role, page) {
    geminiStreams('ok');
    await ask({ role, messages, page });
    return request().config.systemInstruction;
}

const realKey = env.geminiApiKey;
beforeEach(() => {
    env.geminiApiKey = 'test-key';
});

afterEach(() => {
    env.geminiApiKey = realKey;
    vi.clearAllMocks();
});

describe('streamChatbot', () => {
    it('sends the conversation to Gemini with the app guide and the user role', async () => {
        geminiStreams('Press "Wishlist" ', 'in the header.');

        const reply = await ask({ role: 'member', messages });

        expect(reply).toBe('Press "Wishlist" in the header.');
        expect(request().model).toBe(env.geminiModel);
        expect(request().config.systemInstruction).toContain("The user's role is: member.");
        expect(request().contents).toEqual([{ role: 'user', parts: [{ text: 'Where is my wishlist?' }] }]);
    });

    it('uses the API key from .env', async () => {
        geminiStreams('ok');

        await ask({ role: 'member', messages });

        expect(GoogleGenAI).toHaveBeenCalledWith({ apiKey: 'test-key' });
    });

    it('calls the assistant turns "model", as Gemini expects', async () => {
        geminiStreams('ok');
        const conversation = [
            { role: 'user', content: 'Where is my wishlist?' },
            { role: 'assistant', content: 'Press "Wishlist" in the header.' },
            { role: 'user', content: 'And my wallet?' },
        ];

        await ask({ role: 'member', messages: conversation });

        expect(request().contents.map(content => content.role)).toEqual(['user', 'model', 'user']);
        expect(request().contents[1].parts).toEqual([{ text: 'Press "Wishlist" in the header.' }]);
    });

    it('gives the answer piece by piece, as Gemini writes it', async () => {
        geminiStreams('Press ', '"Help" ', 'in the menu.');

        const pieces = [];
        for await (const piece of streamChatbot({ role: 'member', messages })) pieces.push(piece);

        expect(pieces).toEqual(['Press ', '"Help" ', 'in the menu.']);
    });

    it('drops empty lines at the start of the answer', async () => {
        geminiStreams('\n\n', '  Press', ' "Help".');

        expect(await ask({ role: 'member', messages })).toBe('Press "Help".');
    });

    it('skips chunks that carry no text', async () => {
        geminiStreams(undefined, 'Press "Help".', undefined);

        expect(await ask({ role: 'member', messages })).toBe('Press "Help".');
    });

    it('hands the stop signal to Gemini, so it stops waiting when the user leaves', async () => {
        geminiStreams('ok');
        const stop = new AbortController();

        await ask({ role: 'member', messages, signal: stop.signal });

        expect(request().config.abortSignal).toBe(stop.signal);
    });

    it('only asks Gemini for text and never gives it tools to run actions', async () => {
        geminiStreams('Press "Discover" in the header.');

        await ask({ role: 'lender', messages });

        expect(generateContentStream).toHaveBeenCalledTimes(1);
        expect(Object.keys(request()).sort()).toEqual(['config', 'contents', 'model']);
        expect(Object.keys(request().config).sort()).toEqual(['abortSignal', 'maxOutputTokens', 'systemInstruction', 'thinkingConfig']);
        expect(request().config.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
    });

    it('fails without calling Gemini when GEMINI_API_KEY is missing', async () => {
        env.geminiApiKey = undefined;
        geminiStreams('should not be used');

        await expect(ask({ role: 'member', messages })).rejects.toThrow('GEMINI_API_KEY is not set in .env');
        expect(generateContentStream).not.toHaveBeenCalled();
    });

    it('passes on the error when Gemini refuses the request', async () => {
        generateContentStream.mockRejectedValue(Object.assign(new Error('Resource exhausted'), { status: 429 }));

        await expect(ask({ role: 'guest', messages })).rejects.toMatchObject({ status: 429 });
    });

    it('stops with an error when Gemini fails in the middle of the answer', async () => {
        generateContentStream.mockImplementation(async () => (async function* () {
            yield { text: 'Press ' };
            throw new Error('connection lost');
        })());

        await expect(ask({ role: 'member', messages })).rejects.toThrow('connection lost');
    });

    it('gives nothing when Gemini sends no text', async () => {
        geminiStreams();

        expect(await ask({ role: 'guest', messages })).toBe('');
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
        ['adding an item', { lender: '"Add an item"', member: 'members cannot list items', guest: 'first create an account and log in', admin: 'cannot borrow or lend' }, { member: '"Create item"' }],
        ['cancelling', { member: '"Cancel reservation"', lender: 'Cancelling a booking on your item: not possible' }, {}],
        ['where my bookings are', { member: '"My bookings"', lender: 'lenders have two lists' }, { member: '"Reservations"' }],
        ['reserving', { member: '"Go to checkout"', lender: '"Go to checkout"', guest: '"Can I reserve this item?"', admin: 'no "Reserve" or "Add to wishlist" button' }, {}],
        ['asking for help', { member: '"Help"', lender: '"Help"', admin: '"Support"', guest: 'Is there something on the site I can help you find?' }, { admin: 'press "Help"' }],
        ['becoming a lender', { member: '"Lend"', lender: 'you already are one', guest: 'first create an account and log in', admin: 'cannot borrow or lend' }, { lender: '"Submit request"' }],
        ['damage', { member: 'only the lender reports damage', lender: '"Report damage"', admin: '"Decide"' }, { member: '"Mark as returned"' }],
        ['notifications', { member: 'bell icon', lender: 'bell icon', admin: 'bell icon', guest: 'no menu, bell or basket' }, {}],
    ])('answers "%s" for each role', async (_question, mustHave, mustNotHave) => {
        for (const [role, text] of Object.entries(mustHave)) expect(await guideFor(role), `${role} guide`).toContain(text);
        for (const [role, text] of Object.entries(mustNotHave)) expect(await guideFor(role), `${role} guide`).not.toContain(text);
    });

    // The home page has no header bar and an item's page only has the logo, so a guest's steps depend on the page
    it.each([
        ['home', 'scroll up to the top of this page and press "Register" on the card', '"Join In Your Shed"'],
        ['catalog', 'press "Join In Your Shed" at the top right', 'on the card'],
        ['item', 'press the In Your Shed logo at the top to go to the home page', 'press "Join In Your Shed"'],
    ])('gives a guest on the %s page only the steps for that page', async (page, mustHave, mustNotHave) => {
        const guide = await guideFor('guest', page);

        expect(guide).toContain(mustHave);
        expect(guide).not.toContain(mustNotHave);
    });

    it.each(['guest', 'member', 'lender', 'admin'])('gives the off-topic answer as a full sentence, without a label the bot could copy (%s)', async role => {
        const guide = await guideFor(role);

        expect(guide).not.toContain('Other questions:');
        expect(guide).toContain('answer exactly: "I can only help you find your way around In Your Shed.');
    });

    it('puts the page steps at the very end, so the guide before them stays the same on every page', async () => {
        const onHome = await guideFor('guest', 'home');
        const onCatalog = await guideFor('guest', 'catalog');

        const pageStart = onHome.indexOf('The guest is on');
        expect(pageStart).toBeGreaterThan(0);
        expect(onCatalog.slice(0, pageStart)).toBe(onHome.slice(0, pageStart));
    });

    it('ignores the page for logged-in users, who have the same header everywhere', async () => {
        expect(await guideFor('member', 'home')).toBe(await guideFor('member'));
    });

    it('starts the member and lender guides the same way', async () => {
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
    ])('answers "%s" right away without asking Gemini', async (text, reply) => {
        geminiStreams('should not be used');

        expect(await ask({ role: 'guest', messages: [{ role: 'user', content: text }] })).toBe(reply);
        expect(generateContentStream).not.toHaveBeenCalled();
    });

    it('still asks Gemini when a greeting comes with a question', async () => {
        geminiStreams('Press "Discover" in the header.');

        await ask({ role: 'guest', messages: [{ role: 'user', content: 'Hello, how do I find a drill?' }] });

        expect(generateContentStream).toHaveBeenCalledTimes(1);
    });
});
