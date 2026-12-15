// Build-time half of the Google Analytics wiring: resolve the measurement ID,
// render the <head> snippet for the static documents, and re-check the
// prerendered homepage after the build.
//
// src/analytics.js holds the browser half (normalisation, the snippet builder,
// SPA page_view). This module only adds what Node knows: the environment. The
// ordering is deliberate — an ID from VITE_GA_MEASUREMENT_ID (or a .env file)
// wins over the committed default, and VITE_DISABLE_ANALYTICS=1 blanks the tag
// entirely, which is what the `live` preview build wants.

import { loadEnv } from "vite";
import {
  GA_MEASUREMENT_ID as DEFAULT_MEASUREMENT_ID,
  analyticsSnippet,
  normaliseMeasurementId,
} from "../../src/analytics.js";

const fileEnv = (() => {
  try {
    return loadEnv(process.env.NODE_ENV || "production", process.cwd(), "VITE_");
  } catch {
    return {}; // no vite context (a bare `node scripts/…`); process.env is enough
  }
})();

/** The measurement ID every generated page reports to. Empty means off. */
export const GA_MEASUREMENT_ID = normaliseMeasurementId(
  process.env.VITE_GA_MEASUREMENT_ID ||
    fileEnv.VITE_GA_MEASUREMENT_ID ||
    DEFAULT_MEASUREMENT_ID,
);

const DISABLED = String(process.env.VITE_DISABLE_ANALYTICS ?? fileEnv.VITE_DISABLE_ANALYTICS ?? "") === "1";

/**
 * The `gtag.js` tags for a generated page's `<head>`.
 * @returns {string} markup, or "" when analytics is off
 */
export function analyticsHeadSnippet() {
  if (DISABLED) return "";
  return analyticsSnippet(GA_MEASUREMENT_ID);
}

// Matches the loader on any measurement ID, so a stale page carrying a different
// property is detected rather than silently double-tagged.
const LOADER = /googletagmanager\.com\/gtag\/js\?id=G-[A-Z0-9]+/i;

/**
 * Ensure a document's `<head>` carries the loader exactly once.
 * Used on dist/index.html, whose head comes from Vite's HTML entry rather than
 * from page-shell.mjs. Inserted just before `</head>` so the tags never land in
 * the body, where verifiers and analytics scanners do not look.
 *
 * @param {string} html
 * @returns {{html: string, added: boolean}}
 */
export function ensureAnalytics(html) {
  const snippet = analyticsHeadSnippet();
  if (!snippet) return { html, added: false };
  if (LOADER.test(html)) return { html, added: false };
  if (!/<\/head>/i.test(html)) return { html: `${snippet}\n${html}`, added: true };
  return { html: html.replace(/<\/head>/i, `${snippet}\n</head>`), added: true };
}
