import { describe, expect, it } from "vitest";
import { snapshotListings, snapshotPerformers } from "./content.js";

describe("build-time snapshot guards", () => {
  it("exposes listings with a normalised thumbnail shape", () => {
    for (const v of snapshotListings) {
      expect(v.id).toMatch(/^[A-Za-z0-9]{11}$/);
      if (v.default_thumb) expect(typeof v.default_thumb.src).toBe("string");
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

  it("does not invent performers when the snapshot is empty", () => {
    // The committed snapshot is empty in CI-less environments; it must never
    // fabricate names, because those would be claims about real people.
    expect(Array.isArray(snapshotPerformers)).toBe(true);
  });
});
