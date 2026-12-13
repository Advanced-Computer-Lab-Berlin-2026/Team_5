import { Link } from 'react-router-dom';
import { getMyLoyalty } from '../api/loyalty.js';
import { useAsync } from '../hooks/useAsync.js';
import { Card, EmptyState, Message, PageHeader, Spinner, Table } from '../components';
import { formatDate } from '../utils/format.js';
import styles from './PointsPage.module.css';

// what each history row means, in the member's words
const REASONS = {
    'rental-completed': 'Rental completed',
    'on-time-return': 'Returned on time',
    'clean-return': 'Returned without damage',
    'redeemed': 'Used on a delivery fee',
    'redemption-returned': 'Given back after a cancellation',
};

// Members: their loyalty points, how to earn and spend them, and every change to the balance.
export default function PointsPage() {
    const { data, error, loading } = useAsync(getMyLoyalty);
    const rules = data?.rules;

    return (
        <>
            <PageHeader title="Loyalty points" />
            {loading && <Spinner />}
            <Message type="error">{error}</Message>
            {data && <>
                <Card title="Balance">
                    <p className={styles.balance}>{data.points} <span>points</span></p>
                    <p className={styles.note}>
                        Worth {Math.floor(data.points / rules.pointsPerBlock) * rules.blockValue} ₥ off delivery fees.
                        Your {data.tier} membership earns {data.multiplier}× points{data.tier !== 'Premium' && <>, and a <Link to="/membership">higher plan</Link> earns more</>}.
                    </p>
                </Card>

                <Card title="How it works">
                    <ul className={styles.rules}>
                        <li><strong>{rules.earn['rental-completed']}</strong> points for every rental you return</li>
                        <li><strong>+{rules.earn['on-time-return']}</strong> when you return it on time</li>
                        <li><strong>+{rules.earn['clean-return']}</strong> when it comes back without damage</li>
                        <li>At checkout, every {rules.pointsPerBlock} points take {rules.blockValue} ₥ off delivery fees, up to {rules.maxDeliveryShare * 100}% of each fee.</li>
                        <li>If a booking is cancelled or declined, the points used on it come back.</li>
                    </ul>
                </Card>

                {data.history.length === 0
                    ? <EmptyState icon="box" title="No points yet" description="Return your first rental to start collecting points." />
                    : <Card title="History">
                        <Table rows={data.history} getRowKey={row => row._id ?? `${row.reservation}-${row.reason}`} columns={[
                            { key: 'date', header: 'Date', render: row => formatDate(row.createdAt) },
                            { key: 'reason', header: 'What', render: row => REASONS[row.reason] ?? row.reason },
                            { key: 'reservation', header: 'Booking', render: row => row.reservation ? <Link to={`/reservations/${row.reservation}`}>{row.reservation}</Link> : '' },
                            { key: 'amount', header: 'Points', render: row => <span className={row.amount > 0 ? styles.plus : styles.minus}>{row.amount > 0 ? `+${row.amount}` : row.amount}</span> },
                        ]} />
                    </Card>}
            </>}
        </>
    );
}
