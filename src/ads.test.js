// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  JUICYADS_POPUNDER_SRC,
  JUICYADS_POPUNDER_TAGS,
  loadPopunderAds,
  setPopunderTriggerTags,
} from "./ads.js";

const injected = () => [...document.querySelectorAll("script[data-juicyads-popunder]")];

describe("JuicyAds popunder loader", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    delete window.juicy_tags;
  });
  afterEach(() => vi.restoreAllMocks());

  it("keeps the network's snippet parameters byte for byte", () => {
    // A dropped character in `c=` silently kills the zone; this is the guard.
    expect(JUICYADS_POPUNDER_SRC).toBe(
      "https://js.juicyads.com/jp.php?c=447403u2r244u4r2p2f4z2c484&u=https%3A%2F%2Fwww.juicyads.rocks",
    );
  });

  it("publishes the v3.2P trigger list, exactly ['a','img']", () => {
    // The dashboard's inline tag is `var juicy_tags = ['a', 'img']`. Without it
    // the loader falls back to its default and stops popping; with extras the
    // popunder would hijack clicks on things like buttons and the search form.
    expect(JUICYADS_POPUNDER_TAGS).toEqual(["a", "img"]);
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

  it("injects the script into the body, once", () => {
    const first = loadPopunderAds({ enabled: true });
    const second = loadPopunderAds({ enabled: true });

    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(injected()).toHaveLength(1);
    expect(first.src).toBe(JUICYADS_POPUNDER_SRC);
    expect(first.async).toBe(true);
    expect(first.type).toBe("text/javascript");
    expect(first.parentElement).toBe(document.body);
  });

  it("does not load twice when the tag is already in the document", () => {
    // Simulates a page that already carries the network's own snippet, or a
    // remount that ran before this module saw it.
    const existing = document.createElement("script");
    existing.src = JUICYADS_POPUNDER_SRC;
    document.body.appendChild(existing);

    expect(loadPopunderAds({ enabled: true })).toBeNull();
    expect(document.querySelectorAll(`script[src="${JUICYADS_POPUNDER_SRC}"]`)).toHaveLength(1);
  });

  it("stays out of dev and test builds by default", () => {
    // vitest runs with PROD=false; the real deploy sets it to true.
    expect(loadPopunderAds()).toBeNull();
    expect(injected()).toHaveLength(0);
    // No global leaked into a build that never loads the ad.
    expect(window.juicy_tags).toBeUndefined();
  });

  it("can be switched off for an ad-free deploy", () => {
    expect(loadPopunderAds({ enabled: false })).toBeNull();
    expect(injected()).toHaveLength(0);
    expect(window.juicy_tags).toBeUndefined();
  });
});
