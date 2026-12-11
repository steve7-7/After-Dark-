// JuicyAds ad units.
//
// Two zones are wired here, both handed out by the JuicyAds dashboard and both
// meant to sit in the page body:
//
//   PopUnders (v3.2P)
//     <script>var juicy_tags = ['a', 'img'];</script>
//     <script src="https://js.juicyads.com/jp.php?c=447403u2r244u4r2p2f4z2c484&u=https%3A%2F%2Fwww.juicyads.rocks"></script>
//
//   Float Ad
//     <script>juicy_adzone = '1139618';</script>
//     <script src="https://poweredby.jads.co/js/jfc.js" charset="utf-8"></script>
//
//   Display banners (v3.0), slots plus one shared loader
//     <ins id="1139619" data-width="300" data-height="100"></ins>
//     <ins id="1139624" data-width="632" data-height="190"></ins>
//     <script src="https://poweredby.jads.co/js/jads.js"></script>
//     <script>(adsbyjuicy = window.adsbyjuicy || []).push({'adzone': 1139619});</script>
//     <script>(adsbyjuicy = window.adsbyjuicy || []).push({'adzone': 1139624});</script>
//
// In both pairs the first tag is configuration, not decoration. The loaders read
// their settings when they execute, so the global has to be assigned *before*
// the external script is appended:
//
//   juicy_tags    the click targets that may open a popunder — links and
//                 images, i.e. every listing card and thumbnail. Missing it and
//                 the zone falls back to its own default and stops popping.
//   juicy_adzone  which float zone to draw. Missing it and jfc.js has nothing
//                 to render.
//
// Assigning those as window properties is the same thing as the inline tags,
// without inline <script>s that a CSP would have to allow.
//
// None of this goes into index.html. This is an adults-only site with a
// confirmation gate: no ad may fire for someone who has not confirmed they are
// 18+, nor for the visitor who clicks "I am under 18" and is sent away. The app
// loads these the moment the gate is accepted (see the `ageOk` effect in
// App.jsx) and never before.
//
// Properties that matter for every unit:
//   * once per page load — a React re-render, StrictMode's double effect, or a
//     client-side route change must not add a second copy (double-loading a
//     zone is a violation with most networks, and draws two floats);
//   * production builds only — `npm run dev` and the test suite stay ad-free,
//     and `VITE_DISABLE_ADS=1 npm run build` gives an ad-free deploy for
//     debugging without touching this file;
//   * in the body — that is where the network expects it, and where React is
//     already rendering, so no hydration or head-parsing surprises.

/** PopUnders: loader and its trigger list. */
export const JUICYADS_POPUNDER_SRC =
  "https://js.juicyads.com/jp.php?c=447403u2r244u4r2p2f4z2c484&u=https%3A%2F%2Fwww.juicyads.rocks";
export const JUICYADS_POPUNDER_TAGS = Object.freeze(["a", "img"]);

/** Float Ad: loader and its zone id (a string, exactly as the panel issues it). */
export const JUICYADS_FLOAT_SRC = "https://poweredby.jads.co/js/jfc.js";
export const JUICYADS_FLOAT_ZONE = "1139618";

/** Display banners: one shared loader, one queue entry per slot. Zone ids are
 * numbers, as the panel's queue push sends them. */
export const JUICYADS_DISPLAY_SRC = "https://poweredby.jads.co/js/jads.js";
export const JUICYADS_DISPLAY_ZONE = 1139619;
export const JUICYADS_DISPLAY_SIZE = Object.freeze({ width: "300", height: "100" });
export const JUICYADS_LEADERBOARD_ZONE = 1139624;
export const JUICYADS_LEADERBOARD_SIZE = Object.freeze({ width: "632", height: "190" });

// Slot presets. `minViewport` keeps a slot off small screens: a 632px wide
// creative on a 360px phone either overflows the layout or gets clipped, and
// bidding for a slot that cannot be shown wastes the impression.
export const JUICYADS_SLOTS = Object.freeze({
  banner: Object.freeze({ zone: JUICYADS_DISPLAY_ZONE, width: "300", height: "100", minViewport: 0 }),
  leaderboard: Object.freeze({ zone: JUICYADS_LEADERBOARD_ZONE, width: "632", height: "190", minViewport: 760 }),
});

// Marks the injected elements so a second call can recognise them. Data
// attributes are used rather than src selectors because the URLs contain
// characters (=, &, %, :) that make attribute selectors fragile to hand-edit.
const POPUNDER_MARKER = "data-juicyads-popunder";
const FLOAT_MARKER = "data-juicyads-float";
const DISPLAY_MARKER = "data-juicyads-display";

export const adsEnabled = () =>
  import.meta.env.PROD && import.meta.env.VITE_DISABLE_ADS !== "1";

const windowOf = (doc) => doc?.defaultView || (typeof window === "undefined" ? null : window);

/** Publish the popunder trigger list. A fresh array each time, so the network's
 * script can mutate its own copy without touching the frozen constant. */
export function setPopunderTriggerTags({
  doc = typeof document === "undefined" ? null : document,
  tags = JUICYADS_POPUNDER_TAGS,
} = {}) {
  const view = windowOf(doc);
  if (!view) return null;
  view.juicy_tags = [...tags];
  return view.juicy_tags;
}

/**
 * Publish the float zone id.
 *
 * `juicy_adzone` is what jfc.js uses to build the ad request. It also tests
 * `adzone >= 678266` (the old global name) inside its mobile branch — on a phone
 * that expression throws `ReferenceError: adzone is not defined` before anything
 * renders, which kills the float on mobile only. Publishing both names is the
 * documented value under the name their code actually reads.
 */
export function setFloatAdZone({
  doc = typeof document === "undefined" ? null : document,
  zone = JUICYADS_FLOAT_ZONE,
} = {}) {
  const view = windowOf(doc);
  if (!view) return null;
  view.juicy_adzone = zone;
  view.adzone = zone;
  return view.juicy_adzone;
}

// One unit is already on the page if its marker is present (we put it there) or
// a bare tag with the same src was hand-added (someone pasted the snippet).
const alreadyInjected = (doc, { src, marker }) =>
  Boolean(doc.querySelector(`script[${marker}]`)) ||
  Array.from(doc.scripts || []).some((script) => script.src === src);

function injectScript(doc, { src, marker, charset, dataCfasync }) {
  const script = doc.createElement("script");
  script.type = "text/javascript";
  script.src = src;
  if (charset) script.charset = charset;
  // The panel's display tag carries data-cfasync="false"; kept so the loader is
  // not deferred by Cloudflare Rocket Loader when the domain sits behind it.
  if (dataCfasync) script.setAttribute("data-cfasync", "false");
  script.async = true;
  script.setAttribute(marker, "");
  doc.body.appendChild(script);
  return script;
}

/**
 * Inject the JuicyAds popunder loader once, with its trigger list in place.
 * @returns the created <script>, or null when nothing was added.
 */
export function loadPopunderAds({
  doc = typeof document === "undefined" ? null : document,
  enabled = adsEnabled(),
  src = JUICYADS_POPUNDER_SRC,
} = {}) {
  if (!enabled || !doc || !doc.body) return null;
  if (alreadyInjected(doc, { src, marker: POPUNDER_MARKER })) return null;

  // Order matters: the global has to be readable when the loader executes, so
  // it is set before the tag is appended. This mirrors the snippet's tag order.
  setPopunderTriggerTags({ doc });
  return injectScript(doc, { src, marker: POPUNDER_MARKER });
}

/**
 * Inject the float-ad loader once, with its zone id in place.
 * @returns the created <script>, or null when nothing was added.
 */
export function loadFloatAd({
  doc = typeof document === "undefined" ? null : document,
  enabled = adsEnabled(),
  src = JUICYADS_FLOAT_SRC,
} = {}) {
  if (!enabled || !doc || !doc.body) return null;
  if (alreadyInjected(doc, { src, marker: FLOAT_MARKER })) return null;

  setFloatAdZone({ doc });
  // `charset` is in the panel's snippet; carried over so the file is decoded
  // the same way it would be with the tag pasted by hand.
  return injectScript(doc, { src, marker: FLOAT_MARKER, charset: "utf-8" });
}

/**
 * Queue a display slot for the loader to render.
 * The v3.0 snippet does this inline: `(adsbyjuicy = window.adsbyjuicy || [])
 * .push({'adzone': 1139619})`. Same global, same payload.
 *
 * One entry per zone, ever: both banners share a single loader, and a React
 * re-render or StrictMode's double effect must not queue a second bid — that
 * would double the impressions on a slot we only have one of.
 */
export function setDisplayAdQueue({
  doc = typeof document === "undefined" ? null : document,
  zone = JUICYADS_DISPLAY_ZONE,
} = {}) {
  const view = windowOf(doc);
  if (!view) return null;
  view.adsbyjuicy = view.adsbyjuicy || [];
  const queued = view.adsbyjuicy.some((bid) => bid && bid.adzone === zone);
  if (!queued) view.adsbyjuicy.push({ adzone: zone });
  return view.adsbyjuicy;
}

/**
 * Queue one display slot and make sure the shared loader is on the page.
 *
 * The bid is for a specific slot: `<ins id="1139619">` (or `1139624`) has to be
 * in the DOM — the AdBanner component renders it — or the loader has nothing to
 * fill. That is why this unit is not part of loadAds(): it belongs to the
 * component that owns the slot, and it must run after that slot exists.
 *
 * `jads.js` is loaded once for every slot: the first call injects it, the second
 * adds its bid to the same queue.
 *
 * The catch is that the loader drains that queue exactly once, when it executes
 * — `Fe()` in jads.js walks `window.adsbyjuicy`, paints each slot and never
 * looks at the queue again (there is no push hook). A slot that only appears
 * afterwards — the leaderboard once the window is widened past 760px, or a slot
 * React remounts — would be queued and silently ignored. So when the loader has
 * already run and this zone's <ins> is still sitting there unpainted, it is
 * called again; jads.js is re-runnable (its `a.loaded` guard is never set) and
 * skips zones whose <ins> it has already replaced with an iframe.
 *
 * @returns the created <script>, or null when nothing was injected.
 */
export function loadDisplayAd({
  doc = typeof document === "undefined" ? null : document,
  enabled = adsEnabled(),
  src = JUICYADS_DISPLAY_SRC,
  zone = JUICYADS_DISPLAY_ZONE,
} = {}) {
  if (!enabled || !doc || !doc.body) return null;

  // Queue first, unconditionally: with a shared loader the queue is the only
  // thing that distinguishes a second slot from a duplicate call.
  setDisplayAdQueue({ doc, zone });

  if (!alreadyInjected(doc, { src, marker: DISPLAY_MARKER })) {
    return injectScript(doc, { src, marker: DISPLAY_MARKER, dataCfasync: true });
  }

  // Already injected. Has it run, and is our slot still waiting?
  const view = windowOf(doc);
  const consumed = Boolean(view?.adsbyjuicy?.adsbyjuicy?.loaded);
  const slot = doc.getElementById(String(zone));
  if (!consumed || !slot) return null;
  // One retry per slot element: if the re-run could not paint it, stop rather
  // than inject the loader on every render.
  if (slot.getAttribute("data-juicy-retry") === "1") return null;
  slot.setAttribute("data-juicy-retry", "1");

  return injectScript(doc, { src, marker: DISPLAY_MARKER, dataCfasync: true });
}

/**
 * Load the page-level units: popunder and float. Called once from App.jsx when
 * the age gate is accepted; a new page-level zone is added here, not at the call
 * site. Slot-bound units (the display banner) load from their own component.
 * @returns the scripts that were created, by unit name (null for a no-op).
 */
export function loadAds(options = {}) {
  return {
    popunder: loadPopunderAds(options),
    float: loadFloatAd(options),
  };
}
