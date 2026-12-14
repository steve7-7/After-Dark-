// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  JUICYADS_DISPLAY_SIZE,
  JUICYADS_DISPLAY_SRC,
  JUICYADS_DISPLAY_ZONE,
  JUICYADS_LEADERBOARD_SIZE,
  JUICYADS_LEADERBOARD_ZONE,
  JUICYADS_SLOTS,
  JUICYADS_POPUNDER_SRC,
  loadAds,
  loadDisplayAd,
  loadPopunderAds,
  setDisplayAdQueue,
} from "./ads.js";

const popunders = () => [...document.querySelectorAll("script[data-juicyads-popunder]")];
const displays = () => [...document.querySelectorAll("script[data-juicyads-display]")];

describe("JuicyAds units", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    delete window.juicy_tags;
    delete window.adsbyjuicy;
  });
  afterEach(() => vi.restoreAllMocks());

  describe("pinned snippet values", () => {
    it("keeps the PopUnders zone string byte for byte", () => {
      // A dropped character in `c=` silently kills the zone; this is the guard.
      expect(JUICYADS_POPUNDER_SRC).toBe(
        "https://js.juicyads.com/jp.php?c=447403u2r244u4r2p2f4z2c484&u=https%3A%2F%2Fwww.juicyads.rocks",
      );
    });

    it("keeps both display zones, the shared loader and both slot sizes exactly as issued", () => {
      // The <ins> id and the queued adzone have to agree, and the loader looks
      // each slot up by that id.
      expect(JUICYADS_DISPLAY_ZONE).toBe(1139619);
      expect(JUICYADS_DISPLAY_SIZE).toEqual({ width: "300", height: "100" });
      expect(JUICYADS_LEADERBOARD_ZONE).toBe(1139624);
      expect(JUICYADS_LEADERBOARD_SIZE).toEqual({ width: "632", height: "190" });
      expect(JUICYADS_DISPLAY_SRC).toBe("https://poweredby.jads.co/js/jads.js");
      expect(JUICYADS_SLOTS.leaderboard).toEqual({
        zone: 1139624, width: "632", height: "190", minViewport: 760,
      });
    });


  });

  describe("popunder", () => {
    it("injects the v3 script at the start of the body, once", () => {
      const root = document.createElement("div");
      document.body.appendChild(root);
      const first = loadPopunderAds({ enabled: true });
      const second = loadPopunderAds({ enabled: true });

      expect(first).not.toBeNull();
      expect(second).toBeNull();
      expect(popunders()).toHaveLength(1);
      expect(first.src).toBe(JUICYADS_POPUNDER_SRC);
      expect(first.async).toBe(false);
      expect(document.body.firstChild).toBe(first);
      // No trigger list: an absent window.juicy_tags is what lets the loader
      // pop on a click anywhere on the page; an array would restrict it to
      // those tags. No inline config script is added alongside the loader.
      expect(window.juicy_tags).toBeUndefined();
      expect(document.body.querySelectorAll("script")).toHaveLength(1);
      expect(first.type).toBe("text/javascript");
      expect(first.parentElement).toBe(document.body);
    });

    it("clears a stray trigger list so the popunder stays armed for any click", () => {
      // jp.php restricts pops to clicks on window.juicy_tags when it is an
      // array (the dashboard's v3.2P snippet sets ["a", "img"]). Nothing here
      // may leave one behind: absent means any click on page content pops.
      window.juicy_tags = ["a", "img"];
      const script = loadPopunderAds({ enabled: true });

      expect(script).not.toBeNull();
      expect(window.juicy_tags).toBeUndefined();
      expect(popunders()).toHaveLength(1);
    });

    it("does not load twice when the tag is already in the document", () => {
      const existing = document.createElement("script");
      existing.src = JUICYADS_POPUNDER_SRC;
      document.body.appendChild(existing);

      expect(loadPopunderAds({ enabled: true })).toBeNull();
      expect(document.querySelectorAll(`script[src="${JUICYADS_POPUNDER_SRC}"]`)).toHaveLength(1);
    });
  });

  describe("display banner", () => {
    it("queues the adzone before jads.js is appended", () => {
      let queueAtAppend;
      const append = document.body.appendChild.bind(document.body);
      vi.spyOn(document.body, "appendChild").mockImplementation((node) => {
        queueAtAppend = window.adsbyjuicy;
        return append(node);
      });

      const script = loadDisplayAd({ enabled: true });

      // The v3.0 snippet pushes {'adzone': 1139619} before the loader runs.
      expect(queueAtAppend).toEqual([{ adzone: 1139619 }]);
      expect(script.getAttribute("data-cfasync")).toBe("false");
      expect(script.async).toBe(true);
      expect(script.parentElement).toBe(document.body);
    });

    it("loads once and queues one bid, not two", () => {
      expect(loadDisplayAd({ enabled: true })).not.toBeNull();
      expect(loadDisplayAd({ enabled: true })).toBeNull();
      expect(displays()).toHaveLength(1);
      expect(window.adsbyjuicy).toEqual([{ adzone: 1139619 }]);
    });

    it("does not add a second loader when the bare tag is already in the document", () => {
      const existing = document.createElement("script");
      existing.src = JUICYADS_DISPLAY_SRC;
      document.body.appendChild(existing);

      // The bid is still queued — a hand-pasted loader is a loader.
      expect(loadDisplayAd({ enabled: true })).toBeNull();
      expect(document.querySelectorAll(`script[src="${JUICYADS_DISPLAY_SRC}"]`)).toHaveLength(1);
      expect(window.adsbyjuicy).toEqual([{ adzone: 1139619 }]);
    });

    it("appends to a queue that already exists", () => {
      window.adsbyjuicy = [{ adzone: 999 }];
      setDisplayAdQueue();
      expect(window.adsbyjuicy).toEqual([{ adzone: 999 }, { adzone: 1139619 }]);
    });

    it("shares one loader between both slots, one bid each", () => {
      loadDisplayAd({ enabled: true, zone: JUICYADS_DISPLAY_ZONE });
      const second = loadDisplayAd({ enabled: true, zone: JUICYADS_LEADERBOARD_ZONE });

      // Second call has nothing to inject, but its slot is still queued.
      expect(second).toBeNull();
      expect(displays()).toHaveLength(1);
      expect(window.adsbyjuicy).toEqual([{ adzone: 1139619 }, { adzone: 1139624 }]);
    });

    it("re-runs the loader for a slot that appeared after the queue was drained", () => {
      // First slot: the loader is injected and runs.
      expect(loadDisplayAd({ enabled: true, zone: JUICYADS_DISPLAY_ZONE })).not.toBeNull();
      // jads.js leaves this behind after `Fe()` drains the queue.
      window.adsbyjuicy.adsbyjuicy = { loaded: true };

      // A slot that mounts later (window widened past 760px) with its <ins> in
      // the DOM: the drained queue means nothing would ever paint it.
      const late = document.createElement("ins");
      late.id = String(JUICYADS_LEADERBOARD_ZONE);
      document.body.appendChild(late);

      expect(loadDisplayAd({ enabled: true, zone: JUICYADS_LEADERBOARD_ZONE })).not.toBeNull();
      expect(displays()).toHaveLength(2);
      expect(late.getAttribute("data-juicy-retry")).toBe("1");
    });

    it("retries a late slot once, not on every render", () => {
      loadDisplayAd({ enabled: true, zone: JUICYADS_DISPLAY_ZONE });
      window.adsbyjuicy.adsbyjuicy = { loaded: true };
      const late = document.createElement("ins");
      late.id = String(JUICYADS_LEADERBOARD_ZONE);
      document.body.appendChild(late);

      loadDisplayAd({ enabled: true, zone: JUICYADS_LEADERBOARD_ZONE });
      expect(loadDisplayAd({ enabled: true, zone: JUICYADS_LEADERBOARD_ZONE })).toBeNull();
      expect(displays()).toHaveLength(2);
    });

    it("does not re-run the loader for a slot the network already painted", () => {
      loadDisplayAd({ enabled: true, zone: JUICYADS_DISPLAY_ZONE });
      window.adsbyjuicy.adsbyjuicy = { loaded: true };
      // Painted slots lose their <ins>: jads.js replaces it with an iframe.
      expect(document.getElementById(String(JUICYADS_DISPLAY_ZONE))).toBeNull();

      expect(loadDisplayAd({ enabled: true, zone: JUICYADS_DISPLAY_ZONE })).toBeNull();
      expect(displays()).toHaveLength(1);
    });

    it("never queues the same zone twice, however often the slot remounts", () => {
      loadDisplayAd({ enabled: true, zone: JUICYADS_DISPLAY_ZONE });
      loadDisplayAd({ enabled: true, zone: JUICYADS_DISPLAY_ZONE });
      loadDisplayAd({ enabled: true, zone: JUICYADS_DISPLAY_ZONE });

      expect(window.adsbyjuicy).toEqual([{ adzone: 1139619 }]);
    });
  });

  describe("loadAds", () => {
    it("loads the popunder once without injecting a float", () => {
      const first = loadAds({ enabled: true });
      const second = loadAds({ enabled: true });

      expect(first.popunder).not.toBeNull();
      expect(second.popunder).toBeNull();
      expect(popunders()).toHaveLength(1);
      expect(document.querySelector('script[src="https://poweredby.jads.co/js/jfc.js"]')).toBeNull();
      expect(window.juicy_tags).toBeUndefined();
    });
  });

  describe("build flags", () => {
    it("stays out of dev and test builds by default", () => {
      // vitest runs with PROD=false; the real deploy sets it to true.
      const result = loadAds();
      expect(result.popunder).toBeNull();
      expect(popunders()).toHaveLength(0);
      // No globals leaked into a build that never loads any ad.
      expect(window.juicy_tags).toBeUndefined();
    });

    it("can be switched off for an ad-free deploy", () => {
      const result = loadAds({ enabled: false });
      expect(result.popunder).toBeNull();
      expect(window.juicy_tags).toBeUndefined();
      expect(window.adsbyjuicy).toBeUndefined();
      expect(loadDisplayAd()).toBeNull();
      expect(displays()).toHaveLength(0);
    });
  });
});
