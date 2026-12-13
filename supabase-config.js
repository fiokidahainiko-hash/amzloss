/*
 * Public Supabase configuration.
 *
 * Replace the two placeholders below with the values from your Supabase project:
 *   Supabase Dashboard -> Project Settings -> API
 *     - Project URL          -> url
 *     - Publishable key       -> publishableKey (safe in the browser)
 *
 * NEVER put the service_role key, database password, or any secret here.
 * This file is served to every visitor by design.
 */
window.DEBLOAT_SUPABASE = {
  url: "https://agmgrpseinzfccrwrttn.supabase.co",
  publishableKey: "sb_publishable_j5W9_m6EC04BbxNJJjAJhA_7WryD7oW",
  redirects: {
    verified: "account.html?verified=1",
    recovery: "account.html?mode=reset"
  }
};