// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  byViews, fetchPerformerRecord, fetchPerformerVideos, matchesPerformer, performerCopy, topicsFor,
} from "./performer-profile";
import { getPerformers, searchVideos } from "./api";
import { nameFromSlug, performerPath, performerSlug, readPerformerRecord, rememberPerformerRecord, resetPerformerCaches } from "./performers";

vi.mock("./api", () => ({ searchVideos: vi.fn(), getPerformers: vi.fn(), getVideoById: vi.fn() }));

beforeEach(() => {
  sessionStorage.clear();
  resetPerformerCaches();
  searchVideos.mockReset();
  getPerformers.mockReset();
});
afterEach(() => vi.clearAllMocks());

describe("performer identity", () => {
  it("builds a profile slug and path from a name", () => {
    expect(performerSlug("Ada Stone")).toBe("ada-stone");
    expect(performerSlug("  Ada   STONE!! ")).toBe("ada-stone");
    expect(performerSlug("")).toBe("");
    expect(performerPath("Ada Stone")).toBe("/performers/ada-stone/");
    expect(performerPath("")).toBe("/performers");
    expect(nameFromSlug("ada-stone")).toBe("Ada Stone");
  });

  it("remembers a directory record for a profile opened from a card", () => {
    rememberPerformerRecord({ id: 7, name: "Ada Stone", gender: "female", videos: 12, photos: 3, url: "https://source.test/ada" });
    const record = readPerformerRecord("ada stone");
    expect(record).toMatchObject({ id: 7, name: "Ada Stone", gender: "female", videos: 12, photos: 3 });
    // Thumbnail cache and performer records share one store without clobbering.
    expect(readPerformerRecord("Nobody")).toBeNull();
  });
});

describe("matchesPerformer", () => {
  it("accepts an exact performer tag or a title that names them", () => {
    expect(matchesPerformer({ title: "Anything", pornstars: [{ name: "Ada Stone" }] }, "Ada Stone")).toBe(true);
    expect(matchesPerformer({ title: "Ada Stone in the studio" }, "ada stone")).toBe(true);
    expect(matchesPerformer({ title: "Ada Stone live" }, "Ada Stone")).toBe(true);
  });

  it("rejects near-matches, partial tags and empty input", () => {
    // A tag that merely contains the name is a different performer.
    expect(matchesPerformer({ title: "Someone else", pornstars: [{ name: "Ada Stoneleigh" }] }, "Ada Stone")).toBe(false);
    expect(matchesPerformer({ title: "A feature", pornstars: [{ name: "Bea Ruiz" }] }, "Ada Stone")).toBe(false);
    expect(matchesPerformer({ title: "Ada Stone" }, "")).toBe(false);
    expect(matchesPerformer(null, "Ada Stone")).toBe(false);
  });
});

describe("fetchPerformerVideos", () => {
  it("keeps only the listings the provider ties to the performer, deduplicated and by views", async () => {
    searchVideos.mockResolvedValue({
      videos: [
        { id: "aaaaaaaaaaa", title: "Someone else", views: 9999, pornstars: [{ name: "Bea Ruiz" }] },
        { id: "bbbbbbbbbbb", title: "A feature", views: 10, pornstars: [{ name: "Ada Stone" }] },
        { id: "ccccccccccc", title: "Ada Stone live", views: 500 },
        { id: "ccccccccccc", title: "Ada Stone live (duplicate)", views: 500 },
        { id: "short", title: "Ada Stone bad id", views: 900 },
      ],
      total_pages: 4, total_count: 240,
    });
    const result = await fetchPerformerVideos("Ada Stone", { page: 2 });
    expect(searchVideos).toHaveBeenCalledWith(expect.objectContaining({ query: "Ada Stone", page: 2, perPage: 24 }));
    expect(result.videos.map((v) => v.id)).toEqual(["ccccccccccc", "bbbbbbbbbbb"]);
    expect(result.totalPages).toBe(4);
    expect(result.providerCount).toBe(240);
  });

  it("returns an empty list when nothing matches instead of someone else's listings", async () => {
    searchVideos.mockResolvedValue({ videos: [{ id: "aaaaaaaaaaa", title: "Unrelated", views: 10 }], total_pages: 1 });
    const result = await fetchPerformerVideos("Ada Stone");
    expect(result.videos).toEqual([]);
  });
});

describe("fetchPerformerRecord", () => {
  it("finds the exact name in the directory and caches it", async () => {
    getPerformers
      .mockResolvedValueOnce({ pornstars: [{ id: 1, name: "Someone", gender: "female" }], total_pages: 5 })
      .mockResolvedValueOnce({ pornstars: [{ id: 9, name: "Ada Stone", gender: "female", videos: 12, photos: 3, url: "https://source.test/ada" }], total_pages: 5 });
    const record = await fetchPerformerRecord("Ada Stone", { perPage: 1 });
    expect(record).toMatchObject({ id: 9, name: "Ada Stone", videos: 12, photos: 3, found: true });
    expect(getPerformers).toHaveBeenCalledTimes(2);
    // Second visit: served from the cache, no extra request.
    getPerformers.mockClear();
    const cached = await fetchPerformerRecord("Ada Stone");
    expect(cached.found).toBe(true);
    expect(getPerformers).not.toHaveBeenCalled();
  });

  it("stops after a short page and falls back to the source URL", async () => {
    getPerformers.mockResolvedValue({ pornstars: [{ id: 1, name: "Someone" }], total_pages: 1 });
    const record = await fetchPerformerRecord("Ada Stone", { perPage: 100 });
    expect(record.found).toBe(false);
    expect(record.url).toContain("eporner.com/pornstar/");
    expect(getPerformers).toHaveBeenCalledTimes(1);
  });

  it("survives a directory error", async () => {
    getPerformers.mockRejectedValue(new Error("down"));
    await expect(fetchPerformerRecord("Ada Stone")).resolves.toMatchObject({ found: false, name: "Ada Stone" });
  });
});

describe("profile copy and topics", () => {
  it("counts recurring topics from the listings", () => {
    const topics = topicsFor([
      { categories: [{ name: "BBW" }, { name: "Amateur" }] },
      { categories: [{ name: "bbw" }] },
      { categories: [] },
      {},
    ]);
    expect(topics[0]).toEqual({ name: "BBW", count: 2 });
    expect(topics.map((t) => t.name)).toContain("Amateur");
  });

  it("writes copy from the metadata that is present, and differs per performer", () => {
    const a = performerCopy({ name: "Ada Stone", gender: "female", videos: 12, photos: 3, listed: 8, topics: [{ name: "BBW" }] });
    const b = performerCopy({ name: "Bea Ruiz", gender: "male", videos: 0, photos: 0, listed: 0, topics: [] });
    expect(a.intro).toContain("Ada Stone");
    expect(a.intro).toContain("12 listings");
    expect(a.context).toContain("BBW");
    expect(b.intro).toContain("Bea Ruiz");
    expect(b.intro).toContain("does not publish a count");
    expect(a.intro).not.toBe(b.intro);
    expect(a.note).toMatch(/listing thumbnails/i);
  });
});

describe("byViews", () => {
  it("orders by views, then newest", () => {
    const rows = [
      { views: 10, added: "2026-01-01" },
      { views: 50, added: "2025-01-01" },
      { views: 10, added: "2026-02-01" },
    ].sort(byViews);
    expect(rows[0].views).toBe(50);
    expect(rows[1].added).toBe("2026-02-01");
  });
});
