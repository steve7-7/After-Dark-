import { useEffect, useState } from "react";
import { readRoomFeed, requestRoomFeed } from "./chaturbate.js";

const loading = { status: "loading", rooms: [] };
const unavailable = { status: "error", rooms: [] };

// A cross-origin response may not expose Retry-After. Respect both HTTP dates
// and delay-seconds when provided; otherwise allow one retry after ten seconds.
function retryAfterMs(response) {
  const value = response.headers?.get("Retry-After")?.trim();
  if (!value) return 0;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return ms > 0 ? ms : 0;
}

// Report only the type, not a provider's error page, message or identifiers.
function responseKind(response) {
  const type = response.headers?.get("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (type === "application/json" || type?.endsWith("+json")) return "JSON";
  if (type === "text/html") return "HTML";
  return type === "text/plain" ? "plain text" : "";
}

// A directory is a short-lived selection, never a saved catalogue. Drop the
// previous selection (and any player) on failure, page hide or tab suspension.
export default function useLiveRooms(via, check) {
  const wm = import.meta.env.LIVE_CAMS_BROWSER_WM;
  const program = import.meta.env.LIVE_CAMS_BROWSER_PROGRAM;
  const [feed, setFeed] = useState(loading);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let controller, timer;
    let retryAt = 0;
    function stop() {
      controller?.abort();
      clearTimeout(timer);
    }
    function suspend() {
      stop();
      setFeed(loading);
    }
    function restore(event) {
      if (event.persisted) refresh();
    }
    function unwatch() {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pagehide", suspend);
      window.removeEventListener("pageshow", restore);
    }
    function finish(result) {
      clearTimeout(timer);
      // Tab switches must not restart a completed check or a failed retry.
      if (check || result.httpStatus === 503) unwatch();
      setFeed(result);
    }
    function waitForRetry(ms) {
      clearTimeout(timer);
      setFeed({ status: "waiting", rooms: [], seconds: Math.ceil(ms / 1000) });
      timer = setTimeout(refresh, ms);
    }
    function serviceUnavailable(response) {
      const requested = retryAfterMs(response);
      if (!retryAt && requested <= 60000) {
        const delay = requested || 10000;
        retryAt = Date.now() + delay;
        return waitForRetry(delay);
      }
      // No further automatic requests. If asked to wait, hold the manual
      // actions too. Avoid overflowing the browser's signed 32-bit timer.
      const result = { ...unavailable, httpStatus: 503, kind: check ? responseKind(response) : "" };
      finish({ ...result, hold: requested > 0 });
      if (requested > 0 && requested <= 2147483647) timer = setTimeout(() => setFeed(result), requested);
    }
    async function refresh() {
      stop();
      if (document.hidden) return suspend();
      const remaining = retryAt - Date.now();
      if (remaining > 0) return waitForRetry(remaining);
      if (retryAt) setFeed(loading);
      controller = new AbortController();
      const { signal } = controller;
      timer = setTimeout(() => {
        controller.abort();
        finish({ ...unavailable, reason: "timeout" });
      }, 12000);
      let response;
      try {
        // request_ip is correct only for a direct request from the viewer.
        // Never retry a failed direct request through a proxy or a demo feed.
        response = wm
          ? await requestRoomFeed(wm, "request_ip", signal, check ? 1 : undefined)
          : await fetch(`/api/live?via=${via}`, {
              headers: { Accept: "application/json", "X-AfterDark-Adult": "yes" },
              cache: "no-store", referrerPolicy: "no-referrer", signal,
            });
        if (signal.aborted) return;
        if (wm && response.status === 503) return serviceUnavailable(response);
        if (response.status === 429) return finish({ ...unavailable, reason: "rate" });
        if (!response.ok) return finish(check ? { ...unavailable, httpStatus: response.status } : unavailable);
        const payload = await response.json();
        if (signal.aborted) return;
        const data = wm ? readRoomFeed(payload, { wm, program }, via) : payload;
        if (!Array.isArray(data?.rooms) || (data.preview && !import.meta.env.DEV)) return finish(unavailable);
        // A successful check proves JSON access on this origin, not attribution
        // or playback. Discard the sample without showing any room media.
        if (wm && check) return finish({ status: "connected", rooms: [] });
        retryAt = 0;
        finish({ status: "ready", rooms: data.rooms, preview: data.preview === true, program: data.program });
        if (!data.preview) timer = setTimeout(refresh, 45000);
      } catch {
        if (signal.aborted) return;
        // Browsers don't distinguish a CORS failure from other network errors.
        finish(wm ? { ...unavailable, reason: response ? "format" : "connection" } : unavailable);
      }
    }
    // A transient mount (including StrictMode's first pass) never hits the feed.
    timer = setTimeout(refresh, 0);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pagehide", suspend);
    window.addEventListener("pageshow", restore);
    return () => { stop(); unwatch(); };
  }, [via, check, wm, program, attempt]);

  return { ...feed, retry() { setFeed(loading); setAttempt(n => n + 1); } };
}
