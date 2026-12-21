import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import axios from "axios";
import API from "../api";
import {
  EMPTY_BELL,
  NOTIFICATIONS_URL,
  REFRESH_MS,
  SEEN_URL,
  markedSeen,
  readBell,
} from "../utils/notifications";

// The notification bell's data (plan "notification bell", 2026-12-18, PR N2).
//
// - Decision 4: it reads GET /api/notifications on every page change (the path and the
//   search, so a bell row that opens another tab of the same page counts) and every 60
//   seconds while the browser tab is showing. A hidden tab doesn't read (choice g); it
//   reads again as soon as it shows.
// - The bell never ends the session by itself (choice g). Its two requests go through a
//   plain axios call with the same address and sign-in token as API, not through API's
//   response interceptor, which signs the person out on an expired or changed sign-in.
//   An idle person is therefore never signed out by the bell's minute; the next request
//   a page makes still ends the session as usual. Any failure of either request (signed
//   out, refused, server error, no network) shows no red circle and no error box; the
//   panel keeps the rows it last showed (none before a first good read), and the next
//   page change or minute tries again.
// - After a 401 the minute stops reading (the token cannot come back to life); a page
//   change or the tab showing again still reads, and a good reply starts the minute again.
// - It is the signed-in account's own bell: the token is the main account's while it is
//   seeing the portal as an employee (choice a), and nothing about the seen person is sent.
// - Nothing here touches the activity time in UserContext (it listens to document events
//   only), so the minute's reads never keep an idle session alive.

const isShowing = () =>
  typeof document === "undefined" || document.visibilityState === "visible";

// The request's settings: API's address and the stored sign-in token, nothing else.
// null when there is no token (no request is sent).
const requestConfig = () => {
  const token = localStorage.getItem("token");
  if (!token) return null;
  return {
    baseURL: API.defaults.baseURL,
    headers: { Authorization: `Bearer ${token}` },
  };
};

// A failed request: the rows stay as they were, the red circle goes (choice g)
const withoutCircle = (prev) => (prev.badge ? { ...prev, badge: 0 } : prev);

const useNotifications = () => {
  const location = useLocation();
  const [bell, setBell] = useState(EMPTY_BELL);
  // Each read gets a number; a reply older than the last one used is dropped
  const lastAsked = useRef(0);
  const lastUsed = useRef(0);
  // A 401: the minute's reads stop until a page change or the tab showing gets a reply
  const signedOut = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const read = useCallback(async () => {
    const config = requestConfig();
    if (!config || !isShowing()) return;
    lastAsked.current += 1;
    const asked = lastAsked.current;
    try {
      const { data } = await axios.get(NOTIFICATIONS_URL, config);
      if (!mounted.current || asked < lastUsed.current) return;
      lastUsed.current = asked;
      signedOut.current = false;
      setBell(readBell(data));
    } catch (err) {
      // No circle and no error box; the panel keeps the rows it showed (choice g)
      if (!mounted.current || asked < lastUsed.current) return;
      if (err?.response?.status === 401) signedOut.current = true;
      setBell(withoutCircle);
    }
  }, []);

  // Every page change, the first one included
  useEffect(() => {
    read();
  }, [location.pathname, location.search, read]);

  // Every 60 seconds while the tab shows; a tab that shows again reads at once
  useEffect(() => {
    let timer = null;
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const start = () => {
      stop();
      timer = setInterval(() => {
        if (!signedOut.current) read();
      }, REFRESH_MS);
    };
    const onVisibility = () => {
      if (isShowing()) {
        read();
        start();
      } else {
        stop();
      }
    };
    if (isShowing()) start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [read]);

  // Decision 5: the updates shown up to `upTo` are read. On a good reply the dots'
  // "read" changes and the badge drops to the waiting count; replies to reads asked
  // before it are dropped, so they can't bring the old badge back. A failure hides the
  // circle and leaves the dots (the next read shows the true count). Returns true when
  // the server took it.
  const markSeen = useCallback(async (upTo) => {
    const config = requestConfig();
    if (!config || !upTo) return false;
    try {
      const { data } = await axios.post(SEEN_URL, { upTo }, config);
      if (!mounted.current) return false;
      lastUsed.current = lastAsked.current + 1;
      setBell((prev) => markedSeen(prev, upTo, data?.unread));
      return true;
    } catch (err) {
      if (err?.response?.status === 401) signedOut.current = true;
      if (mounted.current) setBell(withoutCircle);
      return false;
    }
  }, []);

  return { bell, markSeen };
};

export default useNotifications;
