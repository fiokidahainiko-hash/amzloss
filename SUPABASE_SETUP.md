# Supabase setup — Debloat accounts and permanent scan history

This guide connects `https://amzloss.com/` to your own Supabase project. The
code, database migration, and tests are already in the repository. Two values
are intentionally blank until you create the project.

## What is already built

| File | Purpose |
| --- | --- |
| `supabase-config.js` | Public project URL, publishable key, redirect paths. **Edit this file.** |
| `supabase-client.js` | The single shared client (`window.DebloatSupabase`). |
| `scan-store.mjs` / `scan-store.js` | Save, retry, sync, history, export, import, delete logic. |
| `account.html` / `account.js` | Real auth, dashboard, history, compare, export, import, deletion. |
| `cloud-consent.js` | Server-backed cloud-storage consent state and consent dialog. |
| `supabase/migrations/202612130001_init.sql` | Tables, indexes, triggers, RLS policies, deletion function. |
| `supabase/migrations/202612150002_cloud_consent.sql` | Per-account consent table and RLS policies. **Prepared, not applied** — requires separate approval. |
| `supabase/tests/rls_isolation.sql` | Database-level A/B isolation test. |
| `supabase/tests/consent_rls.sql` | Database-level consent isolation test (run after the consent migration). |

Only the publishable key is used in the browser. The service_role key and the
database password must never be added to this repository or to any page. See
`SUPABASE_SECURITY.md`.

## 1. Create the project

1. Sign in at <https://supabase.com/dashboard>.
2. **New project**. Choose a region close to your users and a strong database
   password (store it in a password manager; it is not needed by this site).
3. Wait for the project to finish provisioning.

## 2. Copy the two public values

Open **Project Settings → API** (newer dashboards: **Project Settings → API
Keys**).

- **Project URL** — looks like `https://abcdefghijklmnop.supabase.co`.
- **Publishable key** — the browser-safe key. Older projects label the same
  public key **anon public**. A newer project shows `sb_publishable_...`.

Do **not** copy:

- `service_role` / secret key.
- The database password.
- Any JWT secret.

Paste the two values into `supabase-config.js`:

```js
window.DEBLOAT_SUPABASE = {
  url: "https://abcdefghijklmnop.supabase.co",
  publishableKey: "sb_publishable_...",
  redirects: {
    verified: "account.html?verified=1",
    recovery: "account.html?mode=reset"
  }
};
```

Until both values are real, the site stays usable for local scanning but shows
**Cloud sync not configured**, and `account.html` shows the setup notice. No
credential is invented and no upload is attempted.

## 3. Configure authentication URLs

In **Authentication → URL Configuration**:

- **Site URL**: `https://amzloss.com`
- **Redirect URLs** — add each of these (wildcards are accepted by Supabase):

```
https://amzloss.com/account.html
https://amzloss.com/account.html**
http://localhost:5500/account.html**
http://127.0.0.1:5500/account.html**
```

Use the actual port you serve locally (5500, 8000, etc.). `account.html**`
covers `?verified=1`, `?mode=reset`, and `?next=scan.html`.

In **Authentication → Providers → Email**:

- Email provider: enabled.
- **Confirm email**: enabled (recommended). With confirmation on, signup shows
  "check your email", and the link returns the user to `account.html`.
- Keep the default confirmation and recovery templates; their
  `{{ .ConfirmationURL }}` / `{{ .RecoveryURL }}` links use the redirect URLs
  above.

If you disable email confirmation, signup returns an active session
immediately and the user continues without the email step. The code supports
both behaviours.

Google sign-in is intentionally **not** enabled. The previous homepage modal
only faked it; it has been removed rather than presented as a working provider.

## 4. Apply the database migration

### Option A — SQL editor (simplest)

1. Open **SQL Editor** in the Supabase dashboard.
2. Paste the entire contents of
   `supabase/migrations/202612130001_init.sql`.
3. Run it. The script is written to be safe to re-run.

### Option B — Supabase CLI

```sh
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
```

`YOUR_PROJECT_REF` is the subdomain part of the Project URL.

The migration creates:

- `public.user_profiles` — one row per auth user, with `display_name`.
- `public.scan_sessions` — one row per completed scan, including incomplete or
  low-confidence scans.
- `unique (user_id, client_scan_id)` — makes retries and imports idempotent.
- Indexes on `(user_id, created_at desc)` and `created_at desc`.
- A trigger that creates the profile row after signup.
- RLS policies for select, insert, update, and delete.
- `delete_own_account()` for self-service account deletion.

**Cloud-storage consent migration (not applied yet).** Cloud saving now requires
a server-side consent row in `public.cloud_storage_consents`. The migration
`supabase/migrations/202612150002_cloud_consent.sql` (plus its isolation test
`supabase/tests/consent_rls.sql`) is committed but has **not** been applied to
production. Applying it requires separate approval. Until it is applied, the
consent dialog and Account Settings report that cloud-storage preferences are
unavailable and no new scans upload.

## 5. Verify the security policies

This is required, not optional. Browser tests do not prove database isolation.

1. Open **SQL Editor**.
2. Paste and run `supabase/tests/rls_isolation.sql`.
3. Expected result: no error, and a notice `RLS isolation checks passed`.
   The script runs inside `begin; … rollback;` and leaves no accounts or scans.

The test proves:

- A signed-out (`anon`) role has no table access.
- User A sees only A's scans and profile.
- A cannot insert a scan owned by B.
- A cannot change a scan's owner to B.
- A cannot delete B's scan.
- A cannot read B's survey answers.

If your Supabase version rejects the synthetic `auth.users` insert, use the
dashboard **Authentication → Users** page to create two real test users and
replace the UUIDs at the top of the test. Keep the `rollback`.

## 6. Verify the browser flow

1. Serve the site locally (or use the deployed site after uploading the files).
2. Open `account.html`.
3. **Create account**: full name, email, password, and confirm password.
   Cloud-storage consent is asked separately after sign-in, once the
   `cloud_storage_consents` migration has been applied.
4. If confirmation is on, open the verification email, follow the link, then
   sign in.
5. Take the survey. At the end it preserves the answers and asks you to sign in
   or create an account. After authentication it continues to `scan.html`
   without repeating the questionnaire.
6. Complete a scan. The results header shows **Saving to cloud** and changes to
   **Cloud saved** only after Supabase acknowledges the row. Without confirmed
   consent it shows **Saved locally — cloud storage not enabled**.
7. Open **Account** and confirm the scan appears under **Cloud-saved scan
   history** with its measurement version, status, quality, and repeatability.
   Local-only, pending and failed uploads are listed separately.
8. Sign in on a different browser or device and confirm the same history loads.

### Offline / failure test

1. Open DevTools → Network → **Offline**.
2. Complete a scan (or retry a save).
3. The chip shows **Cloud save failed — retry available**.
4. Go back online and press **Retry cloud save**, or reopen the account page,
   which also syncs the queue when server-confirmed consent is granted.
5. Confirm exactly one row exists (the unique constraint and stable scan id make
   retries idempotent).

### Export and import test

- **Export all my scan data** downloads a JSON file with your own rows.
- **Export** on a history row downloads that single scan.
- **Import existing scans from this device** reads the latest `scanResults`
  record from local storage, explains what will be uploaded, asks for
  confirmation, and does not delete the local copy. Records without a scan id or
  measurement version are skipped. (The existing app stores only the latest scan
  in `scanResults`, so that is the record offered for import.)
- **Delete account** asks for confirmation, requires typing `DELETE`, removes
  the profile and scans through `delete_own_account()`, and signs the browser
  out.

## 7. What is stored

Stored per scan: derived measurements and ratios, asymmetry deviations,
capture quality, frame statistics, pose/repeatability summaries, classification
confidence, survey snapshot, camera metadata (resolution/aspect, not an image),
diagnostics, versions, status, and the original sanitized result snapshot.

`routine_snapshot` is reserved for attaching the later generated routine. The
current flow generates the routine on the results page after the scan row is
saved, so it is normally `null`; the measurement columns are never overwritten
by AI output.

Not stored: camera images, video, audio, raw landmark arrays, transformation
matrices, or face-recognition templates. See `SUPABASE_SECURITY.md`.

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Account page shows the setup notice | Placeholders not replaced | Fill both values in `supabase-config.js`. |
| Results shows **Cloud sync not configured** | Same as above | Same as above. |
| Signup email link goes to the wrong page | Redirect URL missing | Add `account.html**` to Authentication → URL Configuration. |
| `new row violates row-level security policy` | Migration not applied, or a stale session | Run the migration; sign out and in again. |
| History is empty after sign-in | Signed in as a different account, or the migration/RLS blocked reads | Check the browser account email against the table's `user_id`. |
| `permission denied for table scan_sessions` | Using the anon key while signed out | Sign in; the app requires a session before scanning when configured. |
| Duplicate save warning / duplicate rows | Should be impossible | Check that the migration's `unique (user_id, client_scan_id)` exists. |

## Rollout safety

- The service worker cache was bumped to `debloat-v8` and now includes the
  account assets.
- Nothing in this work changes the Cloudflare AI worker or its secrets.
- Do not commit `.env` files, the database password, or any secret key.
- The publishable key and project URL are public by design.
