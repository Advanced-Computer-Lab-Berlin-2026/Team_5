import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { getItemActiveReservation } from '../api/lenderItems.js';
import { markReturnedGood } from '../api/lenderReservations.js';
import { useAction } from '../hooks/useAction.js';
import { useAsync } from '../hooks/useAsync.js';
import { Button, Card, ConfirmDialog, DetailList, EmptyState, Message, PageHeader, Spinner } from '../components';
import { ItemImage } from '../components/ItemImage.jsx';
import { formatDate } from '../utils/format.js';
import styles from './ItemReturnPage.module.css';

const borrowerName = borrower => borrower?.profile?.name ?? borrower?.username ?? borrower?._id ?? borrower;

// Lender: where an item's QR label leads. Shows who has the item right now and confirms the return in one tap.
// Damage still goes through the reservation page, which has the photo upload and report form.
export default function ItemReturnPage() {
    const { id } = useParams();
    const { data, error, loading } = useAsync(() => getItemActiveReservation(id), [id]);
    const giveBack = useAction();
    const [confirming, setConfirming] = useState(false);
    const [returned, setReturned] = useState(false);

    if (loading && !data) return <><PageHeader title="Confirm return" backTo="/lender/items" backLabel="Back to my items" /><Spinner /></>;

    if (!data) {
        // 404 for a missing item or one nobody is borrowing; 403 for another lender's item
        return <>
            <PageHeader title="Confirm return" backTo="/lender/items" backLabel="Back to my items" />
            {error === "This item isn't currently borrowed"
                ? <EmptyState title="Nothing to return" description="This item isn't out with a borrower right now. It may already have been returned."
                    action={<Button to="/reservations">Open my reservations</Button>} />
                : <Message type="error">{error}</Message>}
        </>;
    }

    const { item, reservation } = data;
    const borrower = borrowerName(reservation.borrower);

    async function confirmReturn() {
        const ok = await giveBack.run(() => markReturnedGood(reservation._id), `Marked as returned. The deposit goes back to ${borrower}.`);
        if (ok) { setConfirming(false); setReturned(true); }
    }

    return <>
        <PageHeader title="Confirm return" backTo="/lender/items" backLabel="Back to my items" />
        <div className={styles.layout}>
            <ItemImage src={item.photos?.[0]?.url} alt={item.name} className={styles.photo} loading="eager" />
            <Card title={item.name}
                footer={returned
                    ? <Button variant="secondary" to={`/reservations/${reservation._id}`}>Open the reservation</Button>
                    : <div className={styles.buttons}>
                        <Button onClick={() => { giveBack.reset(); setConfirming(true); }}>Returned in good condition</Button>
                        <Button variant="secondary" to={`/reservations/${reservation._id}`}>Report damage instead</Button>
                    </div>}>
                <DetailList rows={[
                    ['Borrower', borrower],
                    ['Borrowed', formatDate(reservation.startDate)],
                    ['Due back', `${formatDate(reservation.endDate)}${reservation.overdue ? ' (overdue)' : ''}`],
                    ['Deposit', `${reservation.depositAmount} ₥`]
                ]} />
                {reservation.overdue && !returned && <Message type="info">This item is late. The late fee is charged automatically when you confirm the return.</Message>}
                <Message type="success">{giveBack.success}</Message>
            </Card>
        </div>
        <ConfirmDialog open={confirming} title="Confirm the return?" tone="dark" confirmLabel="Yes, it's back" cancelLabel="Not yet"
            pending={giveBack.pending} error={giveBack.error} onConfirm={confirmReturn} onClose={() => setConfirming(false)}>
            {`${item.name} is back in good condition. The ${reservation.depositAmount} ₥ deposit goes back to ${borrower}. This can't be undone.`}
        </ConfirmDialog>
    </>;
}
