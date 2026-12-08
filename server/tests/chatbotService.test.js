import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '../config/env.js';
import { askChatbot } from '../services/chatbotService.js';

const messages = [{ role: 'user', content: 'Where is my wishlist?' }];

// Replaces fetch so the tests never need Ollama running.
function ollamaAnswers(status, body) {
    const fetchMock = vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
}

afterEach(() => {
    vi.unstubAllGlobals();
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
        expect(Object.keys(body).sort()).toEqual(['messages', 'model', 'options', 'stream', 'think']);
        expect(body.options).toEqual({ num_ctx: 8192 });
        expect(body.tools).toBeUndefined();
    });

    it('tells the bot to point at buttons and menus, never at page addresses', async () => {
        const fetchMock = ollamaAnswers(200, { message: { content: 'Press "Help" in the menu.' } });

        await askChatbot({ role: 'member', messages });

        const guide = JSON.parse(fetchMock.mock.calls[0][1].body).messages[0].content;
        const rule = 'Never show web addresses or page paths (such as /wishlist)';
        expect(guide).toContain(rule);
        // apart from the example in that rule, the guide must not mention any page address
        expect(guide.replace(rule, '')).not.toMatch(/(^|[\s("])\/[a-z]/i);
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