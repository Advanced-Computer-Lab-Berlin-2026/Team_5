import { download, getBlob, request } from './client.js';

const BASE = '/api/lender/items';

export const listMyItems = () => request(BASE);

// fields: see ItemForm. The server accepts name, description, category, depositAmount,
// conditionNotes, pickupLocation, pickupInstructions and borrowingRules.
export const createItem = (fields) => request(BASE, { method: 'POST', body: fields });

export const updateItem = (id, fields) =>
    request(`${BASE}/${encodeURIComponent(id)}`, { method: 'PATCH', body: fields });

export const toggleArchive = (id) =>
    request(`${BASE}/${encodeURIComponent(id)}/archive`, { method: 'PATCH' });

// files: File[] (JPG or PNG, at most 5 MB each, at most 5 photos per item)
export function uploadPhotos(id, files) {
    const form = new FormData();
    files.forEach((file) => form.append('photos', file));
    return request(`${BASE}/${encodeURIComponent(id)}/photos`, { method: 'POST', body: form });
}

// file: a PDF of at most 10 MB. A new manual replaces the old one.
export function uploadManual(id, file) {
    const form = new FormData();
    form.append('manual', file);
    return request(`${BASE}/${encodeURIComponent(id)}/manual`, { method: 'PUT', body: form });
}

// QR label for one of the lender's items, as a PNG Blob. Scanning it opens /lender/items/:id/return.
export const getItemQrCode = (id) => getBlob(`${BASE}/${encodeURIComponent(id)}/qr`);

export const downloadItemQrCode = (id) =>
    download(`${BASE}/${encodeURIComponent(id)}/qr`, { filename: `shareshed-${id}.png` });

// the reservation currently out for the item, for the scanned label's page:
// { item: { _id, name, photos }, reservation: { _id, status, startDate, endDate, borrower, depositAmount, overdue } }
// 404 when the item isn't borrowed right now
export const getItemActiveReservation = (id) =>
    request(`${BASE}/${encodeURIComponent(id)}/active-reservation`);

// totals for the lender's own items: { dashboard: { listedItems, itemsLent, totalDepositsCollected, damageIncidents, damageIncidentRate } }
export const getLenderDashboard = () => request('/api/lender/dashboard');
