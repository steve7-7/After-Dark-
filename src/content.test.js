import { describe, expect, it } from "vitest";
import { FALLBACK_CATEGORIES, groupTopicsByLetter } from "./content.js";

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

  it("escapes nothing into raw HTML by accident", async () => {
    const { topicCopy } = await import("./content.js");
    const copy = topicCopy({ name: 'Quote"<script>', count: 3 });
    // The generator escapes these; the copy layer must pass them through intact.
    expect(copy.intro).toContain('<script>');
  });
});
