// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { JUICYADS_POPUNDER_SRC, loadPopunderAds } from "./ads.js";

const injected = () => [...document.querySelectorAll("script[data-juicyads-popunder]")];

describe("JuicyAds popunder loader", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
  });

  it("keeps the network's snippet parameters byte for byte", () => {
    // A dropped character in `c=` silently kills the zone; this is the guard.
    expect(JUICYADS_POPUNDER_SRC).toBe(
      "https://js.juicyads.com/jp.php?c=447403u2r244u4r2p2f4z2c484&u=https%3A%2F%2Fwww.juicyads.rocks",
    );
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
  });

  it("can be switched off for an ad-free deploy", () => {
    expect(loadPopunderAds({ enabled: false })).toBeNull();
    expect(injected()).toHaveLength(0);
  });
});
