// Hosted listing playback: the shared path rules between the archive
// (whose rows record where a listing's own media copy lives) and the site
// build (which resolves that record to a playable URL).
//
// Unlike thumbnails, video bytes are far too large to mirror into the
// videos-data git branch. They live in object storage / a CDN, keyed by
// `mediaFile` — a path relative to the media base, e.g.
// "Ab/Abc123XYZab/source.mp4" (sharded by the listing id's first two
// characters, then the id, then the file name). The row's `mediaStatus`
// must be exactly "hosted" for the copy to be used; anything else (absent
// while a listing is still embed-only) falls back to the provider embed
// player everywhere.
//
// The media base is build-time configuration (AFTERDARK_MEDIA_BASE, e.g.
// "https://media.example/videos"). Unset or empty means no hosted playback
// is resolved at all — the site behaves exactly as it did before hosted
// media existed.

const ID_RE = /^[A-Za-z0-9]{11}$/;
const EXTS = new Set(["mp4", "webm", "mov", "m3u8"]);

/** The only shape a stored mediaFile may take (no traversal, no surprises). */
export const MEDIA_FILE_RE = /^[A-Za-z0-9]{2}\/[A-Za-z0-9]{11}\/[A-Za-z0-9][A-Za-z0-9._-]*\.(mp4|webm|mov|m3u8)$/;

/** mediaKind stored on a row for a mediaFile, by its extension. */
export function mediaKindForFile(file) {
  const ext = String(file || "").toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || "";
  if (ext === "mp4" || ext === "webm" || ext === "mov") return ext;
  if (ext === "m3u8") return "hls";
  return "";
}

/**
 * Archive-relative media path for a listing id + file name, or "" when
 * the id or file name is unsafe/unsupported. The extension is lowercased;
 * `jpeg`-style aliasing is unnecessary for media.
 */
export function mediaFilePath(id, filename) {
  const cleanId = String(id || "");
  const cleanName = String(filename || "").trim();
  if (!ID_RE.test(cleanId)) return "";
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(cleanName)) return "";
  const dot = cleanName.lastIndexOf(".");
  if (dot < 1) return "";
  const ext = cleanName.slice(dot + 1).toLowerCase();
  if (!EXTS.has(ext)) return "";
  return `${cleanId.slice(0, 2)}/${cleanId}/${cleanName.slice(0, dot + 1)}${ext}`;
}

/**
 * The own-CDN URL for a row's hosted media copy, or "" unless the row is
 * marked hosted with a well-formed mediaFile and a media base is set.
 * `row` may be an archive row ({ mediaFile, mediaStatus }) carrying the
 * fields the sweeper/ingest wrote.
 */
export function hostedMediaUrl(row, base) {
  if (!row || typeof row !== "object" || row.mediaStatus !== "hosted") return "";
  const file = String(row.mediaFile || "");
  const root = String(base || "").replace(/\/+$/, "");
  if (!MEDIA_FILE_RE.test(file) || !root) return "";
  return `${root}/${file}`;
}
