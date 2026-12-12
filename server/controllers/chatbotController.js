import joi from 'joi';
import { streamChatbot } from '../services/chatbotService.js';

const chatSchema = joi.object({
    messages: joi.array().items(joi.object({
        role: joi.string().valid('user', 'assistant').required(),
        content: joi.string().trim().min(1).max(4000).required(),
    })).min(1).max(20).required(),
    // the kind of page the user is on, so the answer fits the buttons they can see
    page: joi.string().valid('home', 'catalog', 'item', 'other'),
});

// POST /api/chatbot
// Answers as plain text, sent piece by piece while the model writes it, so the first words show up quickly
export async function chatWithBot(req, res, next) {
    try {
        const { value, error } = chatSchema.validate(req.body ?? {}, { stripUnknown: true });
        if (error) return res.status(400).json({ message: error.message });

        const messages = value.messages;
        // the conversation must start with the user and end with the user's new question
        while (messages.length && messages[0].role !== 'user') messages.shift();
        if (!messages.length || messages.at(-1).role !== 'user') {
            return res.status(400).json({ message: 'The last message must be your question' });
        }

        // if the user closes the chat or the page, we stop waiting for the answer
        const stop = new AbortController();
        res.on('close', () => stop.abort());
        const pieces = streamChatbot({ role: req.user?.role ?? 'guest', messages, page: value.page, signal: stop.signal });

        // wait for the first words, so a failure can still be answered with a normal error
        let first;
        try {
            first = await pieces.next();
        } catch (error) {
            console.error('Chatbot error:', error.message);
            // 429: the free Gemini plan allows only so many questions per minute and per day
            const message = error.status === 429
                ? 'The assistant is busy right now. Please try again in a minute.'
                : 'The assistant is unavailable right now. Please try again later.';
            return res.status(503).json({ message });
        }

        res.status(200).type('text/plain; charset=utf-8').set('Cache-Control', 'no-cache');
        if (!first.done) res.write(first.value);
        try {
            for await (const piece of pieces) res.write(piece);
        } catch (error) {
            // the answer already started, so the user keeps what arrived so far
            if (!stop.signal.aborted) console.error('Chatbot error:', error.message);
        }
        return res.end();
    } catch (error) {
        next(error);
    }
}