import { describe, expect, it } from "vitest";
import {
  FALLBACK_CATEGORIES, groupTopicsByLetter, hubDepthTier, rankTopicsForDepth,
  readPrerenderHomeData, initialHomeListings, initialHomeTopics, listingImageAlt,
  readPrerenderPerformersData, readPrerenderProfileData, readPrerenderTopicData,
} from "./content.js";

describe("topic index helpers", () => {
  it("expands the fallback list well beyond the original 22 hubs", () => {
    expect(FALLBACK_CATEGORIES.length).toBeGreaterThan(80);
  });

  it("gives every fallback topic a unique, URL-safe slug", () => {
    const slugs = FALLBACK_CATEGORIES.map((c) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const slug of slugs) expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it("excludes topics that would suggest minors or non-consensual material", () => {
    const banned = ["teen", "teens", "schoolgirl", "lolita", "child", "underage", "rape", "forced"];
    for (const term of banned) {
      expect(FALLBACK_CATEGORIES.some((c) => c.name.toLowerCase().includes(term))).toBe(false);
    }
  });

  it("groups topics by first letter, sorted A–Z inside each group", () => {
    const groups = groupTopicsByLetter([
      { name: "Yoga" }, { name: "Anal" }, { name: "Asian" }, { name: "Blonde" },
    ]);
    expect(groups.map(([letter]) => letter)).toEqual(["A", "B", "Y"]);
    expect(groups[0][1].map((t) => t.name)).toEqual(["Anal", "Asian"]);
  });

  it("returns no groups for an empty list", () => {
    expect(groupTopicsByLetter([])).toEqual([]);
    expect(groupTopicsByLetter()).toEqual([]);
  });
});

describe("topic moderation", () => {
  it("withholds the themes that put the site at risk", async () => {
    const { isExcludedTopic } = await import("./content.js");
    for (const slug of ["stepsister", "stepmom", "stepmommy", "students", "school",
      "pregnant", "ai", "deepfake", "incest", "teen", "lolita", "rape", "bestiality"]) {
      expect(isExcludedTopic(slug, slug), `${slug} must be excluded`).toBe(true);
    }
  });

  it("keeps ordinary topics", async () => {
    const { isExcludedTopic } = await import("./content.js");
    for (const slug of ["amateur", "milf", "lesbians", "gay", "mature", "old-man",
      "bbw", "asmr", "vr-porn", "comedy", "momentum", "housewives", "cosplay"]) {
      expect(isExcludedTopic(slug, slug), `${slug} must be allowed`).toBe(false);
    }
  });

  it("matches whole words only, so 'mom' does not block 'momentum'", async () => {
    const { isExcludedTopic } = await import("./content.js");
    expect(isExcludedTopic("momentum", "Momentum")).toBe(false);
    expect(isExcludedTopic("step-mom", "Step-Mom")).toBe(true);
    expect(isExcludedTopic("stepSister", "StepSister")).toBe(true);
  });

  it("treats the provider's quality buckets as non-topics", async () => {
    const { isExcludedTopic } = await import("./content.js");
    for (const slug of ["hd-1080p", "hd-sex", "hq-porn", "4k-porn", "60fps", "uncategorized"]) {
      expect(isExcludedTopic(slug, slug)).toBe(true);
    }
  });

  it("filters a mixed list without dropping everything", async () => {
    const { filterSafeTopics } = await import("./content.js");
    const out = filterSafeTopics([
      { name: "Amateur", slug: "amateur" },
      { name: "Stepsister", slug: "stepsister" },
      { name: "Gay", slug: "gay" },
    ]);
    expect(out.map((c) => c.slug)).toEqual(["amateur", "gay"]);
  });
});

describe("topic copy", () => {
  it("formats counts the way the site displays them", async () => {
    const { formatCount } = await import("./content.js");
    expect(formatCount(2391643)).toBe("2.4M");
    expect(formatCount(89034)).toBe("89.0k");
    expect(formatCount(842)).toBe("842");
    expect(formatCount(0)).toBe("0");
  });

  it("writes different copy for different topics", async () => {
    const { topicCopy } = await import("./content.js");
    const a = topicCopy({ name: "Amateur", count: 12, totalViews: 5000, leadTitle: "Sunset", longest: "42:19" });
    const b = topicCopy({ name: "Yoga", count: 8, totalViews: 900, leadTitle: "Mornings", longest: "12:00" });
    expect(a.intro).not.toBe(b.intro);
    expect(a.intro).toContain("amateur");
    expect(b.intro).toContain("yoga");
    expect(a.intro).toContain("Sunset");
  });

  it("uses real figures instead of placeholders", async () => {
    const { topicCopy } = await import("./content.js");
    const copy = topicCopy({ name: "BBW", count: 12, totalViews: 2500000, longest: "42:19" });
    expect(copy.intro).toContain("12");
    expect(copy.intro).toContain("42:19");
    expect(copy.context).toContain("2.5M");
  });

  it("gives an empty hub useful copy rather than filler", async () => {
    const { topicCopy } = await import("./content.js");
    const copy = topicCopy({ name: "Yoga", count: 0 });
    expect(copy.intro).toContain("No listings matched");
    expect(copy.context).toContain("search");
    expect(copy.tips).toContain("/category/");
  });

  it("differentiates hubs with their factual added-date span, only when supplied", async () => {
    const { topicCopy } = await import("./content.js");
    const withRange = topicCopy({
      name: "Amateur", count: 2,
      oldestAdded: "5 October 2025", newestAdded: "10 November 2025",
    });
    expect(withRange.intro).toContain("between 5 October 2025 and 10 November 2025");
    const withoutRange = topicCopy({ name: "Amateur", count: 2 });
    expect(withoutRange.intro).not.toContain("added to the provider catalogue between");
  });

  it("escapes nothing into raw HTML by accident", async () => {
    const { topicCopy } = await import("./content.js");
    const copy = topicCopy({ name: 'Quote"<script>', count: 3 });
    // The generator escapes these; the copy layer must pass them through intact.
    expect(copy.intro).toContain('<script>');
  });
});

describe("listing copy", () => {
  it("writes factual copy from supplied metadata only", async () => {
    const { listingCopy } = await import("./content.js");
    const copy = listingCopy({
      title: "Sample listing",
      views: 4487328,
      rate: "4.37",
      added: "2025-12-25 13:16:56",
      length_sec: 7002,
      topics: ["Mature", "Housewives"],
    });
    expect(copy.summary).toContain("“Sample listing”");
    expect(copy.summary).toContain("25 December 2025");
    expect(copy.summary).toContain("1h 56m 42s");
    expect(copy.summary).toContain("4,487,328 views");
    expect(copy.summary).toContain("rating of 4.37");
    expect(copy.summary).toContain("does not host the video file");
    expect(copy.guidance).toContain("“Mature” and “Housewives”");
  });

  it("omits missing facts instead of inventing them", async () => {
    const { listingCopy } = await import("./content.js");
    const copy = listingCopy({ title: "Bare listing" });
    expect(copy.summary).toContain("Bare listing");
    expect(copy.summary).not.toContain("views");
    expect(copy.summary).not.toContain("rating");
    expect(copy.summary).not.toMatch(/\d{4}/);
    expect(copy.guidance).toContain("topic and keyword links");
  });

  it("rejects invalid dates and formats durations from exact seconds first", async () => {
    const { listingCopy, formatListingDate, formatListingDuration } = await import("./content.js");
    expect(formatListingDate("2026-02-31")).toBe("");
    expect(formatListingDate("not-a-date")).toBe("");
    expect(formatListingDate("2024-02-29 10:00:00")).toBe("29 February 2024");
    expect(formatListingDuration({ length_sec: 605 })).toBe("10m 5s");
    expect(formatListingDuration({ length_sec: 45 })).toBe("45s");
    expect(formatListingDuration({ length_min: "08:15" })).toBe("08:15");
    expect(formatListingDuration({})).toBe("");
    expect(listingCopy({ title: "X", added: "2026-02-31" }).summary).not.toContain("February");
  });
});

describe("topic depth tiers", () => {
  it("buys depth for the head of the list and leaves the tail one page", () => {
    // Eight head topics, sixteen strong ones, everything else one page.
    expect([1, 2, 8].map((r) => hubDepthTier(r))).toEqual([8, 8, 8]);
    expect([9, 24].map((r) => hubDepthTier(r))).toEqual([4, 4]);
    expect([25, 108].map((r) => hubDepthTier(r))).toEqual([1, 1]);
    // Defensive: a missing rank is treated as the head, never as an error.
    expect(hubDepthTier(undefined)).toBe(8);
  });

  it("ranks by reported count, then snapshot mentions, then name", () => {
    const topics = [
      { name: "Yoga", slug: "yoga", count: 0 },
      { name: "Amateur", slug: "amateur", count: 0 },
      { name: "BBW", slug: "bbw", count: 900 },
      { name: "Asian", slug: "asian", count: 0 },
    ];
    // Only Yoga and Asian are mentioned by the snapshot.
    const snapshot = [
      { keywords: "yoga, stretching", title: "Morning flow" },
      { title: "Yoga again" },
      { keywords: "asian", title: "Night market" },
    ];
    const ranked = rankTopicsForDepth(topics, snapshot);
    expect(ranked.map((t) => t.name)).toEqual(["BBW", "Yoga", "Asian", "Amateur"]);
    expect(ranked.map((t) => t.rank)).toEqual([1, 2, 3, 4]);
    expect(ranked[0].depthPages).toBe(8);
    // The input array is not mutated.
    expect(topics[0].rank).toBeUndefined();
  });

  it("is deterministic with no data: alphabetical order decides", () => {
    const topics = [{ name: "Zebra" }, { name: "Apple" }, { name: "Mango" }];
    expect(rankTopicsForDepth(topics, []).map((t) => t.name)).toEqual(["Apple", "Mango", "Zebra"]);
    expect(rankTopicsForDepth(topics, []).map((t) => t.name))
      .toEqual(rankTopicsForDepth([...topics].reverse(), []).map((t) => t.name));
  });
});

describe("prerendered-data readers (no snapshot bundle)", () => {
  it("reads embedded performers, profile and topic data with the same normalisation as baked listings", () => {
    const docWith = (id, payload) => ({
      getElementById: (wanted) => (wanted === id ? { textContent: JSON.stringify(payload) } : null),
    });

    const performers = readPrerenderPerformersData(docWith("prerender-performers-data", {
      performers: [
        { id: 7, name: "Ada Stone", thumb: "https://cdn.example/ada.jpg", miss: false, checkedAt: 123 },
        { id: 8, name: "", thumb: "" },
        { id: 9, name: "Stale Miss", thumb: "", miss: true, checkedAt: 1 },
      ],
    }));
    expect(performers).toEqual([
      { id: 7, name: "Ada Stone", thumb: "https://cdn.example/ada.jpg", miss: false, checkedAt: 123 },
    ]);

    const profileDoc = docWith("prerender-profile-data", {
      id: 7, name: "Ada Stone", slug: "ada-stone", gender: "female", videos: 3, photos: 1,
      listings: [{ id: "abcdefghijk", title: "Ada Scene", thumb: "https://cdn.example/s.jpg", categories: [{ name: "Amateur", slug: "amateur" }], pornstars: [{ name: "Ada Stone" }] }],
    });
    const profile = readPrerenderProfileData("ada-stone", profileDoc);
    expect(profile).toMatchObject({ name: "Ada Stone", slug: "ada-stone", videos: 3 });
    expect(profile.listings[0]).toMatchObject({ id: "abcdefghijk", default_thumb: { src: "https://cdn.example/s.jpg" } });
    expect(readPrerenderProfileData("other-slug", profileDoc)).toBeNull();

    const topicDoc = docWith("prerender-topic-data", {
      slug: "amateur",
      listings: [{ id: "abcdefghijk", title: "Ada Scene", thumb: "https://cdn.example/s.jpg" }],
    });
    expect(readPrerenderTopicData("amateur", topicDoc)).toHaveLength(1);
    expect(readPrerenderTopicData("milf", topicDoc)).toBeNull();

    expect(readPrerenderPerformersData({ getElementById: () => null })).toEqual([]);
    expect(readPrerenderProfileData("ada-stone", { getElementById: () => null })).toBeNull();
    expect(readPrerenderTopicData("amateur", { getElementById: () => ({ textContent: "{bad" }) })).toBeNull();
  });

  it("builds descriptive image alt text from listing metadata only", () => {
    expect(listingImageAlt({ title: "Harbour Lights", pornstars: [{ name: "Ada Stone" }, "Bea Ruiz"] }))
      .toBe("Harbour Lights — featuring Ada Stone, Bea Ruiz");
    expect(listingImageAlt({ title: "Harbour Lights" })).toBe("Harbour Lights");
    expect(listingImageAlt({})).toBe("Listing thumbnail");
    expect(listingImageAlt(null, "Video thumbnail")).toBe("Video thumbnail");
  });
});

describe("prerender homepage hydration data", () => {
  it("reads valid JSON from #prerender-home-data and ignores malformed payloads", () => {
    const payload = {
      listings: [
        { id: "abcdefghijk", title: "Baked listing", views: 1200, thumb: "https://cdn.example/t.jpg",
          pornstars: [{ id: 7, name: "Ada Stone" }], quality: { max: "1080p", available: ["1080p"], hd: true, fps: 60, vr: false },
          categories: [{ name: "Amateur", slug: "amateur" }] },
        { id: "bad", title: "Invalid id must be dropped" },
      ],
      topics: [{ id: "amateur", name: "Amateur", slug: "amateur", count: 42 }],
    };
    const fakeDoc = {
      getElementById: (id) => (id === "prerender-home-data" ? { textContent: JSON.stringify(payload) } : null),
    };
    const parsed = readPrerenderHomeData(fakeDoc);
    expect(parsed.listings).toHaveLength(2);
    expect(parsed.topics).toHaveLength(1);

    const listings = initialHomeListings(parsed);
    expect(listings).toHaveLength(1);
    expect(listings[0]).toMatchObject({ id: "abcdefghijk", title: "Baked listing", views: 1200, default_thumb: { src: "https://cdn.example/t.jpg" } });
    // Performer tags and quality flags ride along so homepage cards keep
    // their featured-performer alt text and HD badge without a snapshot.
    expect(listings[0].pornstars).toEqual([{ id: 7, name: "Ada Stone" }]);
    expect(listings[0].quality).toMatchObject({ hd: true, fps: 60 });
    expect(listings[0].categories).toEqual([{ name: "Amateur", slug: "amateur" }]);

    const topics = initialHomeTopics(parsed);
    expect(topics).toHaveLength(1);
    expect(topics[0]).toMatchObject({ slug: "amateur", name: "Amateur", count: 42 });

    const emptyStats = { storedListings: 0, topicCount: 0, performerCount: 0, newestAdded: "", topTopics: [], topPerformers: [] };
    expect(readPrerenderHomeData({ getElementById: () => ({ textContent: "{bad json" }) })).toEqual({ listings: [], topics: [], stats: emptyStats });
    expect(readPrerenderHomeData({ getElementById: () => null })).toEqual({ listings: [], topics: [], stats: emptyStats });
    // A payload without stats (older builds) parses to the emptystats shape.
    expect(parsed.stats).toEqual(emptyStats);
  });

  it("normalises build-time homepage stats and drops malformed entries", async () => {
    const { initialHomeStats } = await import("./content.js");
    const stats = initialHomeStats({
      stats: {
        storedListings: "6464",
        topicCount: 70,
        performerCount: 812,
        newestAdded: "28 December 2026",
        topTopics: [
          { name: "Brunette", slug: "brunette", count: "3747" },
          { name: "No slug" },
          null,
        ],
        topPerformers: [{ name: "Ada Stone", count: 12 }, { count: 3 }],
      },
    });
    expect(stats).toEqual({
      storedListings: 6464,
      topicCount: 70,
      performerCount: 812,
      newestAdded: "28 December 2026",
      topTopics: [{ name: "Brunette", slug: "brunette", count: 3747 }],
      topPerformers: [{ name: "Ada Stone", count: 12 }],
    });
    expect(initialHomeStats(null).storedListings).toBe(0);
    expect(initialHomeStats({}).topTopics).toEqual([]);
  });

  it("picks semantically related hubs and restricts links to populated targets when available", async () => {
    const { relatedTopicsFor, FALLBACK_CATEGORIES } = await import("./content.js");
    const amateurRelated = relatedTopicsFor("amateur", FALLBACK_CATEGORIES, null, 6);
    expect(amateurRelated.map((t) => t.slug)).toContain("homemade");
    expect(amateurRelated.map((t) => t.slug)).toContain("wife");
    expect(amateurRelated.map((t) => t.slug)).not.toContain("amateur");

    // When populated hubs exist, link equity flows exclusively to populated hubs.
    const populated = new Set(["amateur", "milf", "asian"]);
    const equity = relatedTopicsFor("amateur", FALLBACK_CATEGORIES, populated, 8);
    expect(equity.map((t) => t.slug)).toEqual(["milf", "asian"]);

    // When no populated set is supplied, fallback stays on clean general-audience hubs.
    const defaultRelated = relatedTopicsFor("", FALLBACK_CATEGORIES, new Set(), 8);
    expect(defaultRelated.map((t) => t.slug)).toContain("amateur");
    expect(defaultRelated.map((t) => t.slug)).not.toContain("big-cock");
  });
});
