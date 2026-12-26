// The listing card, used by the catalogue, the related grid, saved listings and
// performer profiles. Extracted so every surface renders an identical card and
// a new page cannot drift into its own variant.
import { useState } from "react";
import { Eye, Heart, Play, Star, Search } from "lucide-react";
import { watchPath } from "./watch-index.js";
import { listingImageAlt } from "./content.js";

const compact = (n = 0) => Intl.NumberFormat("en", { notation: Number(n) >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(Number(n) || 0);

export default function VideoCard({ video, saved = false, onToggleSave = () => {} }) {
  const thumb = video?.default_thumb?.src;
  const [thumbFailed, setThumbFailed] = useState(false);
  if (!video?.id) return null;
  const relatedTopic = video.categories?.find(c => c.name)?.name
    || String(video.keywords || "").split(",").map(k => k.trim()).find(Boolean);
  const relatedHref = relatedTopic ? `/?q=${encodeURIComponent(relatedTopic)}` : null;
  return <article className="video-card">
    <a className="video-open" href={watchPath(video.id, video.title)} aria-label={`Open details for ${video.title}`}>
      <div className="thumb-wrap">
        {thumb && !thumbFailed ? <img src={thumb} alt={listingImageAlt(video)} loading="lazy" decoding="async" onError={() => setThumbFailed(true)}/> : <div className="thumb-placeholder"><Play/></div>}
        {video.quality?.hd && <span className="quality-badge">{Number(video.quality.fps) >= 60 ? "HD · 60 FPS" : "HD"}</span>}
        <span className="duration">{video.length_min || "—"}</span><span className="play-overlay"><Play fill="currentColor" size={25}/></span>
      </div>
      <div className="video-info"><h3 title={video.title}>{video.title}</h3>
        <div className="video-meta"><span><Eye size={13}/> {compact(video.views)} views</span><span><Star size={13}/> {video.rate ? `${video.rate} / 5` : "Unrated"}</span></div>
      </div>
    </a>
    {relatedHref && <a className="card-related" href={relatedHref} aria-label={`Find more videos like ${video.title}`}><Search size={12}/><span>More like this</span></a>}
    <button type="button" aria-pressed={saved} title={saved ? "Remove from saved" : "Save listing"} className={`save-btn ${saved ? "is-saved" : ""}`} onClick={() => onToggleSave(video)} aria-label={saved ? `Remove ${video.title} from saved listings` : `Save ${video.title}`}><Heart size={15} fill={saved ? "currentColor" : "none"}/></button>
  </article>;
}
