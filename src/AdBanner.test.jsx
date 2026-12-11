// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdBanner from "./AdBanner.jsx";
import {
  JUICYADS_DISPLAY_SIZE,
  JUICYADS_DISPLAY_ZONE,
  JUICYADS_LEADERBOARD_SIZE,
  JUICYADS_LEADERBOARD_ZONE,
  loadDisplayAd,
} from "./ads.js";

// Keep the real constants, stub only the network call.
vi.mock("./ads.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, loadDisplayAd: vi.fn() };
});

describe("AdBanner", () => {
  beforeEach(() => loadDisplayAd.mockClear());
  afterEach(() => cleanup());

  it("renders the slot with the id and size the loader looks up", () => {
    const { container } = render(<AdBanner enabled />);
    const ins = container.querySelector("ins");

    expect(ins).not.toBeNull();
    expect(ins.id).toBe(String(JUICYADS_DISPLAY_ZONE));
    expect(ins.getAttribute("data-width")).toBe(JUICYADS_DISPLAY_SIZE.width);
    expect(ins.getAttribute("data-height")).toBe(JUICYADS_DISPLAY_SIZE.height);
    // The loader is asked for only after the slot is committed to the DOM.
    expect(loadDisplayAd).toHaveBeenCalledTimes(1);
  });

  it("renders nothing, and asks for no bid, when ads are off", () => {
    const { container } = render(<AdBanner enabled={false} />);
    expect(container.querySelector("ins")).toBeNull();
    expect(screen.queryByLabelText("Advertisement")).toBeNull();
    expect(loadDisplayAd).not.toHaveBeenCalled();
  });

  it("renders the leaderboard slot with its own id and size", () => {
    const { container } = render(<AdBanner slot="leaderboard" enabled />);
    const ins = container.querySelector("ins");

    expect(ins.id).toBe(String(JUICYADS_LEADERBOARD_ZONE));
    expect(ins.getAttribute("data-width")).toBe(JUICYADS_LEADERBOARD_SIZE.width);
    expect(ins.getAttribute("data-height")).toBe(JUICYADS_LEADERBOARD_SIZE.height);
    expect(loadDisplayAd).toHaveBeenCalledWith({ zone: JUICYADS_LEADERBOARD_ZONE });
  });

  it("does not bid for a slot the viewport cannot fit", () => {
    // 632px creative, 360px phone: no slot, no impression.
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    const { container } = render(<AdBanner slot="leaderboard" enabled />);

    expect(container.querySelector("ins")).toBeNull();
    expect(loadDisplayAd).not.toHaveBeenCalled();
    delete window.matchMedia;
  });

  it("bids for the leaderboard once the viewport is wide enough", () => {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    const { container } = render(<AdBanner slot="leaderboard" enabled />);

    expect(container.querySelector("ins")).not.toBeNull();
    expect(loadDisplayAd).toHaveBeenCalledWith({ zone: JUICYADS_LEADERBOARD_ZONE });
    delete window.matchMedia;
  });

  it("keeps the ad when the network replaces our <ins> with its iframe", () => {
    // jads.js swaps the <ins> for an iframe it builds, deleting a node React
    // would otherwise still be tracking. A later render must not resurrect the
    // slot or throw; the container is React's, its contents are the network's.
    const { container, rerender } = render(<AdBanner enabled />);
    const ins = container.querySelector("ins");
    const frame = document.createElement("iframe");
    frame.src = "https://poweredby.jads.co/adshow.php?adzone=1139619";
    ins.replaceWith(frame);

    rerender(<AdBanner enabled />);

    expect(container.querySelector("iframe")).toBe(frame);
    expect(container.querySelectorAll("ins")).toHaveLength(0);
  });

  it("labels the slot as an advertisement", () => {
    render(<AdBanner enabled />);
    expect(screen.getByLabelText("Advertisement")).toBeTruthy();
  });
});
