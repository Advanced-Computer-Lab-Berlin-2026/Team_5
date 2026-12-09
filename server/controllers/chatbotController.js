import joi from 'joi';
import { askChatbot } from '../services/chatbotService.js';

const chatSchema = joi.object({
    messages: joi.array().items(joi.object({
        role: joi.string().valid('user', 'assistant').required(),
        content: joi.string().trim().min(1).max(4000).required(),
    })).min(1).max(20).required(),
    // the kind of page the user is on, so the answer fits the buttons they can see
    page: joi.string().valid('home', 'catalog', 'item', 'other'),
});

// POST /api/chatbot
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

        let reply;
        try {
            reply = await askChatbot({ role: req.user?.role ?? 'guest', messages, page: value.page });
        } catch (error) {
            console.error('Chatbot error:', error.message);
            return res.status(503).json({ message: 'The assistant is unavailable right now. Please try again later.' });
        }

        return res.status(200).json({ reply });
    } catch (error) {
        next(error);
    }
}