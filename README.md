# Prep404 Pay (`prep404-pay`)

Standalone static Next.js checkout portal designed for a dedicated subdomain (e.g., `https://pay.prep404.com`).
Keeps bKash and Nagad manual payment submission outside the Flutter mobile app and hands control back via `com.rxxxeron.prep404://billing-return`.

## Local Development
```bash
cp .env.example .env.local
npm install
npm run dev
```

## Free Subdomain Deployment (Cloudflare Pages / GitHub Pages / Vercel)
1. Point subdomain DNS (`pay.prep404.com`) to Cloudflare Pages or GitHub Pages.
2. Set environment variables:
   - `NEXT_PUBLIC_API_URL=https://api.prep404.com`
   - `NEXT_PUBLIC_WEB_URL=https://prep404.com`
   - `NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>`
3. Build command: `npm run build` → outputs static files in `out/`.
4. Add `https://pay.prep404.com/` to Supabase Auth Redirect URLs (for Google Sign-In on web) and `CORS_ALLOWED_ORIGINS` on the backend.
