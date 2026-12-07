// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { thumbOf, imageFromVideoRow, initialsOf, hueOf } from "./performers";
import { searchVideos } from "./api";

vi.mock("./api", () => ({ searchVideos: vi.fn() }));

describe("performer image helpers", () => {
  it("reads the largest thumbnail available on a video row", () => {
    expect(thumbOf({ default_thumb: { src: "https://x.test/a.jpg" } })).toBe("https://x.test/a.jpg");
    expect(thumbOf({ default_thumb: "https://x.test/b.jpg" })).toBe("https://x.test/b.jpg");
    expect(thumbOf({ thumbs: [{ src: "s", width: 100 }, { src: "l", width: 640 }] })).toBe("l");
    expect(thumbOf(null)).toBe("");
  });

  it("only ties a video to a performer when the title or tags actually name them", () => {
    const row = { title: "Sunset Session", default_thumb: { src: "https://x.test/1.jpg" },
      pornstars: [{ id: 1, name: "Ada Stone" }] };
    expect(imageFromVideoRow(row, "Ada Stone")).toBe("https://x.test/1.jpg");
    expect(imageFromVideoRow(row, "ada stone")).toBe("https://x.test/1.jpg");
    // A different performer must not inherit that thumbnail.
    expect(imageFromVideoRow(row, "Bea Ruiz")).toBe("");

    const titled = { title: "Ada Stone in the studio", default_thumb: { src: "https://x.test/2.jpg" } };
    expect(imageFromVideoRow(titled, "Ada Stone")).toBe("https://x.test/2.jpg");
  });

  it("builds initials and a stable colour per name", () => {
    expect(initialsOf("Ada Stone")).toBe("AS");
    expect(initialsOf("Riley")).toBe("R");
    expect(initialsOf("")).toBe("?");
    expect(hueOf("Ada Stone")).toBe(hueOf("Ada Stone"));
    expect(hueOf("Ada Stone")).not.toBe(hueOf("Bea Ruiz"));
    expect(hueOf("Ada Stone")).toBeGreaterThanOrEqual(0);
    expect(hueOf("Ada Stone")).toBeLessThan(360);
  });
});

describe("resolvePerformerImage", () => {
  beforeEach(() => {
    sessionStorage.clear();
    searchVideos.mockReset();
  });

  it("uses the first ranked thumbnail and caches it in session storage", async () => {
    searchVideos.mockResolvedValue({
      videos: [{ title: "Ada Stone feature", default_thumb: { src: "https://x.test/ada.jpg" } }],
    });
    const { resolvePerformerImage } = await import("./performers");
    await expect(resolvePerformerImage({ id: 1, name: "Ada Stone" })).resolves.toBe("https://x.test/ada.jpg");
    expect(sessionStorage.getItem("afterdark-performer-image:v1")).toContain("ada.jpg");
    // Cached: a second call must not hit the API again.
    searchVideos.mockClear();
    await resolvePerformerImage({ id: 1, name: "Ada Stone" });
    expect(searchVideos).not.toHaveBeenCalled();
  });

  it("falls back to a tagged row, then records a miss", async () => {
    searchVideos
      .mockResolvedValueOnce({ videos: [{ title: "Unrelated clip" }] })
      .mockResolvedValueOnce({
        videos: [{ title: "Unrelated clip", pornstars: [{ name: "Bea Ruiz" }], default_thumb: { src: "https://x.test/bea.jpg" } }],
      });
    const { resolvePerformerImage } = await import("./performers");
    await expect(resolvePerformerImage({ id: 2, name: "Bea Ruiz" })).resolves.toBe("https://x.test/bea.jpg");

    searchVideos.mockReset();
    searchVideos.mockResolvedValue({ videos: [] });
    await expect(resolvePerformerImage({ id: 3, name: "Nobody Here" })).resolves.toBe("");
    // A miss is remembered for the session, so it is not retried on every render.
    searchVideos.mockClear();
    await expect(resolvePerformerImage({ id: 3, name: "Nobody Here" })).resolves.toBe("");
    expect(searchVideos).not.toHaveBeenCalled();
  });
});
