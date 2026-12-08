import { request } from './client.js';

// messages: [{ role: 'user' | 'assistant', content }]. Returns { reply }
export const sendChatMessage = (messages) => request('/api/chatbot', { method: 'POST', body: { messages } });