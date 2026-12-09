import { request } from './client.js';

// messages: [{ role: 'user' | 'assistant', content }]
// page: 'home' | 'catalog' | 'item' | 'other', so the answer fits the buttons on the screen. Returns { reply }
export const sendChatMessage = (messages, page) => request('/api/chatbot', { method: 'POST', body: { messages, page } });