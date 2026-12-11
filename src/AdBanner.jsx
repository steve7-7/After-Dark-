// JuicyAds display banners (v3.0): zone 1139619 (300x100) and 1139624 (632x190).
//
// Unlike the popunder and the float, these units are *slots*: the snippet
// carries the element the network fills in place —
//
//   <ins id="1139619" data-width="300" data-height="100"></ins>
//   <ins id="1139624" data-width="632" data-height="190"></ins>
//
// — and one shared loader (`jads.js`) paints every queued zone into its matching
// <ins>. So the slot cannot be injected from a bare loader call: the element has
// to exist first. This component renders it with the exact id and data-*
// attributes, then queues the bid from an effect, which runs after React has
// committed the element. Queue first and the loader has nothing to fill.
//
// Both slots are mounted once in the app shell and left mounted, so the network
// keeps ownership of those subtrees: re-creating an <ins> on every route change
// would throw away the creative rendered into it.
//
// A slot with `minViewport` only renders — and only bids — when the viewport is
// wide enough. A 632px creative on a 360px phone would overflow the layout, and
// bidding for a slot that cannot be shown wastes the impression.
//
// `enabled` is false in dev/test builds and before the age gate is accepted, and
// then nothing is rendered at all — no empty holes in the layout.

import { useEffect, useState } from "react";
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

  useEffect(() => {
    if (show) loadDisplayAd({ zone });
  }, [show, zone]);

  if (!show) return null;

  return (
    <div className={`ad-banner ad-banner-${slot}`} aria-label="Advertisement">
      <ins id={String(zone)} data-width={width} data-height={height} />
    </div>
  );
}
