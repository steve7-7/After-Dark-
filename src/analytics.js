// Google Analytics 4 (gtag.js) wiring.
//
// Search Console and GA4 answer different questions and neither feeds the other:
// GSC reports the impressions and queries Google chose to show; GA4 reports what
// happened once someone was actually on the page. A site can be perfectly
// crawlable and still have an empty GA property, and vice versa, so this file is
// deliberately separate from the SEO build.
//
// One measurement ID, three places it has to reach:
//   1. the Vite bundle (this module, for SPA route changes),
//   2. every static document the build writes (scripts/lib/page-shell.mjs),
//   3. the prerendered homepage (scripts/prerender-shell.mjs).
// All three read the same normalised value, so a typo cannot ship a tag that
// reports to property A on one page and property B on the next.
//
// Where the ID comes from:
//   * DEFAULT_GA_MEASUREMENT_ID below — the committed value, so a plain
//     `npm run build` on any machine ships a tagged site with no host config.
//   * VITE_GA_MEASUREMENT_ID — wins when set, so a preview deploy can point at
//     a separate property without editing source.
// Anything that is not a `G-…` measurement ID is dropped rather than emitted:
// a malformed ID is a silent 404 in the browser and a property that never
// receives data, which is worse than shipping no tag at all.
//
// `VITE_DISABLE_ANALYTICS=1` turns the tag off for a deploy (the `live` preview
// build sets it, like VITE_DISABLE_ADS), so local and preview traffic never
// pollutes the property.

/**
 * The property's measurement ID (Google Analytics → Admin → Data streams → the
 * web stream → "Measurement ID"). Committed on purpose: a measurement ID is
 * public — it is readable in the page source of every site that uses it — and
 * putting it here means the nightly deploy and a hand-triggered rebuild tag
 * themselves without anyone remembering to set an environment variable first.
 */
export const DEFAULT_GA_MEASUREMENT_ID = "G-JJ5G9EVD9W";

// GA4 measurement IDs are `G-` plus an uppercase alphanumeric suffix. Keep the
// check permissive about length (Google has used several) but strict about the
// shape, and normalise case/whitespace so a pasted ID still works.
const MEASUREMENT_ID_PATTERN = /^G-[A-Z0-9]{4,}$/;

/**
 * Normalise a candidate measurement ID.
 * @param {unknown} value
 * @returns {string} the usable ID, or "" when the value is not one.
 */
export function normaliseMeasurementId(value) {
  const raw = String(value ?? "").trim().toUpperCase().replace(/\s+/g, "");
  return MEASUREMENT_ID_PATTERN.test(raw) ? raw : "";
}

// `import.meta.env` exists under Vite (build and vitest) and is undefined when
// this module is imported from the Node build scripts, so read it defensively.
const env = (typeof import.meta !== "undefined" && import.meta.env) || {};

/** The ID this build reports to. Empty means analytics is off. */
export const GA_MEASUREMENT_ID = normaliseMeasurementId(
  env.VITE_GA_MEASUREMENT_ID || DEFAULT_GA_MEASUREMENT_ID,
);

/** True when the tag should load and events should be sent. */
export const ANALYTICS_ENABLED = Boolean(GA_MEASUREMENT_ID) && env.VITE_DISABLE_ANALYTICS !== "1";

/**
 * The two `gtag.js` tags, ready for a `<head>`.
 * @param {unknown} id measurement ID; defaults to the normalised one for this build
 * @returns {string} markup, or "" when there is no usable ID
 */
export function analyticsSnippet(id = GA_MEASUREMENT_ID) {
  const measurementId = normaliseMeasurementId(id);
  if (!measurementId) return "";
  return `<script async src="https://www.googletagmanager.com/gtag/js?id=${measurementId}"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${measurementId}');</script>`;
}

// The initial page view is sent by `gtag('config', …)` in the head snippet, so
// the tracker starts from the URL that is already loaded. Every later SPA
// navigation is a `page_view` event from trackPageView().
let lastTrackedPath =
  typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "";

/**
 * Report a client-side navigation as a GA4 page_view.
 *
 * React Router-free by design: this app updates history itself, so the caller
 * passes the route it just rendered. Repeated calls for the same URL (StrictMode
 * double effects, a re-render after a fetch) are ignored, and nothing is sent
 * when analytics is off or the tag never loaded — the site keeps working with
 * analytics blocked by an extension.
 *
 * @param {string} [path] page path; defaults to the current one
 * @returns {boolean} whether an event was queued
 */
export function trackPageView(path) {
  if (!ANALYTICS_ENABLED || typeof window === "undefined") return false;
  const target = path || `${window.location.pathname}${window.location.search}`;
  if (!target || target === lastTrackedPath) return false;
  if (typeof window.gtag !== "function") return false;
  lastTrackedPath = target;
  window.gtag("event", "page_view", {
    page_location: window.location.href,
    page_path: target,
    page_title: document.title,
  });
  return true;
}

/** Test seam: forget the last page so a case can exercise the first send. */
export function resetTrackedPath(path = "") {
  lastTrackedPath = path;
}
