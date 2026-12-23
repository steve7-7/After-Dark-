// Contract for editorial topic collections (docs/topic-collections.md).
//
// These tests are the specification for the next PR: until src/collections.js
// exists the whole file is skipped, so the suite stays green and no assertion has
// to be commented out. When the module lands, everything below runs — the
// decisions (unique non-colliding slugs, >= 3 keywords, moderation, merge
// semantics) cannot be quietly skipped.
//
// Set AFTERDARK_REQUIRE_COLLECTIONS=1 to make the absence itself a failure, which
// is how the PR that builds this should be verified.

import { describe, expect, it, vi } from "vitest";
import { FALLBACK_CATEGORIES, isExcludedTopic } from "./content";
import { searchVideos } from "./api";

vi.mock("./api", () => ({ searchVideos: vi.fn() }));

// A missing module must not fail the suite (that would block every other PR), so
// the import is dynamic. TLA is fine here: Vitest runs the file as ESM.
let collections = {};
try {
  collections = await import("./collections.js");
} catch {
  collections = {};
}

const hasCollections = typeof collections.resolveCollectionPage === "function";
const suite = hasCollections ? describe : describe.skip;

if (!hasCollections && String(process.env.AFTERDARK_REQUIRE_COLLECTIONS || "") === "1") {
  describe("editorial topic collections", () => {
    it("are implemented", () => {
      throw new Error("AFTERDARK_REQUIRE_COLLECTIONS=1 but src/collections.js is missing or incomplete — build it (docs/topic-collections.md).");
    });
  });
}

const {
  COLLECTIONS = [], MAX_COLLECTIONS, MIN_KEYWORDS, MIN_LISTINGS_TO_INDEX,
  collectionBySlug = () => null, isCollectionSlug = () => false,
  mergeCollectionResults = () => [], resolveCollectionPage = () => null,
} = collections;

const listing = (id, views, extra = {}) => ({
  id, title: `Listing ${id}`, views,
  default_thumb: { src: `https://cdn.test/${id}.jpg` },
  ...extra,
});

suite("collection definitions", () => {
  it("ships a small, bounded first batch", () => {
    expect(COLLECTIONS.length).toBeGreaterThan(0);
    expect(COLLECTIONS.length).toBeLessThanOrEqual(MAX_COLLECTIONS);
    expect(MAX_COLLECTIONS).toBe(12);
  });

  it("has unique, URL-safe slugs that never shadow a provider category", () => {
    const slugs = COLLECTIONS.map((c) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const c of COLLECTIONS) {
      expect(c.slug).toMatch(/^[a-z0-9][a-z0-9-]*$/);
      // A collection must not take the URL of a real hub: that would silently
      // replace the provider's own topic page.
      expect(FALLBACK_CATEGORIES.some((f) => f.slug === c.slug)).toBe(false);
    }
  });

  it("carries enough keywords to be a union, not a rename", () => {
    for (const c of COLLECTIONS) {
      expect(Array.isArray(c.keywords)).toBe(true);
      expect(c.keywords.length).toBeGreaterThanOrEqual(MIN_KEYWORDS);
      expect(new Set(c.keywords).size).toBe(c.keywords.length);
      for (const keyword of c.keywords) {
        expect(keyword).toBe(keyword.toLowerCase().trim());
        expect(keyword.length).toBeGreaterThan(1);
      }
    }
  });

  it("has a name and an authored blurb", () => {
    for (const c of COLLECTIONS) {
      expect(c.name.trim().length).toBeGreaterThan(1);
      expect(c.blurb.trim().length).toBeGreaterThan(40);
    }
  });

  it("passes topic moderation on the name, slug, blurb and every keyword", () => {
    // The whole array, not samples: one bad keyword publishes a page.
    for (const c of COLLECTIONS) {
      expect(isExcludedTopic(c.slug, c.name), `${c.slug} name/slug`).toBe(false);
      expect(isExcludedTopic("", c.blurb), `${c.slug} blurb`).toBe(false);
      for (const keyword of c.keywords) {
        expect(isExcludedTopic("", keyword), `${c.slug} keyword "${keyword}"`).toBe(false);
      }
    }
  });

  it("looks up by slug", () => {
    const first = COLLECTIONS[0];
    expect(collectionBySlug(first.slug)).toMatchObject({ name: first.name });
    expect(collectionBySlug("not-a-collection")).toBeNull();
    expect(isCollectionSlug(first.slug)).toBe(true);
    expect(isCollectionSlug("not-a-collection")).toBe(false);
  });
});

suite("mergeCollectionResults", () => {
  it("unions the keyword result sets, deduplicated by id, best position kept", () => {
    const merged = mergeCollectionResults([
      [listing("aaaaaaaaaaa", 100), listing("bbbbbbbbbbb", 50)],
      [listing("bbbbbbbbbbb", 50), listing("ccccccccccc", 900)],
    ]);
    expect(merged.map((v) => v.id)).toEqual(["ccccccccccc", "aaaaaaaaaaa", "bbbbbbbbbbb"]);
  });

  it("drops rows without a valid provider id and never mutates the input", () => {
    const first = [listing("aaaaaaaaaaa", 10), { id: "bad", views: 1 }, { views: 2 }];
    const copy = JSON.parse(JSON.stringify(first));
    const merged = mergeCollectionResults([first]);
    expect(merged.map((v) => v.id)).toEqual(["aaaaaaaaaaa"]);
    expect(first).toEqual(copy);
  });

  it("sorts by views, then newest", () => {
    const merged = mergeCollectionResults([
      [listing("aaaaaaaaaaa", 10, { added: "2026-01-01" }), listing("bbbbbbbbbbb", 10, { added: "2026-05-01" })],
    ]);
    expect(merged.map((v) => v.id)).toEqual(["bbbbbbbbbbb", "aaaaaaaaaaa"]);
  });
});

suite("resolveCollectionPage", () => {
  const collection = { slug: "latina", name: "Latina", keywords: ["latina", "latin", "spanish"] };

  it("searches each keyword once and merges the page", async () => {
    searchVideos.mockReset();
    searchVideos.mockImplementation(async ({ query }) => ({
      latina: { videos: [listing("aaaaaaaaaaa", 10)], total_count: 40 },
      latin: { videos: [listing("bbbbbbbbbbb", 20)], total_count: 10 },
      spanish: { videos: [], total_count: 0 },
    }[query]));
    const result = await resolveCollectionPage(collection, { page: 1 });
    expect(searchVideos).toHaveBeenCalledTimes(3);
    expect(searchVideos).toHaveBeenCalledWith(expect.objectContaining({ query: "latina", page: 1 }));
    expect(result.videos.map((v) => v.id)).toEqual(["bbbbbbbbbbb", "aaaaaaaaaaa"]);
    expect(result.countsBelowThreshold).toBe(false);
  });

  it("flags a collection below the quality threshold without blocking indexing", async () => {
    searchVideos.mockReset();
    searchVideos.mockResolvedValue({ videos: [listing("aaaaaaaaaaa", 5)], total_count: 1 });
    const result = await resolveCollectionPage(collection, { page: 1 });
    // One unique listing: far below the quality threshold. This is diagnostic,
    // not a crawler directive; the page remains indexable.
    expect(result.videos).toHaveLength(1);
    expect(result.countsBelowThreshold).toBe(true);
    expect(MIN_LISTINGS_TO_INDEX).toBe(12);
  });

  it("never pads to reach the threshold", async () => {
    searchVideos.mockReset();
    searchVideos.mockResolvedValue({ videos: [], total_count: 0 });
    const result = await resolveCollectionPage(collection, { page: 1 });
    expect(result.videos).toEqual([]);
    expect(result.countsBelowThreshold).toBe(true);
  });

  it("reports the keywords it searched, for the page's 'Built from' line", async () => {
    searchVideos.mockReset();
    searchVideos.mockResolvedValue({ videos: [listing("aaaaaaaaaaa", 1)], total_count: 1 });
    const result = await resolveCollectionPage(collection, { page: 1 });
    expect(result.keywords).toEqual(["latina", "latin", "spanish"]);
  });
});
