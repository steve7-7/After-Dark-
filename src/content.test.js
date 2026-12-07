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
