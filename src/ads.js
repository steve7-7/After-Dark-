// JuicyAds PopUnders (v3).
//
// The snippet JuicyAds gives you is meant to sit in the page body:
//
//   <script src="https://js.juicyads.com/jp.php?c=447403u2r244u4r2p2f4z2c484&u=..."></script>
//
// It cannot go straight into index.html here. This is an adults-only site with
// a confirmation gate, and the popunder must not fire for someone who has not
// confirmed they are 18+ — nor for the visitor who clicks "I am under 18" and
// is sent away. So the script is injected from the app, the moment the gate is
// accepted (see the `ageOk` effect in App.jsx), and never before.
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

// Marks the injected element so a second call can recognise it. A data
// attribute is used rather than the src selector because the URL contains
// characters (=, &, %, :) that make attribute selectors fragile to hand-edit.
const MARKER = "data-juicyads-popunder";

/**
 * Inject the JuicyAds popunder script once.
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

  const script = doc.createElement("script");
  script.type = "text/javascript";
  script.src = src;
  script.async = true;
  script.setAttribute(MARKER, "");
  doc.body.appendChild(script);
  return script;
}
