import { describe, expect, it } from "vitest";
import { PRODUCTION, productionOf, matchesProduction, productionBreakdown } from "./production.js";

// Rows copied from a live /video/search/?fields=categories reply.
const homemade = { id: "sW642fTGp2u", title: "Dangerous Intercourse", categories: [{ slug: "homemade" }, { slug: "teens" }] };
const pro = { id: "GpXZopNwvHj", title: "I Got Knocked Up", categories: [{ slug: "teens" }, { slug: "pornstar" }] };
const amateurKeyword = { id: "gATTylevf6g", title: "abg", categories: [{ slug: "uncategorized" }], keywords: "indonesia, amateur" };
const uncategorised = { id: "bare00000", title: "no categories", categories: [] };
const noTags = { id: "plain00000", title: "plain", categories: [{ slug: "asian" }, { slug: "milf" }] };

describe("productionOf", () => {
  it("reads the provider's Homemade tag", () => {
    expect(productionOf(homemade)).toBe(PRODUCTION.HOMEMADE);
  });

  it("treats a Pornstar credit as professional", () => {
    expect(productionOf(pro)).toBe(PRODUCTION.PROFESSIONAL);
  });

  it("uses the keyword list when categories carry no production tag", () => {
    expect(productionOf(amateurKeyword)).toBe(PRODUCTION.HOMEMADE);
  });

  it("never claims professional by default", () => {
    expect(productionOf(noTags)).toBe("unknown");
    expect(productionOf(uncategorised)).toBe("unknown");
  });

  it("prefers Homemade when a row somehow carries both tags", () => {
    expect(productionOf({ categories: [{ slug: "pornstar" }, { slug: "homemade" }] }))
      .toBe(PRODUCTION.HOMEMADE);
  });

  it("survives missing or malformed rows", () => {
    expect(productionOf(null)).toBe("unknown");
    expect(productionOf({})).toBe("unknown");
    expect(productionOf({ categories: [null, undefined, {}] })).toBe("unknown");
  });
});

describe("matchesProduction", () => {
  const rows = [homemade, pro, amateurKeyword, noTags];

  it("lets everything through on 'all'", () => {
    expect(rows.filter((v) => matchesProduction(v, PRODUCTION.ALL))).toHaveLength(4);
    expect(rows.filter((v) => matchesProduction(v, undefined))).toHaveLength(4);
  });

  it("selects only matching rows otherwise", () => {
    expect(rows.filter((v) => matchesProduction(v, PRODUCTION.HOMEMADE)).map((v) => v.id))
      .toEqual(["sW642fTGp2u", "gATTylevf6g"]);
    expect(rows.filter((v) => matchesProduction(v, PRODUCTION.PROFESSIONAL)).map((v) => v.id))
      .toEqual(["GpXZopNwvHj"]);
  });

  it("excludes unclassified rows unless 'all' is selected", () => {
    expect(matchesProduction(noTags, PRODUCTION.PROFESSIONAL)).toBe(false);
    expect(matchesProduction(noTags, PRODUCTION.HOMEMADE)).toBe(false);
    expect(matchesProduction(noTags, PRODUCTION.ALL)).toBe(true);
  });
});

describe("productionBreakdown", () => {
  it("counts each group, including unknown", () => {
    expect(productionBreakdown([homemade, pro, amateurKeyword, noTags]))
      .toEqual({ professional: 1, homemade: 2, unknown: 1 });
  });

  it("handles an empty page", () => {
    expect(productionBreakdown([])).toEqual({ professional: 0, homemade: 0, unknown: 0 });
  });
});
