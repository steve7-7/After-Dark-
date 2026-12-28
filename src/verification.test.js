// Regression guard for the ad-network / Search Console verification tags.
// These are checked by third parties against the *static* HTML GitHub Pages
// serves, so a tag that moves into a React component (or gets deleted during a
// refactor) silently un-verifies the site. Keep the checks close to the files
// that carry the tag: index.html (Vite's entry) and scripts/lib/page-shell.mjs
// (every generated static page).

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  VERIFICATION_TAGS,
  ensureVerificationTags,
  hasVerificationTag,
  verificationMetaTags,
} from "../scripts/lib/verification.mjs";
import { shell } from "../scripts/lib/page-shell.mjs";

const read = (relative) => readFileSync(new URL(relative, import.meta.url), "utf8");

const juicyads = VERIFICATION_TAGS.find((t) => t.name === "juicyads-site-verification");

describe("verification tags", () => {
  it("keeps the JuicyAds token in the head of index.html exactly once", () => {
    const html = read("../index.html");
    const occurrences = html.split(`content="${juicyads.content}"`).length - 1;
    expect(occurrences).toBe(1);
    expect(hasVerificationTag(html, juicyads)).toBe(true);

    const headEnd = html.indexOf("</head>");
    expect(html.indexOf(juicyads.content)).toBeLessThan(headEnd);
  });

  it("keeps index.html and the build guard in sync, token for token", () => {
    // index.html is what Vite serves; verification.mjs is what every generated
    // page and the build guard use. A one-character drift (a dropped "4" in a
    // token, say) silently un-verifies one of the two, so compare both.
    const html = read("../index.html");
    for (const tag of VERIFICATION_TAGS) {
      expect(html).toContain(`name="${tag.name}"`);
      expect(html).toContain(`content="${tag.content}"`);
      expect(hasVerificationTag(html, tag)).toBe(true);
    }
  });

  it("puts every verification tag in the head of generated pages", () => {
    const html = shell({ title: "t", description: "d", canonical: "https://example.test/", body: "" });
    const head = html.slice(0, html.indexOf("</head>"));
    for (const tag of VERIFICATION_TAGS) {
      expect(hasVerificationTag(head, tag)).toBe(true);
    }
  });

  it("restores a missing tag without duplicating the ones already present", () => {
    const stale = `<!doctype html><html><head><meta charset="utf-8">${verificationMetaTags()[1]}</head><body></body></html>`;
    const { html, added } = ensureVerificationTags(stale);
    expect(added.map((tag) => tag.name)).toEqual(["juicyads-site-verification"]);
    expect(hasVerificationTag(html, juicyads)).toBe(true);
    // The Google tag was already there and must not appear twice.
    expect(html.split('name="google-site-verification"').length - 1).toBe(1);
    expect(html.indexOf(juicyads.content)).toBeLessThan(html.indexOf("</head>"));
  });

  it("keeps page-level SEO controls independent of verification tags in shell()", () => {
    const canonical = "https://afterdark.hyper.co.ke/watch/some-clip-AAAAAAAAAAA/";
    const html = shell({ title: "t", description: "d", canonical, body: "", robots: "noindex,follow" });
    // Exactly one robots directive and one canonical, carrying the caller's
    // values verbatim — verification insertion must not alter either.
    expect(html.match(/<meta name="robots"[^>]*>/g)).toEqual(['<meta name="robots" content="noindex,follow">']);
    expect(html.match(/<link rel="canonical"[^>]*>/g)).toEqual([`<link rel="canonical" href="${canonical}">`]);
    for (const tag of VERIFICATION_TAGS) {
      expect(html.split(`name="${tag.name}"`).length - 1).toBe(1);
      expect(hasVerificationTag(html, tag)).toBe(true);
    }
    const indexed = shell({ title: "t", description: "d", canonical, body: "" });
    expect(indexed.match(/<meta name="robots"[^>]*>/g)).toEqual(['<meta name="robots" content="index,follow">']);
  });

  it("never alters robots/canonical while repairing a stale verification tag", () => {
    const input = `<html><head><meta charset="utf-8">` +
      `<meta name="robots" content="index,follow,max-image-preview:large">` +
      `<link rel="canonical" href="https://example.test/watch/x/">` +
      `<meta name="juicyads-site-verification" content="STALE-TOKEN"></head><body></body></html>`;
    const { html, added } = ensureVerificationTags(input);
    expect(added.map((t) => t.name)).toEqual(["juicyads-site-verification", "google-site-verification"]);
    // SEO controls byte-for-byte intact.
    expect(html).toContain('<meta name="robots" content="index,follow,max-image-preview:large">');
    expect(html).toContain('<link rel="canonical" href="https://example.test/watch/x/">');
    // Stale content replaced: exactly one JuicyAds tag, the correct one.
    expect(html.split('name="juicyads-site-verification"').length - 1).toBe(1);
    expect(html).not.toContain("STALE-TOKEN");
    expect(hasVerificationTag(html, juicyads)).toBe(true);
  });

  it("recognises hand-edited markup (attribute order, quotes, self-closing slash)", () => {
    const html = `<head><meta content='${juicyads.content}' name='juicyads-site-verification' /></head>`;
    expect(hasVerificationTag(html, juicyads)).toBe(true);
    expect(ensureVerificationTags(html).added).toHaveLength(1); // only the Google tag is missing
  });
});
