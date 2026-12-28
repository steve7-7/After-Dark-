// Site-ownership verification tags checked by third parties on the *live*
// homepage: JuicyAds (publisher account) and Google Search Console.
//
// Both services fetch the deployed page and look for their tag inside <head>.
// They never run JavaScript, so the tag has to exist in the static HTML that
// GitHub Pages serves — not in a React component (React writes into <body>, and
// a <meta> element rendered there is ignored by every verifier).
//
// Single source of truth: index.html carries the tags for Vite's build,
// page-shell.mjs adds them to every generated page, and prerender-shell.mjs
// re-checks dist/index.html after the build so a future refactor cannot quietly
// drop them from the deployed site.

const escapeAttr = (value = "") =>
  String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export const VERIFICATION_TAGS = Object.freeze([
  Object.freeze({
    name: "juicyads-site-verification",
    content: "c4e7addbf90c41eb45ca8dd02207db34",
    service: "JuicyAds publisher verification",
  }),
  Object.freeze({
    name: "google-site-verification",
    content: "0_cko3izuhuWqNHJ2touhJTuXeoA2Kuxtbe4A8vXIwc",
    service: "Google Search Console",
  }),
]);

/** The tags as HTML strings, ready to concatenate into a <head>. */
export const verificationMetaTags = () =>
  VERIFICATION_TAGS.map(
    ({ name, content }) => `<meta name="${name}" content="${escapeAttr(content)}">`,
  );

// Tolerance for hand-edited HTML: attribute order, quote style, self-closing
// slash and stray whitespace may all differ; only name + content have to match.
// Each <meta> is inspected on its own, so a tag that puts content before name
// (as some ad-network panels hand it out) is still recognised.
const attrPattern = (attr, value) =>
  new RegExp(`\\b${attr}\\s*=\\s*["']${String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`, "i");

/** True when the exact name/content pair is already somewhere in `html`. */
export function hasVerificationTag(html, { name, content }) {
  const metas = html.match(/<meta\b[^>]*>/gi) || [];
  const nameRe = attrPattern("name", name);
  const contentRe = attrPattern("content", content);
  return metas.some((meta) => nameRe.test(meta) && contentRe.test(meta));
}

/**
 * Insert any missing verification tags immediately after `<head>`.
 * Correct existing tags are left untouched; a same-named tag carrying stale
 * or wrong content is removed (only ever that exact name) so each
 * verification name ends up present exactly once, with the right content.
 * Nothing else in the document is altered — in particular page-level SEO
 * controls (robots, canonical) are never touched. Returns the new HTML
 * plus the tags that had to be added, so callers can log what happened.
 */
export function ensureVerificationTags(html) {
  const added = [];
  let out = html;
  for (const tag of VERIFICATION_TAGS) {
    if (hasVerificationTag(out, tag)) continue;
    const nameRe = attrPattern("name", tag.name);
    out = out.replace(/<meta\b[^>]*>/gi, (meta) => (nameRe.test(meta) ? "" : meta));
    added.push(tag);
  }
  if (!added.length) return { html, added };

  const markup = added
    .map(({ name, content }) => `<meta name="${name}" content="${escapeAttr(content)}">`)
    .join("\n");

  if (/<head[^>]*>/i.test(out)) {
    return { html: out.replace(/<head[^>]*>/i, (open) => `${open}\n${markup}`), added };
  }
  // No <head> at all: put the tags at the top of the document rather than drop
  // them. Every generated page has a head, so this is only a safety net.
  return { html: `${markup}\n${out}`, added };
}
