# Deploy contxt-api (user accounts)

Separate Worker from `contxt-mic`. GitHub Pages calls this host with cookies (`credentials: 'include'`).

## Create Cloudflare resources

From repo root:

```bash
cd workers/api
npx wrangler d1 create contxt-api
# Copy database_id into workers/api/wrangler.jsonc

npx wrangler d1 migrations apply contxt-api --remote

npx wrangler r2 bucket create contxt-snapshots
```

## Secrets and vars (O checklist)

Set on **contxt-api** (never commit values):

| Name | Purpose |
|------|---------|
| `SESSION_SECRET` | HMAC key for `cntxt_session` cookie (32+ random bytes) |
| `GOOGLE_CLIENT_ID` | Google Cloud OAuth client (Web) |
| `GOOGLE_CLIENT_SECRET` | Google OAuth secret |
| `RESEND_API_KEY` | Magic link email (Resend) |
| `MAGIC_FROM_EMAIL` | Verified sender, e.g. `CNTXT <signin@yourdomain.com>` |
| `API_PUBLIC_URL` | Optional canonical API URL (defaults to Worker hostname) |
| `TAVILY_API_KEY` | Optional. Live Record research via `POST /api/research` (Tavily + Fact Check, then Wikipedia) |
| `GOOGLE_FACT_CHECK_API_KEY` | Optional. Google Fact Check Tools API for live research |

```bash
cd workers/api
npx wrangler secret put SESSION_SECRET
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put MAGIC_FROM_EMAIL
```

Google OAuth redirect URI (authorized):

`https://contxt-api.<account>.workers.dev/auth/google/callback`

## Deploy

```bash
cd workers/api
npx wrangler deploy
```

## GitHub Pages config

After deploy, set `cntxt/app/api-config.json`:

```json
{
  "apiBaseUrl": "https://contxt-api.<account>.workers.dev"
}
```

Sync app + record assets:

```bash
npm run publish:app
npm run publish:record
# Or set PAGES_APP_DIR / PAGES_RECORD_DIR to your github.io clone paths
```

## CORS

Default allowed origin: `https://marvelus-tech.github.io`. Add staging via Wrangler var `API_ALLOWED_ORIGINS` (comma-separated).

## Smoke checklist

1. `GET /health` → `{ ok: true, configured: true }` after secrets are set.
2. From Pages, `fetch(apiBaseUrl + '/api/me', { credentials: 'include' })` → no CORS errors.
3. Magic link email arrives; verify link sets cookie and redirects to `/cntxt/app/`.
4. Google sign-in completes and lands on `/cntxt/app/`.
5. Record **Save to my account** → session appears in **My sessions**.

## Maintainer publish (hub)

User **Request public listing** sets `visibility=pending` in D1. Promote to github.io manually:

1. `GET /api/sessions/:id` as the user (or export) for snapshot JSON.
2. Run existing `npm run bake:session` pipeline into `marvelus-tech.github.io`.
3. Update hub `sessions.json`. Do not link maintainer steps on public user pages.

See `docs/SESSIONS-API.md` for routes.