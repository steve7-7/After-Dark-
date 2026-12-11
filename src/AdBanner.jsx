// JuicyAds display banner (v3.0), zone 1139619, 300x100.
//
// Unlike the popunder and the float, this unit is a *slot*: the snippet carries
// an element the network fills in place —
//
//   <ins id="1139619" data-width="300" data-height="100"></ins>
//
// — so it cannot be injected from a bare loader call. The <ins> is rendered here
// with the exact id and data-* attributes, and the loader is queued from an
// effect, which runs after React has committed the slot to the DOM. Queue first
// and the loader has nothing to fill.
//
// The component is mounted once in the app shell (below the header) and left
// mounted, so the network keeps ownership of that subtree: re-creating the <ins>
// on every route change would throw away the rendered creative.
//
// `enabled` is false in dev/test builds and before the age gate is accepted, and
// then nothing is rendered at all — no empty 300x100 hole in the layout.

import { useEffect } from "react";
import {
  JUICYADS_DISPLAY_SIZE,
  JUICYADS_DISPLAY_ZONE,
  adsEnabled,
  loadDisplayAd,
} from "./ads.js";

export default function AdBanner({ enabled = adsEnabled() }) {
  useEffect(() => {
    if (enabled) loadDisplayAd();
  }, [enabled]);

  if (!enabled) return null;

  return (
    <div className="ad-banner" aria-label="Advertisement">
      <ins
        id={String(JUICYADS_DISPLAY_ZONE)}
        data-width={JUICYADS_DISPLAY_SIZE.width}
        data-height={JUICYADS_DISPLAY_SIZE.height}
      />
    </div>
  );
}
