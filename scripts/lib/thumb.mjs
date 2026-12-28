// Hosted listing thumbnails: the shared path rules between the archive
// sweeper (which downloads the image into the videos-data branch) and the
// site build (which stages those files into dist/thumbs/ and rewrites the
// <img>/JSON-LD URLs to our own domain).
//
// A stored row carries `thumbFile` — the path, relative to the archive's
// data/videos folder, of its own hosted copy, e.g. "Ab/Abc123XYZab.jpg":
// sharded by the id's first two characters so no folder holds thousands of
// files, named by the full listing id so it can never collide or be
// mistaken for another listing's image. The served URL is the same path
// under /thumbs/ on our domain.

import { readdir } from "node:fs/promises";
import path from "node:path";

const ID_RE = /^[A-Za-z0-9]{11}$/;
const EXTS = new Set(["jpg", "png", "webp", "gif", "avif"]);

/** The only shape a stored thumbFile may take (no traversal, no surprises). */
export const THUMB_FILE_RE = /^[A-Za-z0-9]{2}\/[A-Za-z0-9]{11}\.(jpg|png|webp|gif|avif)$/;

/** Archive-relative hosted path for a listing id + image extension, or "". */
export function thumbFilePath(id, ext) {
  const cleanId = String(id || "");
  const cleanExt = String(ext || "").toLowerCase().replace(/^\./, "");
  if (!ID_RE.test(cleanId) || !EXTS.has(cleanExt === "jpeg" ? "jpg" : cleanExt)) return "";
  return `${cleanId.slice(0, 2)}/${cleanId}.${cleanExt === "jpeg" ? "jpg" : cleanExt}`;
}

/**
 * Every hosted thumbnail under `root`, as posix relative paths
 * ("Ab/Abc123XYZab.jpg"). A missing folder is an empty set: builds without
 * a staged thumbs checkout simply fall back to provider thumbnail URLs.
 */
export async function collectThumbFiles(root) {
  const found = new Set();
  if (!root) return found;
  const walk = async (dir, prefix) => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path.join(dir, entry.name), rel);
      else if (entry.isFile() && THUMB_FILE_RE.test(rel)) found.add(rel);
    }
  };
  await walk(root, "");
  return found;
}

/**
 * The own-domain URL for a row's hosted thumbnail, or "" when the row has
 * no thumbFile or the file is not among the staged `available` paths.
 * `row` may be an archive row ({ thumbFile }) or the thumbFile string.
 */
export function hostedThumbUrl(row, available, base) {
  const file = typeof row === "string" ? row : String(row?.thumbFile || "");
  if (!THUMB_FILE_RE.test(file)) return "";
  if (available && !available.has(file)) return "";
  return `${String(base || "").replace(/\/+$/, "")}/thumbs/${file}`;
}
