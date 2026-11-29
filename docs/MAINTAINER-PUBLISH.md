# Maintainer: public hub publish (private-default)

End users request listing with **Request public listing** in the app. That sets D1 `visibility` to `pending`.

This document is for operators only. Do not link it from public Pages.

## Review queue

1. Query D1 `sessions` where `visibility = 'pending'` and `deleted_at IS NULL`.
2. Inspect snapshot via Worker's R2 key or user export.
3. Reject by setting `visibility` back to `private` in D1 (no automated email in v1).

## Promote to github.io

1. Download snapshot JSON (`pages`, `timeline`, `meta`).
2. Use `npm run bake:session` (see `docs/session-publish.md`) with an approved slug.
3. Copy artifacts into `marvelus-tech.github.io/cntxt/sessions/<slug>/`.
4. Append entry to `cntxt/sessions/sessions.json`.
5. Set D1 `visibility = 'published'` for the hosted session row.

Until automation ships, all hub listings are human-reviewed.