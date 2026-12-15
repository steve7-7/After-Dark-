// @vitest-environment jsdom
//
// The homepage is the one route whose served HTML is *replaced* on mount:
// scripts/prerender-shell.mjs writes a listing grid from the build-time
// snapshot, createRoot() then renders over that markup, and the live request
// only starts after the age gate is accepted (see the useEffect that returns
// early on `!ageOk` in App.jsx).
//
// That combination used to leave "0 listings available" / "No listings found"
// in the DOM for anyone — crawler or first-time visitor — who had not yet
// confirmed the notice. A rendering crawler indexes that empty catalogue, which
// is a plausible reason a new site shows nothing in Search Console even though
// robots.txt, the sitemap and the prerendered markup are all correct.
//
// This test pins the fix: the snapshot seeds the first render, with no network
// request and without the gate being accepted.

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import App from "./App";

vi.mock("./snapshot.js", () => {
  const listing = (id, title) => ({
    id,
    title,
    views: 1000,
    rate: "90%",
    length_min: "05:00",
    default_thumb: { src: `https://example.test/${id}.jpg` },
  });
  return {
    GENERATED_AT: "2026-12-15T00:00:00.000Z",
    default: {
      generatedAt: "2026-12-15T00:00:00.000Z",
      listings: [listing("baked000001", "Baked listing one"), listing("baked000002", "Baked listing two")],
      categories: [],
      performers: [],
    },
  };
});

const { searchVideos } = vi.hoisted(() => ({ searchVideos: vi.fn(() => new Promise(() => {})) }));
vi.mock("./api", () => ({
  searchVideos,
  getCategories: vi.fn(() => new Promise(() => {})),
  getVideoById: vi.fn(),
  getPerformers: vi.fn(),
}));

afterEach(() => cleanup());

describe("homepage catalogue before the gate is accepted", () => {
  it("renders the build-time snapshot instead of an empty catalogue", () => {
    sessionStorage.clear();
    window.history.replaceState({}, "", "/");
    const { container } = render(<App />);

    expect(screen.getByText("Baked listing one")).toBeTruthy();
    expect(screen.getByText("Baked listing two")).toBeTruthy();
    expect(container.querySelectorAll(".video-grid article")).toHaveLength(2);
    expect(screen.queryByText(/No listings found/i)).toBeNull();
  });

  it("does not spend a catalogue request while the notice is still up", () => {
    sessionStorage.clear();
    window.history.replaceState({}, "", "/");
    render(<App />);
    expect(searchVideos).not.toHaveBeenCalled();
  });
});
