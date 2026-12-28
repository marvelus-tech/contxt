# Deploy contxt-api (user accounts)

Separate Worker from `contxt-mic`. GitHub Pages calls this host with a **bearer session** (`Authorization` header) after a one-time `cntxt_exchange` handoff. Cross-site `SameSite=Lax` cookies are not sent on `fetch` from Pages to the API.

## Create Cloudflare resources

From repo root:

```bash
cd workers/api
npx wrangler d1 create contxt-api
# Copy the id into workers/api/wrangler.d1.jsonc (see below), then:

node ../../scripts/guard-api-deploy.mjs
node ../../scripts/prepare-api-wrangler.mjs
npx wrangler d1 migrations apply contxt-api --remote --config wrangler.merged.jsonc

npx wrangler r2 bucket create contxt-snapshots
```

### D1 binding (do not commit production id)

1. Copy `workers/api/wrangler.d1.jsonc.example` to `workers/api/wrangler.d1.jsonc` (gitignored).
2. Set `database_id` to the value from `npx wrangler d1 list`.
3. Deploy with one merged config (Wrangler 4 accepts a single `--config`):

```bash
cd workers/api
node ../../scripts/guard-api-deploy.mjs
node ../../scripts/prepare-api-wrangler.mjs
npx wrangler deploy --config wrangler.merged.jsonc
```

Optional check before deploy:

```bash
node ../../scripts/verify-api-wrangler-dry-run.mjs
```

Never put the production `database_id` in committed `wrangler.jsonc`; a mistaken deploy from a fresh clone must not rebind production to the template placeholder.

## Secrets and vars (O checklist)

Set on **contxt-api** (never commit values):

| Name | Purpose |
|------|---------|
| `SESSION_SECRET` | HMAC key for session bearer + cookie (32+ random bytes) |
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

Google OAuth redirect URI (authorized, unchanged):

`https://contxt-api.<account>.workers.dev/auth/google/callback`

## Deploy

After migrations **0004_knowledge_bases** and **0005_knowledge_search** are applied on remote D1:

```bash
cd workers/api
node ../../scripts/guard-api-deploy.mjs
node ../../scripts/prepare-api-wrangler.mjs
npx wrangler deploy --config wrangler.merged.jsonc
```

## Migrations

Apply on remote after pulling this change:

```bash
cd workers/api
node ../../scripts/prepare-api-wrangler.mjs
npx wrangler d1 migrations apply contxt-api --remote --config wrangler.merged.jsonc
```

New table: `auth_exchange_codes` (one-time handoff from API to GitHub Pages).

Migration **0004_knowledge_bases** adds `knowledge_bases`, `knowledge_sources`, and `knowledge_chunks`. Website page text and original PDFs reuse the existing `contxt-snapshots` R2 bucket. No new bindings or secrets.

Migration **0005_knowledge_search** adds FTS5 search over every stored chunk, crawl generations so a refresh keeps the previous pages until the new import succeeds, a short crawl lock, and per-account session choices. Apply it before deploying the Worker that reads those columns. `pdfjs-dist` is a package dependency, not a new binding. Client-rendered pages are read from same-site scripts first. If `TAVILY_API_KEY` is already set, the crawler may call Tavily extract for a public URL that still has no readable text. Private PDF text is not sent to Tavily.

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

Default allowed origin: `https://marvelus-tech.github.io`. Add staging via Wrangler var `API_ALLOWED_ORIGINS` (comma-separated). Allowed request header: `authorization`.

## Smoke checklist

1. `GET /health` → `{ ok: true, configured: true }` after secrets are set.
2. From Pages, sign in via Google or magic link; URL briefly has `cntxt_exchange`, then it is stripped.
3. `GET /api/me` with stored bearer → `{ authenticated: true }` (no reliance on cross-site cookies).
4. Record **Save to my account** → session appears in **My sessions**.
5. Sign out clears server session and browser bearer storage.
6. Run `npm run test:browser-auth` locally to regression-test cross-site cookie vs bearer behavior.

## Maintainer publish (hub)

User **Request public listing** sets `visibility=pending` in D1. Promote to github.io manually:

1. `GET /api/sessions/:id` as the user (or export) for snapshot JSON.
2. Run existing `npm run bake:session` pipeline into `marvelus-tech.github.io`.
3. Update hub `sessions.json`. Do not link maintainer steps on public user pages.

See `docs/SESSIONS-API.md` for routes.