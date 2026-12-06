import { afterEach, describe, expect, it, vi } from "vitest";
import { searchVideos } from "./api";

afterEach(() => vi.unstubAllGlobals());

describe("searchVideos", () => {
  it("encodes search, sorting, pagination and duration filters for the API", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ videos: [{ id: "abcdefghijk" }] }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await searchVideos({ query: "night sky", page: 3, perPage: 24, order: "latest", minLength: 10, maxLength: 30 });

    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.pathname).toBe("/api/v2/video/search/");
    expect(url.searchParams.get("query")).toBe("night sky");
    expect(url.searchParams.get("page")).toBe("3");
    expect(url.searchParams.get("per_page")).toBe("24");
    expect(url.searchParams.get("order")).toBe("latest");
    expect(url.searchParams.get("min_length")).toBe("10");
    expect(url.searchParams.get("max_length")).toBe("30");
  });

  it("reports provider throttling in a user-friendly way", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 429, json: async () => ({}) }));
    await expect(searchVideos()).rejects.toThrow("Too many requests");
  });

  it("reports connection failures without leaking low-level errors", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("network down")));
    await expect(searchVideos()).rejects.toThrow("Could not connect to the catalogue");
  });

  it("rejects an unreadable successful response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => null }));
    await expect(searchVideos()).rejects.toThrow("unreadable response");
  });
});
