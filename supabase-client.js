/*
 * Single Supabase client for the whole site.
 *
 * Load order on every page that needs it:
 *   supabase-config.js  ->  supabase-js (CDN)  ->  supabase-client.js
 *
 * This module creates at most one client and reuses it everywhere. It only
 * uses the publishable (anon) key, so Row Level Security remains the
 * authority. No secret key is ever read here.
 */
(function () {
  "use strict";

  const config = window.DEBLOAT_SUPABASE || {};
  const PLACEHOLDER = /YOUR_|example\.supabase\.co|changeme/i;
  let client = null;

  function isConfigured() {
    const url = String(config.url || "");
    const key = String(config.publishableKey || "");
    return /^https?:\/\/[^\s]+$/i.test(url)
      && !PLACEHOLDER.test(url)
      && key.length > 30
      && !PLACEHOLDER.test(key);
  }

  function getClient() {
    if (!isConfigured()) return null;
    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      console.warn("[Supabase] supabase-js was not loaded before supabase-client.js.");
      return null;
    }
    if (!client) {
      client = window.supabase.createClient(config.url, config.publishableKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          storageKey: "debloat-auth"
        }
      });
    }
    return client;
  }

  function isReady() {
    return isConfigured() && Boolean(window.supabase && typeof window.supabase.createClient === "function");
  }

  async function getSession() {
    const instance = getClient();
    if (!instance) return null;
    try {
      const { data, error } = await instance.auth.getSession();
      if (error) return null;
      return data?.session || null;
    } catch (error) {
      console.warn("[Supabase] Could not read the session.", error);
      return null;
    }
  }

  function onAuthStateChange(callback) {
    const instance = getClient();
    if (!instance || typeof callback !== "function") return () => {};
    const { data } = instance.auth.onAuthStateChange((event, session) => callback(event, session));
    return () => data?.subscription?.unsubscribe?.();
  }

  function redirectUrl(name) {
    const target = config.redirects?.[name] || "";
    try {
      return new URL(target || window.location.pathname, window.location.href).href;
    } catch (error) {
      return window.location.href;
    }
  }

  window.DebloatSupabase = {
    isConfigured,
    isReady,
    getClient,
    getSession,
    onAuthStateChange,
    redirectUrl,
    config
  };
})();
