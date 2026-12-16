# Supabase security model

This document describes the trust boundary for Debloat accounts and scan
history, what the code enforces, and what still depends on correct Supabase
configuration.

## 1. Keys and trust boundary

| Secret | Where it lives | May it reach the browser? |
| --- | --- | --- |
| Project URL | `supabase-config.js` | Yes — public. |
| Publishable key (anon public) | `supabase-config.js` | Yes — public by design. |
| `service_role` / secret key | Supabase dashboard only | **Never.** |
| Database password | Password manager / dashboard | **Never.** |
| JWT signing secret | Supabase dashboard only | **Never.** |
| Cloudflare AI provider secrets | Cloudflare worker | Unchanged; never in this repo. |

The browser talks to Supabase with the publishable key only. The database, not
the frontend, decides who owns a row. There is no client-side RLS bypass and no
administrative operation in frontend code.

`delete_own_account()` is the single privileged operation. It is a
`SECURITY DEFINER` SQL function with `set search_path = ''`, revoked from
`public` and `anon`, and granted only to `authenticated`. It deletes
`auth.users` for `auth.uid()`; the foreign keys cascade to the profile and scans.
A browser cannot use it to delete another user because it never accepts a
user id.

## 2. Authentication

- Supabase Auth is the only source of truth for a session.
- No code treats `localStorage.email` or a stored profile as a login.
- The account page uses `signUp`, `signInWithPassword`, `signOut`,
  `resetPasswordForEmail`, `updateUser`, and `onAuthStateChange`.
- Sessions persist through the Supabase client (`persistSession`,
  `autoRefreshToken`) and the single storage key `debloat-auth`.
- When Supabase is configured, the scan page checks for a real session before
  preparation and again before starting the camera. An unauthenticated visitor
  is redirected to `account.html?next=scan.html`.
- Survey answers are written to `localStorage` **before** the auth redirect, so
  account creation does not force the questionnaire to be repeated.
- If Supabase is not configured, local scanning remains available and is
  labelled **Cloud sync not configured**. This avoids bricking the deployed site
  before the project is connected.

## 3. Database privileges

Both exposed tables have Row Level Security enabled.

```sql
revoke all on public.user_profiles from anon;
revoke all on public.scan_sessions from anon;
grant select, insert, update on public.user_profiles to authenticated;
grant select, insert, update, delete on public.scan_sessions to authenticated;
```

`anon` cannot read or write either table at all, even if a policy were
misconfigured later. There is no public read policy for private scan data.

### Policies

| Table | Operation | Rule |
| --- | --- | --- |
| `user_profiles` | select | `(select auth.uid()) = id` |
| `user_profiles` | insert | `with check ((select auth.uid()) = id)` |
| `user_profiles` | update | `using` and `with check` own id |
| `user_profiles` | delete | `using` own id |
| `scan_sessions` | select | `user_id = (select auth.uid())` |
| `scan_sessions` | insert | `with check (user_id = (select auth.uid()))` |
| `scan_sessions` | update | `using` own row **and** `with check` own row |
| `scan_sessions` | delete | `using (user_id = (select auth.uid()))` |

The update policy deliberately has both `USING` and `WITH CHECK`. `USING`
selects the rows the user may update; `WITH CHECK` rejects an update that moves
`user_id` to another user. A frontend-supplied `user_id` is never trusted without
that check.

### Idempotency and ownership

- `unique (user_id, client_scan_id)` prevents duplicate rows for the same scan.
- Each scan keeps its own UUID primary key and its own `client_scan_id`; new
  scans never overwrite prior rows.
- `measurement_version` is stored on every row and `result_snapshot` preserves
  the original result even when formulas change.
- Invalid or incomplete scans are stored with `scan_status = 'incomplete'`, not
  silently presented as valid.

## 4. Data minimisation and consent

Stored: derived measurements/ratios, asymmetry deviations, capture quality,
frame statistics (accepted/rejected/duplicate/unstable and reasons), pose and
within-session repeatability, classification confidence, survey snapshot,
camera resolution/aspect, diagnostics, versions, validation status, and the
sanitized result snapshot.

Removed before any upload by `sanitizeForCloud()`:

- `landmarks` / raw coordinate arrays
- `transformationMatrix` / `matrix`
- `image` / `images`
- `video` / `recordings`
- internal `cloudSave` / `cloudDiagnostic` state

Not collected: face-recognition identity templates, biometric identifiers,
audio, or continuous tracking.

Cloud saving requires a server-confirmed row in
`public.cloud_storage_consents` for the authenticated user with
`status = 'granted'` and the current `consent_version`. The legacy
`localStorage["debloatCloudConsent"]` flag is ignored; the local
`debloatCloudConsentStateV2` cache only mirrors a server-confirmed decision and
is never sufficient to authorise an upload. Every upload reloads consent from
Supabase first.

The consent schema and RLS policies are prepared in
`supabase/migrations/202612150002_cloud_consent.sql` and the isolation test is
`supabase/tests/consent_rls.sql`. That migration is **not applied** until
separately approved. Until it is applied, the app reports that cloud-storage
preferences are unavailable, does not record consent, and does not upload new
scans.

A signed-in account without a recorded decision (or without the current
disclosure version) is shown the cloud-storage consent dialog once after
session restoration. Declining records `declined` server-side and leaves cloud
storage off; it can be enabled later in Account Settings. Revoking records
`revoked` and stops future uploads while keeping pending local scans and
existing cloud records. Consent covers cloud storage only and is separate from
AI processing. Diagnostic data is never sent to the AI provider merely because
it is saved to Supabase.

## 5. Failure handling

- A row is reported as **Cloud saved** only after the insert returns the
  acknowledged row (or an RLS-scoped duplicate lookup confirms the existing row
  for the same user and `client_scan_id`). The matching pending queue entry is
  cleared only after that confirmation.
- A network failure leaves the scan in a pending queue with a stable
  `clientScanId`, the owning `userId`, and retry metadata (`attempts`,
  `lastError`, `lastAttemptAt`); retries use the same id and never insert a
  duplicate.
- `syncPending` runs only when the server record confirms current consent for
  the signed-in user, and uploads only entries whose `userId` matches that
  session. A queue left by a previous account cannot leak into a new account on
  the same device.
- The results page shows **Cloud saved**, **Saving to cloud**,
  **Saved locally — cloud storage not enabled**, or
  **Cloud save failed — retry available**; consent itself is managed in Account
  Settings.
- Failed history reads are shown as errors, not as an empty history.

## 6. Deletion

- **Delete scan** removes one row through RLS; another user's row is never
  visible to the delete policy.
- **Delete account** explains the consequences, requires typing `DELETE`, calls
  `delete_own_account()`, then signs out.
- Foreign keys use `on delete cascade`, so the profile and scans are removed with
  the auth user. No hidden or archived copies are created.
- Local device copies are not deleted automatically; the UI says so. This is
  intentional because the user may still want the on-device record.
- Pending queue entries owned by the deleted account are removed from local
  storage after successful deletion.

## 7. Verification checklist (required)

Browser tests are not proof of RLS. Before launch, on the real project:

1. Run `supabase/tests/rls_isolation.sql` in the SQL editor. It must finish
   without error inside its `begin; … rollback;`.
2. Create two real users, A and B, through the app.
3. As A, insert a scan and note its `id`.
4. As B in the browser console (with B's session), attempt:
   ```js
   const s = window.DebloatSupabase.getClient();
   await s.from("scan_sessions").select("*").eq("id", "A_SCAN_ID");
   await s.from("scan_sessions").update({ scan_status: "valid" }).eq("id", "A_SCAN_ID");
   await s.from("scan_sessions").delete().eq("id", "A_SCAN_ID");
   await s.from("scan_sessions").insert({ user_id: "A_USER_ID", /* … */ });
   ```
   Every read, update, and delete must return zero rows; every forged insert must
   fail the RLS check.
5. Sign out and repeat the reads; `anon` must receive a permission error.
6. Confirm in **Authentication → Policies** that RLS is enabled and the policies
   above are present.
7. Confirm `delete_own_account` is **not** executable by `anon`:
   ```sql
   select has_function_privilege('anon', 'public.delete_own_account()', 'execute');
   -- must be false
   ```

## 8. Known limitations and residual risk

- Supabase project owners, database administrators, and anyone with the
  service_role key can read all rows. RLS protects users from each other, not
  from the operator. Protect the dashboard account with MFA.
- A compromised browser, malicious extension, or XSS in site code could read the
  signed-in user's own session and data. The publishable key does not widen that
  risk to other users.
- Device-level security (malware, shared computers) is outside this model.
- Supabase logs and backups follow your project plan; deletion removes live
  rows, not historical provider backups. Document your retention policy.
- This system is a wellness measurement tool. It is not a medical device and
  does not provide diagnosis or treatment.
- Email deliverability, rate limits, and provider-side confirmation behaviour
  depend on the Supabase project settings.

## 9. If a secret is exposed

1. Rotate the Supabase JWT secret / service_role key in the dashboard.
2. Rotate the database password.
3. Review Auth logs and recent table activity.
4. If the publishable key was abused, review rate limits and RLS; the key itself
   is public and is not the security boundary.
5. Never "fix" an exposure by disabling RLS or adding a public policy.
