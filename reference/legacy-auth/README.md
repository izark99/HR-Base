# Legacy auth (read-only reference)

Copied from the previous app on 2026-12-08. Port these into `functions/` and `migrations/` in Phase 0 (task T0.4);
do not import from this folder at run time.

| File | What to keep |
| --- | --- |
| `auth.ts` | PBKDF2-SHA256 100k iterations (Workers cap), per-user salt, constant-time compare, SHA-256 of session token, HttpOnly Secure SameSite=Strict cookie |
| `api-routes.ts` (was `functions/api/[[path]].ts`) | Routes: login (5 fails = 15 min lock), logout, me, change-password, admin users CRUD, last-admin protection, same-origin JSON check. Replace its single `app_config` mapping route with the versioned config API |
| `0001_init.sql` | `users`, `sessions`. Drop `app_config`; add `config_draft`, `config_versions`, `audit_log` |
| `_headers.txt` | CSP and security headers (rename to `public/_headers`); add the `/engine/*` cache rule |
| `make-admin-sql.mjs` | First admin bootstrap |
| `App.tsx`, `api.ts` | Login and forced password change screens; rebuild them with the new UI components |

Known issues in the old app that must not come back: see `docs/DESIGN.md` "Known past mistakes".
