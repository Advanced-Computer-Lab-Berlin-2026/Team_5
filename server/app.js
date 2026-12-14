import express from "express";
import dns from 'dns';
import cookieParser from "cookie-parser";
import authRoutes from './routes/auth.js';
import lenderItems from './routes/lenderItems.js'
import lenderReservations from './routes/lenderReservations.js'
import itemRoutes from './routes/items.js';
import categoryRoutes from './routes/categories.js';
import adminRoutes from './routes/admin.js';
import { notFound, errorHandler } from './middleware/errorHandler.js';
import { csrfProtection } from './middleware/authSecurity.js';
import wishlistRoutes from './routes/wishlist.js';
import borrowListRoutes from './routes/borrowList.js';
import walletRoutes from './routes/wallet.js';
import noticeRoutes from './routes/notices.js';
import profileRoutes from './routes/profile.js';
import householdRoutes from './routes/household.js';
import waitlistRoutes from './routes/waitlist.js';
import alternativesRoutes from './routes/alternatives.js';
import reservationRoutes from './routes/reservations.js';
import memberReportRoutes from './routes/memberReports.js';
import promoCodeRoutes from './routes/promoCodes.js';
import supportTicketRoutes from './routes/supportTickets.js';
import referralRoutes from './routes/referrals.js';
import reviewRoutes from './routes/reviews.js';
import notificationRoutes from './routes/notifications.js';
import settingsRoutes from './routes/settings.js';
// Define route imports
import lenderRequestRoutes from './routes/lenderRequestRoutes.js';
import adminLenderRequestRoutes from './routes/adminLenderRequestRoutes.js';
import stripeRouter from './routes/stripe.js';
import { handleStripeWebhook } from './controllers/stripeWebhookController.js';
import lenderDashboardRoutes from './routes/lenderDashboard.js';
import reportRoutes from './routes/reports.js';
import adminDamageReportRoutes from './routes/adminDamageReports.js';
import damageReportRoutes from './routes/damageReports.js';
import membershipTierRoutes from './routes/membershipTiers.js';
import membershipRoutes from './routes/membership.js';
import chatbotRoutes from './routes/chatbot.js';
import loyaltyRoutes from './routes/loyalty.js';

const app = express();


dns.setServers(['8.8.8.8', '1.1.1.1']);

app.use(cookieParser());
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }),handleStripeWebhook);
// Covers current and future API routers before they can process a mutation.
app.use('/api', csrfProtection);
app.use(express.json());


app.get('/api/health', (req, res) => {
  if (process.env.NODE_ENV === 'production' && req.method === 'GET' && req.get('X-Proxy-Diagnostic') === '1') {
    console.info(JSON.stringify({
      remoteAddress: req.socket.remoteAddress,
      ip: req.ip,
      ips: req.ips,
      'X-Forwarded-For': req.get('X-Forwarded-For') ?? null,
      'X-Envoy-External-Address': req.get('X-Envoy-External-Address') ?? null,
      'X-Nf-Client-Connection-Ip': req.get('X-Nf-Client-Connection-Ip') ?? null,
      'X-Forwarded-Host': req.get('X-Forwarded-Host') ?? null,
      'X-Forwarded-Proto': req.get('X-Forwarded-Proto') ?? null
    }));
  }
  res.status(200).json({ status : "ok" });
});


app.use('/api/admin', adminRoutes);
// Define your routes here
app.use('/api/lender-requests', lenderRequestRoutes);
app.use('/api/admin/lender-requests', adminLenderRequestRoutes);

app.use('/api/auth', authRoutes)
app.use('/api/lender/items', lenderItems)
app.use('/api/lender/reservations', lenderReservations)
app.use('/api/items', itemRoutes)
app.use('/api/alternatives', alternativesRoutes)
app.use('/api/reservations', reservationRoutes)
app.use('/api/reports', memberReportRoutes)
app.use('/api/promo-codes', promoCodeRoutes)
app.use('/api/support-tickets', supportTicketRoutes)
app.use('/api/categories', categoryRoutes)
app.use('/api/wishlist', wishlistRoutes)
app.use('/api/borrow-list', borrowListRoutes)
app.use('/api/wallet', walletRoutes)
app.use('/api/notices', noticeRoutes)
app.use('/api/profile', profileRoutes)
app.use('/api/household', householdRoutes)
app.use('/api/stripe', stripeRouter);
app.use('/api/referrals', referralRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/waitlist', waitlistRoutes);
app.use('/api/admin/reports', reportRoutes);
app.use('/api/lender/dashboard', lenderDashboardRoutes);
app.use('/api/admin/damage-reports', adminDamageReportRoutes);
app.use('/api/damage-reports', damageReportRoutes);


app.use('/api/membership-tiers', membershipTierRoutes);
app.use('/api/membership', membershipRoutes);
app.use('/api/chatbot', chatbotRoutes);
app.use('/api/loyalty', loyaltyRoutes);


// Keep These at the end for fallback errors
app.use(notFound);
app.use(errorHandler);


export default app;
