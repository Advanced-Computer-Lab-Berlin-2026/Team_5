# ACL — Team 5

Full Stack project for Advanced Computer Lab, Team 5. The backend uses Node.js, Express, ES Modules (`import` / `export`), and MongoDB through Mongoose. It currently provides health checks, registration, cookie-based authentication, and password recovery.

## Getting started

1. Copy `.env.sample` to `.env` in the project root.
2. Fill in all required values listed below. Use `NODE_ENV=local` for local HTTP development.
3. Install dependencies and start the backend from the `server` directory:

   ```bash
   cd server
   npm install
   npm run dev
   ```

Use Node.js 24 to match the CI environment. Commit `package-lock.json` whenever dependencies change; CI uses `npm ci` to install the locked dependency versions.

The server listens on the configured port. Nodemon restarts it when source files change. Startup connects to MongoDB before listening. Check `GET /api/health` to confirm the API is responding.

Keep secrets in `.env` and out of Git. Update `.env.sample` with placeholders whenever a new environment variable is required.


### Required environment values

| Variable | Purpose |
| --- | --- |
| `BACKEND_PORT` | HTTP listening port, for example `3000`. |
| `JWT_SECRET` | Strong random secret used to sign and verify access JWTs. Keep it private and consistent across instances. |
| `MONGODB_URI` | MongoDB connection URI. |
| `NODE_ENV` | Use `local` locally and `production` for deployment over HTTPS. Only the exact value `production` enables Secure auth cookies. |
| `CLOUDINARY_CLOUD_NAME` | Cloud name from the Cloudinary dashboard, used to store lender documents. |
| `CLOUDINARY_API_KEY` | Cloudinary API key. |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret. Keep it private. |
| `NOTIFY_SMTP_USER` | App Gmail address for password-reset and notification mail (optional for boot; required to actually send mail). |
| `NOTIFY_SMTP_PASS` | App Gmail app password for the same. |
| `RETURN_REMINDER_CRON` | Optional cron expression for the return-reminder job (default `0 9 * * *`, 09:00 Europe/Berlin). |
| `RENEWAL_REMINDER_CRON` | Optional cron expression for the membership renewal-reminder job (default `0 9 * * *`, 09:00 Europe/Berlin). |
| `ENABLE_JOBS` | Optional; set to `false` to disable in-process cron jobs. Jobs never start when `NODE_ENV=test`. |
| `CLIENT_URL` | Optional React client address for server-generated links such as QR labels. Defaults to the first `FRONTEND_URL` origin in production when configured, or `http://localhost:5173` otherwise. Set it to your machine's LAN address when scanning labels from a phone during development. |
| `FRONTEND_URL` | Comma-separated trusted frontend origins for production API writes. |
| `NETLIFY_PROXY_SECRET` | Shared runtime secret for signed Netlify proxy requests. Configure the same value on Netlify and Northflank for production client-IP rate limiting. |
| `GEMINI_API_KEY` | Optional. Google Gemini API key for the help chatbot; create one for free at https://aistudio.google.com/apikey. Without it the rest of the site works and the chat says the assistant is unavailable. |
| `GEMINI_MODEL` | Optional. Gemini model for the help chatbot, default `gemini-3.5-flash-lite` (fast, with a higher free limit than the full Flash models). |

The reservation expiry job runs every minute when jobs are enabled. It cancels requests still pending at their start time and returns any collected deposit in full to the borrower's wallet.
Pending requests hold their dates until rejection, cancellation, or expiry. Failed notification emails are retried by a separate scheduled job.

Membership tiers are records in `membershiptiers`. To add a tier, give it a unique name in both `_id` and `tier`, and set `annual_fee`, `deposit_discount`, `waitlistPriority`, and `maxConcurrentReservations`. Lower waitlist priority numbers are served first. Existing Basic, Plus, and Premium records can omit the last two fields to retain their default benefits.

Required boot values must be nonempty. Configuration is captured at module load;
restart the server after changing it.

In the Cloudinary dashboard, enable **Settings → Security → Allow delivery of
PDF and ZIP files** so PDF documents can be opened.

On Windows PowerShell, use `npm.cmd` if the execution policy blocks `npm.ps1`.

## Project backbone

### Auth security configuration

Set `NODE_ENV=production` when deploying over HTTPS. Both auth cookies then use
`Secure`; local HTTP development keeps them usable without HTTPS.

CSRF protection is mounted once at `/api` before all API routers. POST, PUT,
PATCH, DELETE, and other unsafe methods must supply a trusted `Origin`, or a
`Referer` with a trusted origin when Origin is absent. Missing, null, and
untrusted origins return 403 before the controller runs, even with valid auth
cookies. GET, HEAD, and OPTIONS bypass this check; GET and HEAD handlers must
never change data. Protected read routes still need `requireAuth`.

The trusted origin is `http://localhost:3000` in local development. In
production, the allowed origins are read from `FRONTEND_URL`.
Postman and command-line clients must explicitly send the Origin header on
unsafe requests. Browsers supply it automatically. This check does not enable
CORS, authenticate users, or replace ownership checks. Keep auth cookies
`HttpOnly` and `SameSite=Strict`, with `Secure` enabled in production.

Auth limits are per client IP: login allows 20 requests per 15 minutes,
registration 10 per 15 minutes, and the three password reset endpoints share
10 per 15 minutes. Refresh allows 60 requests per minute and logout 30 per
minute. Exceeding a budget returns 429 with `Retry-After`. These limits use an
in-memory store for a single server process; multiple instances need a shared
store. In production, a verified Netlify proxy signature allows the limiter to
use Netlify's client IP header. Other requests use their socket peer's IP.

Only one concurrent refresh can rotate a token. A rejected refresh returns 401
without clearing cookies, preserving the winning request's cookies. Browser
clients should coordinate refreshes and retry pending requests after the shared
refresh succeeds; do not automatically log out on a losing concurrent refresh.

```text
.
├── .env.sample
├── README.md
└── server/
    ├── index.js
    ├── app.js
    ├── package.json
    ├── config/
    │   └── env.js
    ├── controllers/
    ├── middleware/
    ├── models/
    ├── routes/
    └── tests/
```

| File or folder | Responsibility |
| --- | --- |
| `server/index.js` | Starts the server using the validated configuration. Connects to MongoDB before starting the HTTP listener. |
| `server/app.js` | Creates and exports the Express app. Registers cookie parsing, API-wide CSRF protection, JSON parsing, routes, and error handling. |
| `server/config/` | Holds application configuration. `env.js` loads the root `.env`, requires the configured values, and exports the named `env` object. |
| `server/routes/` | Maps HTTP methods and URLs to controllers and applies middleware where needed. |
| `server/controllers/` | Handles requests, implements business logic, interacts with models, and sends responses. |
| `server/models/` | Defines database schemas and models. |
| `server/middleware/` | Holds shared request processing, such as authentication, validation, and error handling. |
| `server/tests/` | Holds automated tests for application behavior. Run them from `server` with `npm run test`. |

For protected endpoints, the intended request flow is:

```text
Request -> Cookie parsing -> CSRF check -> JSON parsing -> Router
        -> requireAuth -> Role/ownership checks -> Controller -> Model -> Response
```

Public endpoints, such as login, do not require an access token. Their unsafe requests still pass the CSRF origin check and endpoint rate limits.
Keeping app configuration in `app.js` separate from startup in `index.js` allows tests to import the app without starting a listening server.

Empty folders contain `.gitkeep` files so Git includes them. Remove these placeholders when actual files are added.


## Authentication and API usage

All request bodies below are JSON unless noted. Responses use JSON, including
errors with `{ message }`. Auth endpoints are under `/api/auth`. Lender
verification is under `/api/lender-requests` (members) and
`/api/admin/lender-requests` (admins). Notifications, settings, reservation
chat, and item manuals are documented in the same table.

| Method and path | Request body | Successful behavior |
| --- | --- | --- |
| `GET /api/health` | None | Returns `{ "status": "ok" }`. |
| `POST /api/auth/register` | `username`, `name`, `email`, `password`; optional `phoneNumber`, `homeAddress` | Creates a member; user must then log in. |
| `POST /api/auth/login` | `username`, `password` | Sets both auth cookies and returns public user information. |
| `POST /api/auth/refresh` | None; refresh cookie required | Consumes the existing refresh session and issues new access and refresh cookies. |
| `POST /api/auth/logout` | None | Deletes the matching refresh session, clears both cookies, and succeeds even without a cookie. |
| `POST /api/auth/forget-password` | `email` | Sends a six-digit code if the account exists; returns the same success message for unknown accounts. Uses `NOTIFY_SMTP_*`. |
| `POST /api/auth/verify-reset-otp` | `email`, `otp` as a six-digit string | Exchanges the code for a reset token returned in JSON. |
| `POST /api/auth/reset-password` | `resetToken`, `newPassword` | Changes the password, revokes all of the user's refresh sessions, and clears this browser's auth cookies. |
| `POST /api/reports` | Member only; `targetType` (`item` or `user`), `targetId`, `reason` | Creates an open report for an item listing or user. |
| `GET /api/admin/reports?status=open` | Admin only; optional `status` (`open`, `flagged`, `removed`, `dismissed`, or `all`) | Lists reports with reporter and target details; defaults to open reports. |
| `PATCH /api/admin/reports/:id/decision` | Admin only; `action` (`flag`, `remove`, or `dismiss`) | Flags or removes the reported target, or dismisses the report. Flagging a user suspends them; removing a user deletes their account. |
| `POST /api/admin/promo-codes` | Admin only; `code`, `discountPercent`; optional `expiresAt`, `maxUses`, `minimumDeposit` | Creates an active promotional discount code. |
| `GET /api/admin/promo-codes` | Admin only | Lists all codes with redemption counts and derived statuses (`active`, `inactive`, `expired`, `usage-limit-reached`). |
| `GET /api/admin/promo-codes/usage` | Admin only; optional `code`, `from`, `to` | Reports recorded redemptions with user, reservation, transaction details, and per-code totals. |
| `POST /api/promo-codes/validate` | Member only; `code`, `itemId` | Validates an active, unexpired promo code and returns a discounted deposit quote without recording usage. |
| `POST /api/support-tickets` | Member only; `subject`, `message` | Creates an in-progress support ticket with the member's initial message. |
| `GET /api/support-tickets` | Member only | Lists the signed-in member's tickets, statuses, and message history. |
| `GET /api/admin/support-tickets` | Admin only; optional `status` (`in-progress`, `resolved`, or `all`) | Lists tickets with member details; defaults to all statuses. |
| `POST /api/admin/support-tickets/:id/respond` | Admin only; `message`, optional `resolve` boolean | Adds an admin reply and optionally resolves the ticket in the same request. Resolved tickets cannot receive further replies. |
| `GET /api/lender/items/:id/qr` | None; verified lender only; owner of the item | Returns a PNG QR label (`image/png`) to print and stick on the item. Scanning it opens the client page `CLIENT_URL/lender/items/:id/return`. Works for archived items too. `404` for a missing or malformed item id; `403` for another lender's item. |
| `GET /api/lender/items/:id/active-reservation` | None; verified lender only; owner of the item | Returns `{ item: { _id, name, photos }, reservation: { _id, status, startDate, endDate, borrower, depositAmount, overdue } }` for the item's `active` reservation, for the scanned label's confirm-return page. Confirm with `PATCH /api/lender/reservations/:id/return` or report damage with `POST /api/lender/reservations/:id/damage`. `404` if the item is missing or not currently borrowed; `403` for another lender's item. |
| `GET /api/lender/reservations` | None; verified lender only | Lists the lender's pending requests with item and borrower details. |
| `PATCH /api/lender/reservations/:id/approve` | None; verified lender only | Changes a pending request to `upcoming` and notifies the borrower. |
| `PATCH /api/lender/reservations/:id/reject` | None; verified lender only | Changes a pending request to `rejected`, freeing its dates, and credits the deposit to the borrower's wallet. |
| `GET /api/items?startDate=&endDate=` | None; public; both dates together, `endDate` after `startDate`; works with `category`, `search`, `page`, `limit` | Leaves out items with a pending, upcoming or active reservation that overlaps the dates. |
| `GET /api/alternatives/:itemId` | Public. Optional ISO `startDate` and `endDate` supplied together | Suggests public listings in the same category, ranked by matching attributes. With dates, excludes listings with overlapping pending, upcoming or active reservations. |
| `POST /api/borrow-list/:itemId` | `startDate`, `endDate` (not in the past); member or lender | Adds the item to the borrow list if it is free for those dates. `409` if already in the list or booked; `403` for your own item. |
| `PATCH /api/borrow-list/:itemId` | `startDate`, `endDate` (same rules as adding: ISO dates, end after start, start not in the past); member or lender | Changes the dates of one entry already in the borrow list and leaves the other entries alone. Returns `200` with `{ message, entry }`. `400` for an invalid item id or dates; `404` if the item is not in the borrow list; `409` if the item is reserved for the new dates. |
| `GET /api/borrow-list` | None; member or lender | Returns the borrow list with each item's name, category, photos, deposit, pickup location and dates. |
| `GET /api/lender-requests` | None; login required | Returns the member's `verification`: status and uploaded documents. |
| `POST /api/lender-requests/documents/:slot` | Form data with a `file` field (PDF, JPEG, JPG or PNG, max 5 MB); `:slot` is `id` or `addressProof` | Uploads or replaces the document while the request is not submitted (or after a rejection). Lenders and admins get `403`. |
| `DELETE /api/lender-requests/documents/:slot` | None | Removes the document while the request is not submitted. |
| `POST /api/lender-requests/submit` | None | Submits the request for review (status `pending`); both documents are required. |
| `GET /api/admin/lender-requests` | None; admin only; optional `?status=` `pending` (default), `accepted` or `rejected` | Lists users with that verification status. |
| `GET /api/admin/lender-requests/:username` | None; admin only | Returns the applicant's username, profile and verification with documents. |
| `GET /api/admin/lender-requests/:username/documents/:slot` | None; admin only; optional `?download=true` | Redirects to a signed Cloudinary link to view or download the document. |
| `PATCH /api/admin/lender-requests/:username/decision` | `decision` (`accept` or `reject`); `reason` required when rejecting | Accept sets the role to `lender` and status `accepted`; reject sets status `rejected` and saves the reason in `verification.note`. |
| `GET /api/items/:id/calendar` | None; login required | Returns `{ reservations: [{ startDate, endDate }] }` for the item, sorted by start date. Only `pending`, `upcoming` and `active` reservations are included, and only their dates (no borrower or other details). `400` for an invalid item id; `404` if the item is missing, flagged, or its lender is suspended. |
| `POST /api/reservations` | `itemId` (`ITM-` id), `startDate`, `endDate` (ISO dates, start must be in the future and before end); optional `deliveryFlag` (boolean); `deliveryAddress` required when `deliveryFlag` is true; CSRF origin required | Creates a reservation for the signed-in member, lender or admin; returns `201` with `{ message, reservationId }`. Deposit is taken from the item, reduced by the best membership discount (the borrower's own tier or an accepted household member's tier, see Membership below), and is charged to the borrower's wallet when the reservation is created. The reservation and its deposit payment are recorded in the same transaction. The reply also has `depositAmount` and `discountPercent`; when delivery is requested the item's delivery fee is stored. `400` for missing or invalid fields, past dates, a duration over the item's `maxDurationDays` (default 30), reserving your own item, or delivery on an item that does not offer it. `403` if the borrower's trust score is below the item's minimum or the lender is suspended. `404` if the item is missing, archived or flagged. `409` if the dates overlap an existing reservation or the wallet payment cannot be made. `403` also when the borrower already has as many open (pending, upcoming or active) reservations as their tier allows. |
| `GET /api/notifications` | None; login required; optional `?page=` (default 1) and `?limit=` (default 10, max 50) | Returns the caller's in-app notifications newest first, with pagination. |
| `PATCH /api/notifications/:id/read` | None; login required; CSRF origin required | Marks that notification as read for the caller only; another user's id is `404`. |
| `GET /api/settings/email-preferences` | None; member or lender cookie | Returns `{ emailPreferences: { reservations, promotions, communityNotices } }` (missing fields default to on). |
| `PATCH /api/settings/email-preferences` | One or more of `reservations`, `promotions`, `communityNotices` (booleans); CSRF origin required | Updates only the fields sent; returns the normalized preferences. Email category switches gate SMTP only; in-app notifications still save. |
| `GET /api/reservations/:reservationId/messages` | None; login required; optional `?after=` ISO date | Lists chat messages for an `upcoming` or `active` reservation if the caller is borrower or lender. Outsiders get `404`. Wrong status gets `403`. |
| `POST /api/reservations/:reservationId/messages` | `text` (1–1000 chars); CSRF origin required | Appends a message from the caller on an `upcoming` or `active` reservation they participate in; returns `201` with the new message. |
| `GET /api/items/:id/manual` | None; public (no login); optional `?download=true` | If the item is visible (same rules as item details) and has a usage manual, redirects to a signed Cloudinary PDF URL. Missing item → `404` item; no manual → `404` manual. |
| `POST /api/waitlist/:itemId` | `startDate`, `endDate` | Joins the waitlist when a pending, upcoming, or active reservation overlaps the requested dates; authenticated members, admins, and lenders. |
| `GET /api/admin/reports/referrals` | No query parameters. Admin session required. | Returns all-time totals for referrals sent, referrals converted, and wallet credits issued. |
| `GET /api/waitlist` | None | Returns the signed-in user's waitlist entries with item details populated; authenticated members, admins, and lenders. |
| `DELETE /api/waitlist/WTL-...` | None | Removes the signed-in user's waitlist entry; authenticated members, admins, and lenders. |
| `DELETE /api/waitlist/:itemId` | None | Removes all waitlist entries for the item; authenticated members, admins, and lenders. |
| `GET /api/reservations/:reservationId/delivery` | None | Returns the reservation's delivery object to the borrower or an admin. |
| `POST /api/reservations/:reservationId/delivery` | `status` (`preparing`, `out-for-delivery` or `delivered`) | Updates the reservation's delivery status for the lender or an admin. |
| `GET /api/admin/reports/usage` | None; admin only; `?month=YYYY-MM` (default current month) or `?from=YYYY-MM-DD&to=YYYY-MM-DD`; optional `?item=` and `?category=` | Counts confirmed reservations (upcoming, active, completed) that start in the period, per item and per category, with days reserved and deposits. |
| `GET /api/admin/reports/usage/export` | Same query as the usage report plus `?format=` `csv` or `pdf` | Downloads the usage report as a file. |
| `GET /api/admin/reports/damage` | None; admin only; optional `?status=` `pending-review`, `decided`, `disputed` or `resolved` | Lists one case per reservation with its report, dispute and resolution history, status and forfeited deposit. |
| `GET /api/admin/reports/damage/export` | `?format=` `csv` or `pdf`; optional `?status=` | Downloads the damage report as a file. |
| `GET /api/admin/reports/membership-tiers` | None; admin only | Returns the number and percentage of members and lenders in each tier. |
| `POST /api/membership/subscribe` | `tier` (`Plus` or `Premium`), `method` (`wallet` or `card`), and an `Idempotency-Key` header. Member or lender session and trusted origin required. | Charges the selected tier's annual fee. Wallet returns `200` with the activated membership or `409` with `INSUFFICIENT_WALLET_BALANCE`. Card returns `202` with `paymentId`, `status`, and a `clientSecret` when Stripe can accept confirmation. The signed Stripe webhook activates the membership after payment. |
| `POST /api/membership/cancel` | None; member or lender; CSRF origin required | Cancels the paid subscription and returns the user to `Basic`, with `membership.startDate` set to now and `membership.renewalDate` set to `null`. Returns `200` with `{ message, membership }`. `409` if the user is already on Basic (nothing to cancel); `403` for admins. |
| `GET /api/membership-tiers` | None; member or lender | Lists every membership tier, cheapest first, as `{ tiers: [{ tier, annual_fee, deposit_discount, waitlistPriority, maxConcurrentReservations }] }`. `deposit_discount` is a percentage. |
| `GET /api/membership` | None; member or lender | Returns the caller's own `{ membership: { tier, startDate, renewalDate } }`. `renewalDate` defaults to one year after `startDate`; accounts made before the field existed get the same value calculated on the fly. |
| `GET /api/lender/dashboard` | None; lender only | Returns listed items, times lent, distinct items lent, total deposits collected and the damage incident rate. |

The password recovery URL is spelled `forget-password`, matching the current
router. Reset codes expire after 10 minutes and allow at most five verification
attempts per issued code. Successful verification exchanges the code once for
a reset token valid for five minutes. Reset tokens can be used only once.
Password-reset and notification emails share `NOTIFY_SMTP_USER` /
`NOTIFY_SMTP_PASS`.

Lender verification is stored in the user's `verification` field. Its status
goes from `none` (uploading) to `pending` (submitted) to `accepted` or
`rejected`; a rejected member can upload again and resubmit. Documents and
item usage manuals are stored privately in Cloudinary and are only opened
through signed links created by the server.

Membership is stored in the user's `membership` field (`tier`, `startDate`,
`renewalDate`). Everyone starts on `Basic`, which is free and never renews
(`renewalDate` is `null`). `Plus` and `Premium` last one year from the day the
user subscribes.

Plus costs 150 EGP per year and lowers deposits by 10%. Premium costs 300 EGP
per year and lowers deposits by 20%. For a database seeded with the older
tier values, run `node server/scripts/migrateMembershipTiers.js` from the
repository root against that database. The migration updates legacy tier values
and can be rerun without changing existing subscriptions or payment records.

`GET /api/membership-tiers` includes `waitlistPriority` (1 is highest) and
`maxConcurrentReservations`. When cancellation frees a requested date range,
the waitlist promotes one eligible entry by active tier and then join time.
The member receives an availability notification and can submit a reservation.

Use a new `Idempotency-Key` for each subscription attempt and reuse it when
retrying the same request. A card client confirms the payment with Stripe using
the returned `clientSecret`. After confirmation, resubmit the same request with
the same key to check payment status or use `GET /api/membership` to read the
active tier. If the membership changes while a card payment is pending, a later
successful payment is refunded.

**Cancelling takes effect immediately (decision for S87).** When a member
cancels, they go back to `Basic` right away and lose the tier's deposit
discount from that moment; the fee already paid is not refunded. We chose this
over "cancel at the end of the period" because the ticket says cancelling
returns the user to Basic, it needs no extra stored state or scheduled job to
downgrade later, and the deposit discount at reservation time (S88) then only
has to read `membership.tier` with no "cancelled but still active" case.

**Deposit discount (S88).** When a reservation is made, the borrower's deposit is
reduced by the best `deposit_discount` (percent, stored in the `MembershipTier`
collection) among their own tier and the tiers of their accepted household
members. Household members never need their own subscription, and the
subscriber's discount reaches them through an accepted household link in either
direction. The reduced amount is stored in `payment.depositAmount` (so refunds
match what was held) and the percentage in `payment.discountPercent`. A paid tier
only counts until its `renewalDate`; after that the user is treated as Basic.

**Open reservations by tier (S88).** Pending, upcoming and active reservations
count. Basic can have 2 at a time, Plus 3 and Premium 5 (only the Premium number
comes from the ticket; the others are in `MAX_CONCURRENT_RESERVATIONS` in
`server/services/membershipService.js`).

**Renewal reminder (S108).** A daily job (09:00 Europe/Berlin, see
`RENEWAL_REMINDER_CRON`) finds Plus and Premium members whose `renewalDate` is 7
days away and saves a `renewal-reminder` notification, with an email unless they
turned off the reservations switch. It never sends the same reminder twice.

A daily return-reminder job (Europe/Berlin) can create
`upcoming-return-date` notifications for active loans due the next calendar
day. Control it with `RETURN_REMINDER_CRON` and `ENABLE_JOBS`. Reservation
confirm / cancel / reject / wishlist helpers live in
`server/services/notificationService.js` for other tickets to call after their
commits succeed.

### Cookie lifecycle

| Cookie | Contents | Lifetime | Path |
| --- | --- | --- | --- |
| `accessToken` | Signed JWT containing user ID and role | 15 minutes | `/` |
| `refreshToken` | Cryptographically random credential; only its SHA-256 hash is stored in MongoDB | Seven days from issuance | `/api/auth` |

Both cookies are HttpOnly and SameSite=Strict, with Secure enabled in production.
The browser stores and sends them automatically on matching requests; frontend
JavaScript should not read or store these auth tokens. No Authorization bearer
header is supported by `requireAuth`. Refreshing renews the seven-day window;
there is currently no absolute session lifetime across repeated refreshes.

For a frontend on a different origin, use `credentials: 'include'` on fetch
requests. The backend currently has no CORS configuration: separate-origin
browser access needs an explicit CORS policy allowing the trusted frontend and
credentials, or a development proxy that serves API requests through the
frontend origin. CORS, CSRF origin checks, and SameSite cookie rules are separate
requirements; enabling one does not enable the others. Browser JavaScript
should not attempt to set the Origin header itself.

On a protected request, an expired JWT returns 401 with `code: 'TOKEN_EXPIRED'`.
However, the browser may already have removed the expired cookie, which instead
returns 401 with `Authentication required`. Handle either case by coordinating
one refresh request, then retrying the original request once after success.
Do not refresh recursively when the refresh endpoint itself returns 401.

### Protecting new routes

Import `requireAuth` and `requireRole` from `server/middleware/auth.js`.
Use `router.use(requireAuth)` before routes when the entire router is private,
or attach `requireAuth` to individual routes in a mixed public/private router.
Run it before `requireRole('admin')` or another allowed-role list. Every
protected request must pass authentication, including GET requests.

After verification, `req.user` contains `{ id, role }`. Use that ID to scope
database queries to the caller's records; never take the caller's identity from
a request body or URL. Role checks do not replace record ownership checks.
Register new API routers in `server/app.js` after the shared middleware and
before the 404 and error handlers so they inherit CSRF protection.

`requireAuth` checks the JWT signature, the HS256 algorithm, expiry, and the
presence of a user ID. It does not query the current user or session on every
request. A copied access token can remain usable until expiry after logout or
password reset, and role changes can take up to 15 minutes to take effect.
Suspended-account enforcement is not implemented yet. Immediate revocation
would require an additional server-side user/session check.

### CSRF and errors

CSRF (Cross-Site Request Forgery) is an attempt by another website to make a
logged-in browser perform an unwanted action using automatically attached
cookies. The API-wide origin check blocks untrusted sources before controllers
run. It complements authentication and SameSite cookies; it does not protect
against malicious JavaScript already running inside the trusted frontend.

| Status | Meaning |
| --- | --- |
| 400 | Invalid input or malformed JSON. |
| 401 | Missing, invalid, or expired authentication/reset credential. |
| 403 | Untrusted request origin, or insufficient role on a protected route. |
| 404 | Endpoint or requested resource not found. |
| 409 | Registration conflicts with an existing username or email. |
| 429 | Per-IP auth rate limit exceeded; respect Retry-After. |
| 500 | Server failure; detailed errors are logged instead of returned to clients. |

In Postman, send `Origin: http://localhost:3000` with unsafe requests and enable
the cookie jar so login cookies carry over to later calls. A 403 origin error
is distinct from a 401 authentication failure: valid cookies do not bypass
CSRF checks.

## Project guidelines

### AI usage

AI may be used for research, explanations, and understanding concepts. Copying and pasting AI-generated code into the project is not allowed. Team members must write and understand their own code.

AI can miss the project's boundaries and constraints, producing code that works but adds behavior or complexity we do not need. To keep the project simple and support learning, use AI as a tool for understanding rather than a source of code to copy. Also easier to review.

### Tickets and pull requests

Every pull request must correspond to a Jira ticket and reference it in the PR description. Implement the features required by that ticket, write the necessary tests, and test the changes locally before moving the ticket to review.

All pull requests must be peer reviewed before merging. Jira will include a **PR Pending** column where team members can pick up tickets to review. Move a ticket there once the PR is ready and include a link to the PR.

The reviewer must:

- Pull the changes locally and test the affected behavior.
- Check that the implementation is clear, understandable, and limited to what the ticket requires.
- Run the relevant tests and confirm that all available checks pass.
- Request changes when needed and approve only after review concerns are resolved.

### Testing and code quality

Run these commands from `server`:

| Command | Purpose |
| --- | --- |
| `npm start` | Starts the backend without automatic restarts. |
| `npm run dev` | Starts the backend with Nodemon and restarts it on code changes. |
| `npm test` | Runs Vitest tests once. |
| `npm run test:watch` | Keeps Vitest running and reruns affected tests as files change. |
| `npm run test:coverage` | Runs tests once and collects coverage using `@vitest/coverage-v8`. |
| `npm run lint` | Checks JavaScript using ESLint without changing files. |
| `npm run lint:fix` | Applies automatically fixable ESLint corrections. Review the resulting changes. |

Write tests in `server/tests/` using names such as `app.test.js`. Coverage already runs the tests, so a separate test run is not needed when running coverage. Vitest exits with a failure when no test files are found.

From `client`, run `npm test` for browser tests. Install the supported engines with `npx playwright install chromium firefox webkit` and set `PLAYWRIGHT_BROWSER` to choose an engine. Set `PLAYWRIGHT_MOBILE=1` to use a narrow viewport. Set `PLAYWRIGHT_AXE_PATH` to a local axe-core script to run the automated accessibility check.

Coverage reports are generated in `server/coverage/`. Open `server/coverage/index.html` to inspect the HTML report locally. Generated reports and `node_modules/` are ignored by Git. No minimum coverage threshold is configured yet; coverage measures execution and does not guarantee that assertions verify the right behavior.

The rules in `server/eslint.config.js` include recommended JavaScript checks, Node.js globals, strict equality, and a preference for `const` where reassignment is unnecessary. Maintainability warnings flag cyclomatic complexity above 10, nesting deeper than 4 levels, and functions with more than 4 parameters. Lint errors fail the check; these warnings currently do not. Complexity issues require manual review and refactoring.

### Continuous integration

The **ACL Code Check** workflow is defined in [`.github/workflows/acl-server-code-check.yml`](.github/workflows/acl-server-code-check.yml). It runs on pushes to any branch and on pull requests targeting `main`. Updating a branch with an open PR to `main` can trigger both events.

The workflow runs on Ubuntu with Node.js 24 and performs these steps:

1. Checks out the repository.
2. Sets up Node.js.
3. Installs backend dependencies with `npm ci` in `server`.
4. Runs ESLint.
5. Runs tests with coverage.
6. Uploads `server/coverage/` as the `coverage-report` artifact.

View results and download the report from the repository's **Actions** tab. Steps run in order; a failure skips subsequent steps, including the report upload. Authors should run lint and coverage locally before moving a Jira ticket to **PR Pending**. Reviewers must still pull and test changes locally.

### Merge requirements

Every PR must pass CI and receive at least one peer approval before merging into `main`. Repository administrators should configure an active branch ruleset targeting `main` that requires pull requests, the `acl-code-check` status check, and at least one approval. Enable dismissal of stale approvals when new commits are pushed so updated code is reviewed again.

These requirements are enforced by GitHub repository settings, not by this README or the workflow alone. Confirm that the ruleset is active and supported by the repository's visibility and account plan. Automated checks support peer review; they do not replace it.
