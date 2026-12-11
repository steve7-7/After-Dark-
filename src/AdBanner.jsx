// JuicyAds display banners (v3.0): zone 1139619 (300x100) and 1139624 (632x190).
//
// Unlike the popunder and the float, these units are *slots*: the snippet
// carries the element the network fills in place —
//
//   <ins id="1139619" data-width="300" data-height="100"></ins>
//   <ins id="1139624" data-width="632" data-height="190"></ins>
//
// — and one shared loader (`jads.js`) paints every queued zone into its matching
// <ins>. Two things follow from how that loader behaves:
//
// 1. The slot must exist before the loader drains the queue. The <ins> is
//    therefore created in an effect (after React commits) and the bid is queued
//    straight after it.
// 2. The loader *removes* the <ins> as it paints — it swaps the element for the
//    iframe it built. If React owned that node, React's tree would still point
//    at an element the network deleted, and the next render could throw
//    `NotFoundError` or resurrect a stale slot. So the <ins> is created
//    imperatively inside a container React never diffs into: React owns the empty
//    <div>, the network owns everything inside it.
//
// A slot with `minViewport` only renders — and only bids — when the viewport is
// wide enough. A 632px creative on a 360px phone would overflow the layout or be
// clipped, and bidding for a slot that cannot be shown wastes the impression.
// `loadDisplayAd()` handles the late case (window widened afterwards) by calling
// the loader again for the slot that is still waiting.

import { useEffect, useRef, useState } from "react";
import { JUICYADS_SLOTS, adsEnabled, loadDisplayAd } from "./ads.js";

function useMinViewport(px) {
  const measurable =
    px > 0 && typeof window !== "undefined" && typeof window.matchMedia === "function";
  // Seed from the query itself, not from innerWidth: seeding with a guess would
  // fire one bid on a slot the viewport cannot show before the effect corrects it.
  const [fits, setFits] = useState(() =>
    !measurable || window.matchMedia(`(min-width:${px}px)`).matches,
  );

  useEffect(() => {
    if (!measurable) return;
    const query = window.matchMedia(`(min-width:${px}px)`);
    const update = () => setFits(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, [px, measurable]);

  return fits;
}

export default function AdBanner({ slot = "banner", enabled = adsEnabled() }) {
  const { zone, width, height, minViewport } = JUICYADS_SLOTS[slot] || JUICYADS_SLOTS.banner;
  const fits = useMinViewport(minViewport);
  const show = enabled && fits;
  const host = useRef(null);

  useEffect(() => {
    if (!show || !host.current) return undefined;

    const ins = document.createElement("ins");
    ins.id = String(zone);
    ins.setAttribute("data-width", width);
    ins.setAttribute("data-height", height);
    // replaceChildren, not appendChild: on a remount this must not leave a
    // second slot with the same id, which the loader would pick at random.
    host.current.replaceChildren(ins);

    loadDisplayAd({ zone });

    return () => host.current?.replaceChildren();
  }, [show, zone, width, height]);

  if (!show) return null;

  return <div className={`ad-banner ad-banner-${slot}`} aria-label="Advertisement" ref={host} />;
}
