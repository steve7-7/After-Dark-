// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { getCategories, getPerformers, getVideoById, searchVideos } from "./api";

vi.mock("./api", () => ({
  searchVideos: vi.fn(),
  getCategories: vi.fn(),
  getVideoById: vi.fn(),
  getPerformers: vi.fn(),
}));

const sampleVideo = {
  id: "abcdefghijk", title: "Sample listing", length_min: "08:00", views: 1200, rate: "95%",
  default_thumb: { src: "https://example.test/thumb.jpg" },
};

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState({}, "", "/");
  searchVideos.mockResolvedValue({ videos: [sampleVideo], total_pages: 1, total_count: 1 });
  getCategories.mockResolvedValue({ categories: [] });
  getPerformers.mockResolvedValue({ pornstars: [], total_pages: 1 });
});
afterEach(() => cleanup());

describe("core discovery flows", () => {
  it("starts with recent listings and removes duplicate IDs from the first page", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    searchVideos.mockResolvedValue({ videos: [sampleVideo, { ...sampleVideo, title: "Duplicate listing" }], total_pages: 1, total_count: 2 });
    render(<App />);
    await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(1));
    expect(searchVideos).toHaveBeenCalledWith(expect.objectContaining({ order: "latest", page: 1 }));
  });

  it("shows paginated similar listings from the current video's category", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    window.history.replaceState({}, "", "/watch/abcdefghijk/");
    getVideoById.mockResolvedValue({ ...sampleVideo, categories: [{ id: "cat-1", name: "BBW" }] });
    const relatedVideos = Array.from({ length: 12 }, (_, i) => ({ ...sampleVideo, id: `related00${i}`, title: `Related ${i}` }));
    searchVideos.mockImplementation(async ({ query, page }) => query === "BBW"
      ? { videos: relatedVideos, total_pages: 2, total_count: 24 }
      : { videos: [], total_pages: 1, total_count: 0 });
    render(<App />);
    await screen.findByRole("heading", { name: "Similar listings" });
    await screen.findByText("Related 0");
    await userEvent.click(screen.getByRole("button", { name: /Next/ }));
    await waitFor(() => expect(searchVideos).toHaveBeenCalledWith(expect.objectContaining({ query: "BBW", page: 2, perPage: 12 })));
  });

  it("requires age confirmation before loading catalogue data", async () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "Adults only" })).toBeTruthy();
    expect(searchVideos).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "I am 18 or older" }));
    await screen.findByText("Sample listing");
    expect(searchVideos).toHaveBeenCalled();
  });

  it("applies a duration filter and serializes it in the URL", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    render(<App />);
    await screen.findByText("Sample listing");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: /Duration/ }), "short");
    await waitFor(() => expect(searchVideos).toHaveBeenLastCalledWith(expect.objectContaining({ maxLength: 10, page: 1 })));
    expect(new URLSearchParams(window.location.search).get("duration")).toBe("short");
  });

  it("restores search, page, sort, and filter state on browser navigation", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    render(<App />);
    await screen.findByText("Sample listing");
    window.history.replaceState({}, "", "/?q=archive&page=2&sort=latest&duration=long");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await waitFor(() => expect(searchVideos).toHaveBeenLastCalledWith(expect.objectContaining({
      query: "archive", page: 2, order: "latest", minLength: 30,
    })));
    expect(screen.getByRole("textbox", { name: "Search catalogue" }).value).toBe("archive");
    expect(screen.getByRole("combobox", { name: /Duration/ }).value).toBe("long");
  });

  it("searches for a submitted term and saves a listing", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    render(<App />);
    await screen.findByText("Sample listing");
    const user = userEvent.setup();
    const searchInput = screen.getByRole("textbox", { name: "Search catalogue" });
    await user.clear(searchInput);
    await user.type(searchInput, "moonlight");
    await user.click(screen.getByRole("button", { name: "Explore" }));
    await waitFor(() => expect(searchVideos).toHaveBeenLastCalledWith(expect.objectContaining({ query: "moonlight", page: 1 })));
    expect(new URLSearchParams(window.location.search).get("q")).toBe("moonlight");
    await user.click(screen.getByRole("button", { name: /Save Sample listing/ }));
    expect(screen.getByRole("button", { name: /Remove Sample listing from saved listings/ })).toBeTruthy();
  });
});
