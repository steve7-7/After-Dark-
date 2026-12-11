// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  JUICYADS_FLOAT_SRC,
  JUICYADS_FLOAT_ZONE,
  JUICYADS_POPUNDER_SRC,
  JUICYADS_POPUNDER_TAGS,
  loadAds,
  loadFloatAd,
  loadPopunderAds,
  setFloatAdZone,
  setPopunderTriggerTags,
} from "./ads.js";

const popunders = () => [...document.querySelectorAll("script[data-juicyads-popunder]")];
const floats = () => [...document.querySelectorAll("script[data-juicyads-float]")];

describe("JuicyAds units", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    delete window.juicy_tags;
    delete window.juicy_adzone;
  });
  afterEach(() => vi.restoreAllMocks());

  describe("pinned snippet values", () => {
    it("keeps the PopUnders zone string byte for byte", () => {
      // A dropped character in `c=` silently kills the zone; this is the guard.
      expect(JUICYADS_POPUNDER_SRC).toBe(
        "https://js.juicyads.com/jp.php?c=447403u2r244u4r2p2f4z2c484&u=https%3A%2F%2Fwww.juicyads.rocks",
      );
      expect(JUICYADS_POPUNDER_TAGS).toEqual(["a", "img"]);
    });

    it("keeps the Float Ad zone id and loader exactly as issued", () => {
      // The panel issues the zone as a string, and jfc.js renders nothing
      // without it — `juicy_adzone` missing is the classic silent failure.
      expect(JUICYADS_FLOAT_ZONE).toBe("1139618");
      expect(JUICYADS_FLOAT_SRC).toBe("https://poweredby.jads.co/js/jfc.js");
    });
  });

  describe("popunder", () => {
    it("publishes the v3.2P trigger list, exactly ['a','img']", () => {
      // Without it the loader falls back to its default and stops popping; with
      // extras the popunder would hijack clicks on buttons and the search form.
      loadPopunderAds({ enabled: true });
      expect(window.juicy_tags).toEqual(["a", "img"]);
      expect(Array.isArray(window.juicy_tags)).toBe(true);
    });

    it("sets juicy_tags before the loader is appended, as the snippet's tag order does", () => {
      let tagsAtAppend;
      const append = document.body.appendChild.bind(document.body);
      vi.spyOn(document.body, "appendChild").mockImplementation((node) => {
        tagsAtAppend = window.juicy_tags;
        return append(node);
      });

      loadPopunderAds({ enabled: true });

      expect(tagsAtAppend).toEqual(["a", "img"]);
    });

    it("hands the loader its own copy, not the frozen constant", () => {
      setPopunderTriggerTags();
      window.juicy_tags.push("button"); // simulate the network's script mutating it
      expect(JUICYADS_POPUNDER_TAGS).toEqual(["a", "img"]);
    });

    it("injects into the body, once", () => {
      const first = loadPopunderAds({ enabled: true });
      const second = loadPopunderAds({ enabled: true });

      expect(first).not.toBeNull();
      expect(second).toBeNull();
      expect(popunders()).toHaveLength(1);
      expect(first.src).toBe(JUICYADS_POPUNDER_SRC);
      expect(first.async).toBe(true);
      expect(first.type).toBe("text/javascript");
      expect(first.parentElement).toBe(document.body);
    });

    it("does not load twice when the tag is already in the document", () => {
      const existing = document.createElement("script");
      existing.src = JUICYADS_POPUNDER_SRC;
      document.body.appendChild(existing);

      expect(loadPopunderAds({ enabled: true })).toBeNull();
      expect(document.querySelectorAll(`script[src="${JUICYADS_POPUNDER_SRC}"]`)).toHaveLength(1);
    });
  });

  describe("float ad", () => {
    it("sets juicy_adzone before jfc.js is appended", () => {
      let zoneAtAppend;
      const append = document.body.appendChild.bind(document.body);
      vi.spyOn(document.body, "appendChild").mockImplementation((node) => {
        zoneAtAppend = window.juicy_adzone;
        return append(node);
      });

      const script = loadFloatAd({ enabled: true });

      expect(zoneAtAppend).toBe("1139618");
      expect(script.charset).toBe("utf-8");
      expect(script.parentElement).toBe(document.body);
    });

    it("renders one float, not two, on repeated calls", () => {
      expect(loadFloatAd({ enabled: true })).not.toBeNull();
      expect(loadFloatAd({ enabled: true })).toBeNull();
      expect(floats()).toHaveLength(1);
    });

    it("does not load twice when the bare tag is already in the document", () => {
      const existing = document.createElement("script");
      existing.src = JUICYADS_FLOAT_SRC;
      document.body.appendChild(existing);

      expect(loadFloatAd({ enabled: true })).toBeNull();
      expect(document.querySelectorAll(`script[src="${JUICYADS_FLOAT_SRC}"]`)).toHaveLength(1);
    });

    it("publishes the zone id on demand", () => {
      expect(setFloatAdZone()).toBe("1139618");
      expect(window.juicy_adzone).toBe("1139618");
    });
  });

  describe("loadAds", () => {
    it("loads both units once, then nothing on a second call", () => {
      const first = loadAds({ enabled: true });
      const second = loadAds({ enabled: true });

      expect(first.popunder).not.toBeNull();
      expect(first.float).not.toBeNull();
      expect(second.popunder).toBeNull();
      expect(second.float).toBeNull();
      expect(popunders()).toHaveLength(1);
      expect(floats()).toHaveLength(1);
      expect(window.juicy_tags).toEqual(["a", "img"]);
      expect(window.juicy_adzone).toBe("1139618");
    });
  });

  describe("build flags", () => {
    it("stays out of dev and test builds by default", () => {
      // vitest runs with PROD=false; the real deploy sets it to true.
      const result = loadAds();
      expect(result.popunder).toBeNull();
      expect(result.float).toBeNull();
      expect(popunders()).toHaveLength(0);
      expect(floats()).toHaveLength(0);
      // No globals leaked into a build that never loads any ad.
      expect(window.juicy_tags).toBeUndefined();
      expect(window.juicy_adzone).toBeUndefined();
    });

    it("can be switched off for an ad-free deploy", () => {
      const result = loadAds({ enabled: false });
      expect(result.popunder).toBeNull();
      expect(result.float).toBeNull();
      expect(window.juicy_tags).toBeUndefined();
      expect(window.juicy_adzone).toBeUndefined();
    });
  });
});
