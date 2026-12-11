import { useEffect, useState } from "react";

const loading = { status: "loading", rooms: [] };
const unavailable = { status: "error", rooms: [] };

// A directory is a short-lived selection, never a saved catalogue. Drop the
// previous selection (and any player) on failure, page hide or tab suspension.
export default function useLiveRooms(via) {
  const [feed, setFeed] = useState(loading);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let controller, timer;
    function stop() {
      controller?.abort();
      clearTimeout(timer);
    }
    function suspend() {
      stop();
      setFeed(loading);
    }
    async function refresh() {
      stop();
      if (document.hidden) return suspend();
      controller = new AbortController();
      const { signal } = controller;
      timer = setTimeout(() => {
        controller.abort();
        setFeed(unavailable);
      }, 12000);
      try {
        const response = await fetch(`/api/live?via=${via}`, {
          headers: { Accept: "application/json", "X-AfterDark-Adult": "yes" },
          cache: "no-store", referrerPolicy: "no-referrer", signal,
        });
        const data = await response.json();
        if (signal.aborted) return;
        clearTimeout(timer);
        if (!response.ok || !Array.isArray(data?.rooms) || (data.preview && !import.meta.env.DEV)) {
          return setFeed(unavailable);
        }
        setFeed({ status: "ready", rooms: data.rooms, preview: data.preview === true, program: data.program });
        if (!data.preview) timer = setTimeout(refresh, 45000);
      } catch {
        if (signal.aborted) return;
        clearTimeout(timer);
        setFeed(unavailable);
      }
    }
    function restore(event) {
      if (event.persisted) refresh();
    }
    // A transient mount (including StrictMode's first pass) never hits the feed.
    timer = setTimeout(refresh, 0);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pagehide", suspend);
    window.addEventListener("pageshow", restore);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pagehide", suspend);
      window.removeEventListener("pageshow", restore);
    };
  }, [via, attempt]);

  return { ...feed, retry() { setFeed(loading); setAttempt(n => n + 1); } };
}
