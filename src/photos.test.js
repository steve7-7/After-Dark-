import { describe, expect, it, vi } from "vitest";
import { galleryFromVideos, framesOf, imageSrc, loadFramesForVideos, resetFrameCache, usableImage } from "./photos";
import { getVideoById } from "./api";

vi.mock("./api", () => ({ getVideoById: vi.fn() }));

const listing = (n, extra = {}) => ({
  id: `v${String(n).padStart(10, "a")}`,
  title: `Listing ${n}`,
  default_thumb: { src: `https://cdn.test/${n}.jpg` },
  ...extra,
});

describe("photo helpers", () => {
  it("reads image objects, strings and rejects what is not a URL", () => {
    expect(imageSrc({ src: "https://x.test/a.jpg" })).toBe("https://x.test/a.jpg");
    expect(imageSrc({ url: "https://x.test/b.jpg" })).toBe("https://x.test/b.jpg");
    expect(imageSrc("https://x.test/c.jpg")).toBe("https://x.test/c.jpg");
    expect(imageSrc(null)).toBe("");
    expect(usableImage("https://x.test/a.jpg")).toBe("https://x.test/a.jpg");
    expect(usableImage("//x.test/a.jpg")).toBe("https://x.test/a.jpg");
    expect(usableImage("/relative.jpg")).toBe("");
    expect(usableImage("javascript:alert(1)")).toBe("");
    expect(usableImage("  ")).toBe("");
  });

  it("extracts sampled frames from a listing detail payload", () => {
    const frames = framesOf({
      thumbs: [
        { src: "https://x.test/f1.jpg", width: 320 },
        "https://x.test/f2.jpg",
        { src: "", width: 10 },
        { src: "/not-a-url.jpg" },
      ],
    });
    expect(frames.map((f) => f.src)).toEqual(["https://x.test/f1.jpg", "https://x.test/f2.jpg"]);
    expect(framesOf({})).toEqual([]);
    expect(framesOf(null)).toEqual([]);
  });
});

describe("galleryFromVideos", () => {
  it("builds a deduplicated gallery: cover, frames, then one image per listing", () => {
    const videos = [listing(1), listing(2, { default_thumb: { src: "https://cdn.test/1.jpg" } }), listing(3)];
    const gallery = galleryFromVideos(videos, {
      fallback: "https://cdn.test/cover.jpg", subject: "Fixture Star",
      frames: [{ src: "https://x.test/frame.jpg", videoId: videos[0].id, title: "Listing 1" }],
    });
    // The duplicated thumbnail on listing 2 is dropped, not shown twice.
    expect(gallery.map((g) => g.src)).toEqual([
      "https://cdn.test/cover.jpg",
      "https://x.test/frame.jpg",
      "https://cdn.test/1.jpg",
      "https://cdn.test/3.jpg",
    ]);
    expect(gallery[0].kind).toBe("cover");
    expect(gallery[0].label).toBe("Fixture Star — performer cover from a listing");
    expect(gallery[1].kind).toBe("frame");
    expect(gallery[1].videoId).toBe(videos[0].id);
    expect(gallery[2].label).toContain("Listing 1");
  });

  it("opens on the performer's cover even when a listing has no thumbnail", () => {
    const gallery = galleryFromVideos([listing(1, { default_thumb: undefined })], { fallback: "https://cdn.test/cover.jpg" });
    expect(gallery).toHaveLength(1);
    expect(gallery[0].src).toBe("https://cdn.test/cover.jpg");
    expect(galleryFromVideos([])).toEqual([]);
  });

  it("respects the limit", () => {
    const videos = Array.from({ length: 40 }, (_, i) => listing(i + 1));
    expect(galleryFromVideos(videos, { limit: 5 })).toHaveLength(5);
  });

  it("includes frames attached to the listing rows themselves", () => {
    const withFrames = listing(1, { thumbs: [{ src: "https://x.test/row-frame.jpg", width: 640 }] });
    const gallery = galleryFromVideos([withFrames]);
    expect(gallery.map((g) => g.src)).toContain("https://x.test/row-frame.jpg");
  });
});

describe("loadFramesForVideos", () => {
  it("fetches sampled frames for lead listings and caches them", async () => {
    resetFrameCache();
    getVideoById.mockReset();
    getVideoById.mockResolvedValue({ thumbs: [{ src: "https://x.test/f1.jpg", width: 640 }] });
    const videos = [listing(1), listing(2), { id: "bad", title: "Not an id" }];
    const frames = await loadFramesForVideos(videos, { limit: 2 });
    expect(frames).toHaveLength(2);
    expect(frames.every((f) => f.src === "https://x.test/f1.jpg")).toBe(true);
    // Invalid ids are never requested.
    expect(getVideoById).toHaveBeenCalledTimes(2);
    // A second call is served from the cache.
    getVideoById.mockClear();
    await loadFramesForVideos(videos, { limit: 2 });
    expect(getVideoById).not.toHaveBeenCalled();
  });

  it("skips a listing whose frame request fails", async () => {
    resetFrameCache();
    getVideoById.mockReset();
    getVideoById.mockRejectedValueOnce(new Error("nope")).mockResolvedValueOnce({ thumbs: [{ src: "https://x.test/f2.jpg" }] });
    const frames = await loadFramesForVideos([listing(1), listing(2)], { limit: 2, concurrency: 1 });
    expect(frames.map((f) => f.src)).toEqual(["https://x.test/f2.jpg"]);
  });
});
