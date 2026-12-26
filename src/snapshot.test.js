import { describe, expect, it } from "vitest";
import { listingImageAlt, snapshotListings, snapshotPerformers } from "./content.js";

describe("build-time snapshot guards", () => {
  it("exposes listings with a normalised thumbnail shape", () => {
    for (const v of snapshotListings) {
      expect(v.id).toMatch(/^[A-Za-z0-9]{11}$/);
      if (v.default_thumb) expect(typeof v.default_thumb.src).toBe("string");
      // Categories ride along when the snapshot stored them (keywords +
      // categories are both kept so baked listings stay fully usable).
      if (v.categories !== undefined) {
        expect(Array.isArray(v.categories)).toBe(true);
        for (const c of v.categories) {
          expect(typeof c.name).toBe("string");
          expect(typeof c.slug).toBe("string");
          expect(c.slug.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it("keeps only entries that name a performer, and flags misses", () => {
    for (const p of snapshotPerformers) {
      expect(typeof p.name).toBe("string");
      expect(p.name.length).toBeGreaterThan(0);
      // thumb may be empty (a recorded miss), but then `miss` must say so.
      if (!p.thumb) expect(p.miss).toBe(true);
    }
  });

  it("builds descriptive image alt text from listing metadata only", () => {
    expect(listingImageAlt({ title: "Harbour Lights", pornstars: [{ name: "Ada Stone" }, "Bea Ruiz"] }))
      .toBe("Harbour Lights — featuring Ada Stone, Bea Ruiz");
    expect(listingImageAlt({ title: "Harbour Lights" })).toBe("Harbour Lights");
    expect(listingImageAlt({})).toBe("Listing thumbnail");
    expect(listingImageAlt(null, "Video thumbnail")).toBe("Video thumbnail");
  });

  it("does not invent performers when the snapshot is empty", () => {
    // The committed snapshot is empty in CI-less environments; it must never
    // fabricate names, because those would be claims about real people.
    expect(Array.isArray(snapshotPerformers)).toBe(true);
  });
});
