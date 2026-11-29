# CNTXT Sessions API (`contxt-api`)

Base URL: `https://contxt-api.<your-account>.workers.dev` (set on GitHub Pages as `apiBaseUrl` in `cntxt/app/api-config.json`).

All browser calls use `credentials: 'include'` and CORS from `https://marvelus-tech.github.io`.

## Health

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/health` | No | `{ ok, service, configured }` |

## Auth

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/auth/google/start?return=/cntxt/app/` | No | Redirect to Google OAuth |
| GET | `/auth/google/callback` | No | OAuth callback; sets `cntxt_session` cookie |
| POST | `/auth/magic/request` | No | Body `{ "email": "you@example.com" }`. Rate limited. Always returns generic success copy. |
| GET | `/auth/magic/verify?token=…&return=/cntxt/app/` | No | Consumes token; sets session cookie; redirects to Pages |
| POST | `/auth/logout` | Cookie | Clears server session and cookie |

## Account

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/me` | Cookie | `{ authenticated, user? }` |
| GET | `/api/account/export` | Cookie | Full JSON export of user + session snapshots |
| DELETE | `/api/account` | Cookie | Deletes user, metadata, R2 snapshots |

## Sessions

Default **visibility** is `private`. Publish flow sets `pending` until a maintainer bakes to the public hub.

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/sessions` | Cookie | List current user's sessions |
| POST | `/api/sessions` | Cookie | Body `{ title?, slug?, snapshot }` (Record export shape). Max size `SNAPSHOT_MAX_BYTES` (default 2 MiB). |
| GET | `/api/sessions/:id` | Cookie | `{ session, snapshot }` from R2 |
| PATCH | `/api/sessions/:id` | Cookie | Body `{ title }` |
| DELETE | `/api/sessions/:id` | Cookie | Soft delete |
| POST | `/api/sessions/:id/publish-request` | Cookie | Sets `visibility: pending` |
| POST | `/api/sessions/:id/append` | Cookie | **Stub (501)**. See incremental ingest design. |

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

## Cookies

- Name: `cntxt_session`
- HttpOnly, Secure, SameSite=Lax, Path=/
- Signed payload references `server_sessions` row in D1

## Errors

JSON body `{ "error": "…" }` with 4xx/5xx. `401` when cookie missing or expired.

## Incremental append (future)

`POST /api/sessions/:id/append` will accept timeline segments per Project store `incremental-ingest-design.md`. Not enabled in v1.