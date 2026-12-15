// @vitest-environment jsdom
//
// Google Analytics 4 wiring.
//
// The failure mode this guards against is silent: a mistyped or missing
// measurement ID ships a tag that 404s in the browser, the property stays empty,
// and the only symptom is "GA4 shows nothing" weeks later. So the ID is
// validated once, the snippet is built in one place, and both the browser half
// and the build half are pinned here.

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANALYTICS_ENABLED,
  DEFAULT_GA_MEASUREMENT_ID,
  GA_MEASUREMENT_ID,
  analyticsSnippet,
  normaliseMeasurementId,
  resetTrackedPath,
  trackPageView,
} from "./analytics.js";

const read = (relative) => readFileSync(new URL(relative, import.meta.url), "utf8");

describe("measurement ID normalisation", () => {
  it("accepts a real GA4 measurement ID", () => {
    expect(normaliseMeasurementId("G-ABC123XYZ9")).toBe("G-ABC123XYZ9");
  });

  it("normalises case and surrounding whitespace from a paste", () => {
    expect(normaliseMeasurementId("  g-abc123xyz9 \n")).toBe("G-ABC123XYZ9");
  });

  it("rejects the wrong shapes instead of shipping a broken tag", () => {
    // GTM containers, UA properties, bare suffixes and garbage all fail.
    for (const value of ["GTM-55L5ZM7C", "UA-123456-1", "ABC123", "G-", "G-AB", "", null, undefined]) {
      expect(normaliseMeasurementId(value)).toBe("");
    }
  });
});

describe("gtag snippet", () => {
  const snippet = analyticsSnippet("G-ABC123XYZ9");

  it("loads gtag.js and configures the same property", () => {
    expect(snippet).toContain('src="https://www.googletagmanager.com/gtag/js?id=G-ABC123XYZ9"');
    expect(snippet).toContain("gtag('config','G-ABC123XYZ9')");
    expect(snippet).toContain("window.dataLayer=window.dataLayer||[]");
    // Exactly two occurrences: the loader URL and the config call.
    expect(snippet.split("G-ABC123XYZ9")).toHaveLength(3);
  });

  it("emits nothing without a usable ID", () => {
    expect(analyticsSnippet("")).toBe("");
    expect(analyticsSnippet("GTM-55L5ZM7C")).toBe("");
  });

  it("never embeds a script-breaking character", () => {
    expect(snippet).not.toContain("</script><script>alert");
  });
});

describe("this build", () => {
  it("reports whether analytics is on, and the ID when it is", () => {
    if (ANALYTICS_ENABLED) expect(normaliseMeasurementId(GA_MEASUREMENT_ID)).toBe(GA_MEASUREMENT_ID);
    else expect(GA_MEASUREMENT_ID).toBe("");
  });

  it("commits a usable measurement ID, not a placeholder", () => {
    // The deploy tags itself from this constant, so an empty or malformed value
    // means GA4 silently receives nothing — the exact bug this file replaces.
    expect(normaliseMeasurementId(DEFAULT_GA_MEASUREMENT_ID)).toBe(DEFAULT_GA_MEASUREMENT_ID);
    expect(DEFAULT_GA_MEASUREMENT_ID).not.toBe("");
  });

  it("index.html no longer hand-rolls the tag", () => {
    // The old inline block loaded gtm.js with a container ID and then called
    // g_tag() into a dataLayer nothing was reading. The head is empty on
    // purpose now: scripts/lib/analytics.mjs injects the real tag at build time.
    const html = read("../index.html");
    expect(html).not.toContain("googletagmanager.com/gtm.js");
    expect(html).not.toContain("GTM-55L5ZM7C");
  });
});

describe("SPA page views", () => {
  afterEach(() => {
    delete window.gtag;
    vi.unstubAllEnvs();
    vi.resetModules();
    window.history.replaceState({}, "", "/");
  });

  // The module reads the measurement ID once, at import time, exactly like a
  // deployed bundle. These cases stub the env and re-import so they exercise the
  // enabled path; the unconfigured case below uses the plain import.
  async function enabledAnalytics() {
    vi.stubEnv("VITE_GA_MEASUREMENT_ID", "G-TEST12345");
    vi.resetModules();
    return import("./analytics.js");
  }

  it("sends one page_view per new path and ignores repeats", async () => {
    window.history.replaceState({}, "", "/");
    const analytics = await enabledAnalytics();
    const gtag = vi.fn();
    window.gtag = gtag;

    expect(analytics.trackPageView("/category/amateur/")).toBe(true);
    expect(analytics.trackPageView("/category/amateur/")).toBe(false); // re-render, not a view
    expect(gtag).toHaveBeenCalledTimes(1);
    expect(gtag).toHaveBeenCalledWith("event", "page_view", expect.objectContaining({
      page_path: "/category/amateur/",
      page_location: window.location.href,
    }));
  });

  it("reports the next distinct route as its own view", async () => {
    window.history.replaceState({}, "", "/");
    const analytics = await enabledAnalytics();
    window.gtag = vi.fn();

    analytics.trackPageView("/saved/");
    expect(analytics.trackPageView("/watch/abcdefghijk/")).toBe(true);
    expect(window.gtag).toHaveBeenCalledTimes(2);
  });

  it("says nothing while the tag has not loaded yet", async () => {
    window.history.replaceState({}, "", "/");
    const analytics = await enabledAnalytics();
    expect(analytics.trackPageView("/watch/abcdefghijk/")).toBe(false);
  });

  it("stays quiet when the deploy opts out with VITE_DISABLE_ANALYTICS=1", async () => {
    vi.stubEnv("VITE_DISABLE_ANALYTICS", "1");
    vi.resetModules();
    const analytics = await import("./analytics.js");
    window.gtag = vi.fn();

    expect(analytics.ANALYTICS_ENABLED).toBe(false);
    expect(analytics.trackPageView("/watch/abcdefghijk/")).toBe(false);
    expect(window.gtag).not.toHaveBeenCalled();
  });
});
