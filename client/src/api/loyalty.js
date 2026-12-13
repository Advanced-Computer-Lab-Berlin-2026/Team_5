import { request } from './client.js';

// members: { points, tier, multiplier, history: [{ amount, reason, reservation, multiplier, createdAt }], rules }
export const getMyLoyalty = () => request('/api/loyalty');
