# CNTXT Sessions API (`contxt-api`)

Base URL: `https://contxt-api.<your-account>.workers.dev` (set on GitHub Pages as `apiBaseUrl` in `cntxt/app/api-config.json`).

Browser calls from GitHub Pages use `Authorization: Bearer <sessionToken>` (stored in `localStorage` for the session lifetime). CORS allows `https://marvelus-tech.github.io` and the `authorization` header. After Google OAuth or magic-link verify, the API redirects to Pages with a one-time `cntxt_exchange` query param; the app exchanges it via `POST /auth/session/exchange` and strips the param from the URL.

## Health

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/health` | No | `{ ok, service, configured }` |

## Auth

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/auth/google/start?return=/cntxt/app/` | No | Redirect to Google OAuth |
| GET | `/auth/google/callback` | No | OAuth callback; redirects to Pages with `cntxt_exchange` |
| POST | `/auth/magic/request` | No | Body `{ "email": "you@example.com", "return": "/cntxt/…" }`. Rate limited. Always returns generic success copy. |
| GET | `/auth/magic/verify?token=…&return=/cntxt/app/` | No | Consumes token; redirects to Pages with `cntxt_exchange` |
| POST | `/auth/session/exchange` | No | Body `{ "code": "…" }` from `cntxt_exchange`. Returns `{ sessionToken }` (one-time). |
| POST | `/auth/logout` | Bearer or cookie | Clears server session |

## Account

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/me` | Bearer | `{ authenticated, user? }` |
| GET | `/api/account/export` | Bearer | Full JSON export of user + session snapshots |
| DELETE | `/api/account` | Bearer | Deletes user, metadata, R2 snapshots |

## Sessions

Default **visibility** is `private`. Publish flow sets `pending` until a maintainer bakes to the public hub.

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/sessions` | Bearer | List current user's sessions |
| POST | `/api/sessions` | Bearer | Body `{ title?, slug?, snapshot }` (Record export shape). Max size `SNAPSHOT_MAX_BYTES` (default 2 MiB). |
| GET | `/api/sessions/:id` | Bearer | `{ session, snapshot }` from R2 |
| PATCH | `/api/sessions/:id` | Bearer | Body `{ title }` |
| DELETE | `/api/sessions/:id` | Bearer | Soft delete |
| POST | `/api/sessions/:id/publish-request` | Bearer | Sets `visibility: pending` |
| POST | `/api/sessions/:id/append` | Bearer | **Stub (501)**. See incremental ingest design. |

## Snapshot JSON shape

Same as Record **Download JSON**:

```json
{
  "exportedAt": "ISO-8601",
  "title": "optional",
  "pages": [],
  "timeline": [],
  "meta": {}
}
```

## Session bearer

- `sessionToken` is an HMAC-signed payload `{ sid, uid, exp }` (same format as legacy `cntxt_session` cookie).
- Sent as `Authorization: Bearer <sessionToken>`.
- One-time `cntxt_exchange` codes in the query string are exchanged within ~2 minutes and never reused.

## Errors

JSON body `{ "error": "…" }` with 4xx/5xx. `401` when bearer missing or expired.

## Incremental append (future)

`POST /api/sessions/:id/append` will accept timeline segments per Project store `incremental-ingest-design.md`. Not enabled in v1.