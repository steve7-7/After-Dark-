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
