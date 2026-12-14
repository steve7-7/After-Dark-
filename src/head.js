// Per-route <head> metadata for client-side navigation.
//
// Every page on the site is indexable, so the document head has to follow the
// route in the app the same way it does in the static documents the build
// writes: a unique title, a self-referencing canonical, a description, an
// indexable robots directive and matching Open Graph tags. When the visitor
// leaves the route, the previous head is restored so no page inherits another
// page's canonical.
//
// `restore` lets a caller name the values to return to instead of the captured
// ones — Live Cams needs that when the page was opened from its own static
// document, whose head is Live Cams' own and not Discover's.

const ROBOTS_INDEX = "index,follow,max-image-preview:large";

function nodeFor(selector) {
  let node = document.head.querySelector(selector);
  if (node) return { node, created: false };
  const isLink = selector.startsWith("link");
  node = document.createElement(isLink ? "link" : "meta");
  const match = selector.match(/\[(name|property|rel)="([^"]+)"\]/);
  if (match) node.setAttribute(match[1], match[2]);
  document.head.appendChild(node);
  return { node, created: true };
}

/**
 * Apply route metadata to document.head.
 *
 * @param {{title?:string, canonical?:string, description?:string, robots?:string,
 *          image?:string, ogTitle?:string, ogDescription?:string, ogUrl?:string,
 *          restore?:object}} meta
 * @returns {() => void} restores the head (or applies `restore` when given)
 */
export function applyHead(meta = {}) {
  const {
    title, canonical, description, robots = ROBOTS_INDEX, image,
    ogTitle = title, ogDescription = description, ogUrl = canonical, restore,
  } = meta;
  const previousTitle = document.title;
  const changes = [];
  const entries = [];
  const update = (selector, attribute, value) => {
    if (value == null) return;
    const { node, created } = nodeFor(selector);
    const old = node.getAttribute(attribute);
    entries.push({ selector, attribute, old, created });
    node.setAttribute(attribute, value);
  };
  // First entry: the document title, restored by assigning document.title.
  changes.push(() => {
    if (restore && restore.title != null) document.title = restore.title;
    else document.title = previousTitle;
  });
  if (title != null) document.title = title;
  update('link[rel="canonical"]', "href", canonical);
  update('meta[name="description"]', "content", description);
  update('meta[name="robots"]', "content", robots);
  update('meta[property="og:title"]', "content", ogTitle);
  update('meta[property="og:description"]', "content", ogDescription);
  update('meta[property="og:url"]', "content", ogUrl);
  if (image) update('meta[property="og:image"]', "content", image);

  return () => {
    if (restore) {
      if (restore.canonical != null) {
        const { node } = nodeFor('link[rel="canonical"]');
        node.setAttribute("href", restore.canonical);
      }
      if (restore.description != null) {
        nodeFor('meta[name="description"]').node.setAttribute("content", restore.description);
      }
      if (restore.robots != null) {
        nodeFor('meta[name="robots"]').node.setAttribute("content", restore.robots);
      }
      if (restore.ogTitle != null) {
        nodeFor('meta[property="og:title"]').node.setAttribute("content", restore.ogTitle);
      }
      if (restore.ogDescription != null) {
        nodeFor('meta[property="og:description"]').node.setAttribute("content", restore.ogDescription);
      }
      if (restore.ogUrl != null) {
        nodeFor('meta[property="og:url"]').node.setAttribute("content", restore.ogUrl);
      }
      if (restore.ogImage != null) {
        nodeFor('meta[property="og:image"]').node.setAttribute("content", restore.ogImage);
      }
    } else {
      for (const { selector, attribute, old, created } of entries) {
        const node = document.head.querySelector(selector);
        if (!node) continue;
        if (created) node.remove();
        else if (old == null) node.removeAttribute(attribute);
        else node.setAttribute(attribute, old);
      }
    }
    changes.forEach((run) => run());
  };
}

export { ROBOTS_INDEX };
