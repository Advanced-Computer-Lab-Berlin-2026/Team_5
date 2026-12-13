import { request } from './client.js';

// Paying for the whole borrow list (members only). Each attempt has its own idempotency key: a retry of the same attempt
// sends the same key, so the server never charges twice.
const withKey = (key) => ({ 'Idempotency-Key': key });
// usePoints (members): pay up to half of each delivery fee with loyalty points, in blocks of 100 points = 5 ₥
const checkoutBody = (promoCode, usePoints) => ({ ...(promoCode && { promoCode }), ...(usePoints && { usePoints: true }) });

// The price of the borrow list. { totalDeposit, originalTotal, promoCode, discountPercent, deliveryFee, total, pointsRedeemed, pointsDiscount, pointsBalance }
export const quoteCheckout = (promoCode, usePoints) => request('/api/wallet/checkout/quote', { method: 'POST', body: checkoutBody(promoCode, usePoints) });

// Pays from the wallet. Resolves to { checkoutId, reservations, totalDeposit, originalTotal, promoCode, pointsRedeemed, remainingBalance, replayed }
export const payWithWallet = (key, promoCode, usePoints) =>
    request('/api/wallet/checkout', { method: 'POST', headers: withKey(key), body: checkoutBody(promoCode, usePoints) });

// Starts a card payment. Resolves to { paymentId, clientSecret, amount (cents), currency }. The bookings are made once Stripe
// confirms the payment to the server, so afterwards poll getCardPaymentStatus.
export const startCardPayment = (key, promoCode, usePoints) =>
    request('/api/stripe/payment-intent', { method: 'POST', headers: withKey(key), body: checkoutBody(promoCode, usePoints) });

// { paymentId, status: 'awaiting_payment' | 'completed' | 'refund_pending' | 'refunded', amount, reservations }
export const getCardPaymentStatus = (paymentId) => request(`/api/stripe/payments/${encodeURIComponent(paymentId)}/status`);
export const reconcileCardPayment = (paymentId) => request(`/api/stripe/payments/${encodeURIComponent(paymentId)}/reconcile`, { method: 'POST' });

// Checks a promo code against one item. { code, discountPercent, discountAmount, discountedDeposit, ... }
export const validatePromoCode = (code, itemId) => request('/api/promo-codes/validate', { method: 'POST', body: { code, itemId } });

// a fresh key for a new checkout attempt
export const newIdempotencyKey = () => (window.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`);
