// JuicyAds PopUnders (v3.2P).
//
// The dashboard hands out two script tags, in this order:
//
//   <script type="text/javascript">
//     var juicy_tags = ['a', 'img'];
//   </script>
//   <script type="text/javascript"
//           src="https://js.juicyads.com/jp.php?c=447403u2r244u4r2p2f4z2c484&u=https%3A%2F%2Fwww.juicyads.rocks"></script>
//
// The first tag is not decoration: `juicy_tags` is the trigger list. It tells
// the loader which elements it may open a popunder from — here links (`a`) and
// images (`img`), i.e. every listing card and thumbnail on this site. The
// loader reads that global when it executes, so it has to exist *before* the
// external script runs; without it the zone falls back to its own default and
// the popunder stops firing. Setting `window.juicy_tags` from JavaScript is the
// same global as the inline tag, without an inline <script> that a CSP would
// have to allow.
//
// Neither tag goes into index.html. This is an adults-only site with a
// confirmation gate: the popunder must not fire for someone who has not
// confirmed they are 18+, nor for the visitor who clicks "I am under 18" and is
// sent away. So the app injects the loader the moment the gate is accepted
// (see the `ageOk` effect in App.jsx), and never before.
//
// Properties that matter:
//   * once per page load — a React re-render, StrictMode's double effect, or a
//     client-side route change must not add a second copy;
//   * production builds only — `npm run dev` and the test suite stay ad-free,
//     and `VITE_DISABLE_ADS=1 npm run build` gives you an ad-free deploy for
//     debugging without touching this file;
//   * in the body — that is where the network expects it, and where React is
//     already rendering, so no hydration or head-parsing surprises.

export const JUICYADS_POPUNDER_SRC =
  "https://js.juicyads.com/jp.php?c=447403u2r244u4r2p2f4z2c484&u=https%3A%2F%2Fwww.juicyads.rocks";

// Exactly the list from the v3.2P snippet: `var juicy_tags = ['a', 'img']`.
// Links and images trigger the popunder; anywhere else on the page is inert.
export const JUICYADS_POPUNDER_TAGS = Object.freeze(["a", "img"]);

// Marks the injected element so a second call can recognise it. A data
// attribute is used rather than the src selector because the URL contains
// characters (=, &, %, :) that make attribute selectors fragile to hand-edit.
const MARKER = "data-juicyads-popunder";

/**
 * Publish the trigger list the loader expects to find on `window`.
 * A fresh array each time: the network's script is free to mutate its copy
 * without touching this module's frozen constant.
 */
export function setPopunderTriggerTags({
  doc = typeof document === "undefined" ? null : document,
  tags = JUICYADS_POPUNDER_TAGS,
} = {}) {
  const view = doc?.defaultView || (typeof window === "undefined" ? null : window);
  if (!view) return null;
  view.juicy_tags = [...tags];
  return view.juicy_tags;
}

/**
 * Inject the JuicyAds popunder loader once, with its trigger list in place.
 *
 * @returns the created <script>, or null when nothing was added (already
 *          present, disabled, or no DOM to write to).
 */
export function loadPopunderAds({
  doc = typeof document === "undefined" ? null : document,
  enabled = import.meta.env.PROD && import.meta.env.VITE_DISABLE_ADS !== "1",
  src = JUICYADS_POPUNDER_SRC,
} = {}) {
  if (!enabled || !doc || !doc.body) return null;

  const alreadyThere =
    Boolean(doc.querySelector(`script[${MARKER}]`)) ||
    Array.from(doc.scripts || []).some((script) => script.src === src);
  if (alreadyThere) return null;

  // Order matters: the global has to be readable when the loader executes, so
  // it is set before the tag is appended. This is the first of the two tags in
  // the v3.2P snippet.
  setPopunderTriggerTags({ doc });

  const script = doc.createElement("script");
  script.type = "text/javascript";
  script.src = src;
  script.async = true;
  script.setAttribute(MARKER, "");
  doc.body.appendChild(script);
  return script;
}
