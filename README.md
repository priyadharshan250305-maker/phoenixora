# PHOENIXORA — SaaS Photography Studio & Cloud Management Platform

**"Create. Store. Share. Grow."**

PHOENIXORA is a full-stack SaaS platform built for photography studios and professional photographers to manage clients, store RAW & edited photography in Cloudflare R2, deliver private client proofing galleries, automate bookings & invoicing, and scale with Razorpay-backed subscriptions.

---

## Architecture

- **`frontend/`** — React 18, TypeScript, Vite, Tailwind CSS, Framer Motion, Lucide Icons
  - Custom Phoenix SVG branding (`#080B14`, `#111827`, `#F59E0B`, `#3B82F6`)
  - 9 Public Pages (`/`, `/features`, `/pricing`, `/about`, `/contact`, `/login`, `/register`, `/privacy`, `/terms`) + Password Reset & Email Verification
  - Studio Workspace (`/studio/*`): Overview Dashboard with SVG charts, Cloud Photo Manager (drag-drop, resumable multipart uploads, folders, bulk ZIP export, RAW support), Client Galleries, Studio CRM (clients, bookings, monthly calendar, invoices, reminders), Storage Management, Subscription & Billing
  - Client Gallery Portal (`/g/:shareToken`): password unlock, expiry enforcement, watermark overlay, favorites, comments, selection submission, ZIP download
  - Super Admin Panel (`/admin`): server-guarded platform KPIs, MRR/revenue analytics, user suspension & role control, subscription/plan/payment monitoring, audit logs, system config
- **`backend/`** — Node.js, Express, TypeScript, Mongoose (MongoDB Atlas + non-prod `mongodb-memory-server` auto-fallback), AWS SDK v3 (Cloudflare R2 presigned & multipart uploads + local fallback), Razorpay Subscriptions (HMAC-SHA256 backend verification + raw-body webhook sync), `archiver` ZIP streaming, `sharp` thumbnailing
- **`supabase/`** — additive PostgreSQL/Auth schema migration with tenant-scoped RLS; staged separately from the live MongoDB API until data migration is validated

---

## Quick Start (Local Development)

> **Windows PowerShell Note**: If `.ps1` execution is restricted, use `npm.cmd` and `npx.cmd`.

### 1. Backend
```bash
cd backend
cp .env.example .env
npm.cmd install
npm.cmd run dev
```
By default in non-production, if `MONGODB_URI`, `R2_*`, or `RAZORPAY_*` are left blank in `.env`, the backend automatically runs with `mongodb-memory-server`, local disk storage (`.local-storage`), and Razorpay test simulation mode, and seeds demo accounts:
- **Studio Owner**: `studio@phoenixora.io` / `Studio@123456`
- **Super Admin**: `admin@phoenixora.io` / `Admin@123456`
- **Studio Team**: `team@phoenixora.io` / `Team@123456`
- **Client**: `client@phoenixora.io` / `Client@123456`
- **Public Galleries**: `/g/demo-wedding-2026` (open), `/g/demo-lookbook-locked` (PIN: `phoenix2026`)

### 2. Frontend
```bash
cd frontend
cp .env.example .env
npm.cmd install
npm.cmd run dev
```
Open `http://localhost:5173`. Vite proxies `/api` requests to `http://localhost:5000`.

---

## Supabase Account Profiles

Regular signup, login, password recovery, email verification, and password storage use Supabase Auth. The frontend reads and updates only the user's name, email, phone number, and timestamps in the existing `public.profiles` table. The follow-up migration [`supabase/migrations/202612080002_user_profile_auth.sql`](./supabase/migrations/202612080002_user_profile_auth.sql) records the signup phone number and restricts authenticated column access to those profile fields. It creates no tables and does not drop existing columns or data.

The frontend requires `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Configure Supabase Auth email confirmation and allow the deployed site's `/verify-email` and `/reset-password` URLs. Never put a service-role/secret key in frontend code or any `VITE_*` variable.

The profile-only migration [`supabase/migrations/202612080001_profiles_only_auth.sql`](./supabase/migrations/202612080001_profiles_only_auth.sql) was applied to the `phoenixora` Supabase project through the SQL Editor. Live checks confirmed self-only RLS policies and restricted column grants. The follow-up migration [`supabase/migrations/202612080002_user_profile_auth.sql`](./supabase/migrations/202612080002_user_profile_auth.sql) is prepared but has not been applied; it must be reviewed and approved before running in production. Do not run a blanket `supabase db push` because the unrelated gallery gateway migration [`supabase/migrations/202612070002_public_gallery_favorites_gateway.sql`](./supabase/migrations/202612070002_public_gallery_favorites_gateway.sql) remains pending.

Existing MongoDB accounts and data are not imported or deleted. New Supabase users are not authenticated by the legacy MongoDB Studio APIs, and the Studio workspace is not available to them until a separate compatibility plan is approved. Super Admin remains on its existing backend login.

## Legacy Studio Supabase Gateway

This separate, previously implemented integration remains unchanged. Its backend client uses `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`; the privileged key stays in backend secrets only. The staged gateway still requires trusted MongoDB studio-to-Supabase mappings. Its favorite-write RPC migration remains pending, and existing MongoDB gallery/photo records are not bulk-copied.

MongoDB ObjectIds and sessions are not Supabase Auth UUIDs. The legacy gateway does not migrate MongoDB accounts or passwords. It also does not create a studio for new profile-only Auth signups.

---

## Production Deployment

- **Frontend (`Vercel`)**: Configured via `frontend/vercel.json` (SPA fallback rewrites). Set `VITE_API_URL=https://<your-render-backend>.onrender.com/api`.
- **Backend (`Render`)**: Configured via `backend/render.yaml` (`npm run build` -> `npm start`, health check `/api/health`). Configure `MONGODB_URI`, JWT secrets, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (or `SUPABASE_ANON_KEY`) for server-side Auth verification, `SUPABASE_SERVICE_ROLE_KEY` only for privileged server-side database operations, `R2_*`, `RAZORPAY_*`, and `FRONTEND_URL` in the backend environment.
- Set `JWT_GALLERY_SECRET` to a unique, high-entropy production secret. Ensure all backend instances use the same MongoDB database so the shared rate-limit store works consistently.
