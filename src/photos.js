// Photos for a performer profile, assembled from listings on this site.
//
// The provider's API publishes no performer photo albums: `/pornstars/` returns
// id, name, url, gender, videos and photos (counts only) and nothing else. The
// only imagery the public API exposes is:
//
//   * `default_thumb` on every listing row — one frame per listing
//   * `thumbs` on the video detail call — several frames sampled from the file
//
// So a profile gallery is built from the listings the provider ties to that
// performer: each listing contributes its thumbnail, and the lead listings add
// the frames sampled from the file. That gives a real set of images (different
// videos, different frames) instead of one thumbnail repeated per listing.
//
// Everything here is display-only: no image is downloaded, proxied, rehosted or
// re-encoded. Each entry keeps the publisher's own CDN URL that the API returned,
// and an image that disappears upstream simply drops out of the gallery.

import { getVideoById } from "./api";

/** Read a thumbnail-ish object defensively: `{src}`, `{url}` or a bare string. */
export function imageSrc(value) {
  if (!value) return "";
  if (typeof value === "string") return value;
  return String(value.src || value.url || "");
}

/** A usable, absolute image URL, or "". Guards against relative/garbage values. */
export function usableImage(src) {
  const value = String(src || "").trim();
  if (!value) return "";
  if (value.startsWith("//")) return `https:${value}`;
  if (!/^https?:\/\//i.test(value)) return "";
  return value;
}

/**
 * The frames sampled from a listing's file, when the payload carries them.
 * The video detail call returns `thumbs: [{ src, width, height } | string]`;
 * listing rows usually do not, which is why the gallery starts from thumbnails.
 */
export function framesOf(video) {
  const raw = Array.isArray(video?.thumbs) ? video.thumbs : [];
  return raw
    .map((t) => ({ src: usableImage(imageSrc(t)), width: Number(t?.width) || 0 }))
    .filter((t) => t.src);
}

/**
 * Build the gallery.
 *
 * @param {Array} videos  listings tied to the performer, best first
 * @param {object} [options]
 * @param {Array} [options.frames]   extra frames: `[{ src, videoId }]`
 * @param {string} [options.fallback] cover image (the performer's card thumbnail)
 * @param {string} [options.subject] performer name, used in the cover label/alt
 * @param {number} [options.limit]
 * @returns {Array<{src:string,kind:"cover"|"thumbnail"|"frame",videoId:string,title:string,label:string}>}
 */
export function galleryFromVideos(videos = [], { frames = [], fallback = "", limit = 30, subject = "" } = {}) {
  const out = [];
  const seen = new Set();
  const push = (entry) => {
    const src = usableImage(entry.src);
    if (!src || seen.has(src)) return;
    seen.add(src);
    out.push({ ...entry, src });
  };

  // 1) The performer's cover first, so the gallery never opens on a blank tile.
  const subjectName = String(subject || "").trim();
  push({
    kind: "cover", src: fallback, videoId: "", title: "",
    label: subjectName ? `${subjectName} — performer cover from a listing` : "Performer cover from a listing",
  });

  // 2) Frames sampled from the lead listings — the interesting images.
  for (const f of frames) {
    const title = String(f.title || "").trim();
    push({
      kind: "frame", src: f.src, videoId: f.videoId || "",
      title, label: title ? `Frame from “${title}”` : "Frame from a listing",
    });
  }

  // 3) One thumbnail per listing, newest first, plus any frames already present.
  for (const v of Array.isArray(videos) ? videos : []) {
    const title = String(v?.title || "").trim();
    push({
      kind: "thumbnail", src: imageSrc(v?.default_thumb), videoId: v?.id || "",
      title, label: title ? `Listing: “${title}”` : "Listing thumbnail",
    });
    for (const frame of framesOf(v)) {
      push({
        kind: "frame", src: frame.src, videoId: v?.id || "",
        title, label: title ? `Frame from “${title}”` : "Frame from a listing",
      });
    }
    if (out.length >= limit) break;
  }

  return out.slice(0, limit);
}

// Frames already fetched this session, by listing id. The video detail call is
// the expensive one, so it is made once per listing and never repeated.
const FRAME_CACHE = new Map();

/**
 * Fetch sampled frames for a handful of listings, in parallel but bounded.
 * Failures are skipped: one listing without frames must not empty the gallery.
 *
 * @param {Array} videos
 * @param {{limit?: number, concurrency?: number}} [options]
 * @returns {Promise<Array<{src:string,videoId:string,title:string}>>}
 */
export async function loadFramesForVideos(videos = [], { limit = 6, concurrency = 3 } = {}) {
  const queue = (Array.isArray(videos) ? videos : [])
    .filter((v) => v && /^[A-Za-z0-9]{11}$/.test(String(v.id || "")))
    .slice(0, limit);
  const out = [];
  let index = 0;

  const worker = async () => {
    while (index < queue.length) {
      const video = queue[index];
      index += 1;
      if (FRAME_CACHE.has(video.id)) {
        for (const src of FRAME_CACHE.get(video.id)) out.push({ src, videoId: video.id, title: video.title || "" });
        continue;
      }
      try {
        const detail = await getVideoById(video.id);
        const srcs = [...new Set(framesOf(detail).map((f) => f.src))];
        FRAME_CACHE.set(video.id, srcs);
        for (const src of srcs) out.push({ src, videoId: video.id, title: video.title || detail?.title || "" });
      } catch { /* frames are best effort */ }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
  return out;
}

/** Test seam: forget cached frames. */
export function resetFrameCache() {
  FRAME_CACHE.clear();
}
