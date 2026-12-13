import { requestText } from './client.js';

// messages: [{ role: 'user' | 'assistant', content }]
// page: 'home' | 'catalog' | 'item' | 'other', so the answer fits the buttons on the screen
// onText: gets each piece of the answer while the assistant is still writing it
export const sendChatMessage = (messages, page, onText) =>
    requestText('/api/chatbot', { body: { messages, page }, onText });
