import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

// The phone menu (UI remodel, after U2): at 768 px or narrower the sidebar is a navy
// panel that slides in from the left over the dimmed page when ☰ in the top bar is
// pressed. It holds the same menu as on a desktop (Sidebar.jsx builds it once, so the
// two can never list different pages).
//
// - It closes on picking a page, a tap on the dimmed page, ✕, or Escape; the focus
//   then goes back to ☰. Widening the screen past 768 px closes it too (the focus
//   stays where it is: the sidebar is still there).
// - While it is open the focus moves to ✕, Tab and Shift+Tab go round inside the
//   panel, and the page behind doesn't scroll.
// - It is open only on the history entry it was opened on (`locationKey`, React
//   Router's location.key), so it never shows on the next page, and any move away
//   closes it: picking a page, even the one showing, or the browser's Back.
// - Closed on a phone, the panel is inert: nothing in it can take the focus or be
//   read by a screen reader (an open group's pages set their own visibility, so the
//   panel's visibility: hidden alone doesn't hide them). It is never inert on a
//   wider screen, and it is a labelled modal dialog only while it is open.

const PHONE_QUERY = "(max-width: 768px)"; // the same step as the CSS

// What Tab can land on inside the panel
const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

// The pages of a closed group are hidden (visibility), so Tab skips them
const canFocus = (element) =>
  element.getClientRects().length > 0 &&
  window.getComputedStyle(element).visibility !== "hidden";

const isPhoneWidth = () => window.matchMedia(PHONE_QUERY).matches;

const usePhoneMenu = (locationKey) => {
  const [isPhone, setIsPhone] = useState(isPhoneWidth);
  // The history entry the panel was opened on (null: closed)
  const [openOn, setOpenOn] = useState(null);
  const buttonRef = useRef(null); // ☰
  const panelRef = useRef(null); // the sidebar
  const closeRef = useRef(null); // ✕
  const wasOpen = useRef(false);

  // A new page, or a screen wider than a phone, closes it (cleared while rendering,
  // so it never shows on the new page or comes back on a later visit)
  if (openOn !== null && (openOn !== locationKey || !isPhone)) setOpenOn(null);
  const isOpen = isPhone && openOn === locationKey;

  useEffect(() => {
    const query = window.matchMedia(PHONE_QUERY);
    const onChange = () => setIsPhone(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  const open = () => setOpenOn(locationKey);
  const close = useCallback(() => setOpenOn(null), []);

  // Closed on a phone: the focus goes back to ☰
  useEffect(() => {
    if (wasOpen.current && !isOpen && isPhone) {
      buttonRef.current?.focus({ preventScroll: true });
    }
    wasOpen.current = isOpen;
  }, [isOpen, isPhone]);

  // Closed on a phone: inert. Set before paint and before the effect below puts the
  // focus on ✕. (A DOM property, not a JSX attribute: React 18 has no inert prop.)
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (panel) panel.inert = isPhone && !isOpen;
  }, [isPhone, isOpen]);

  // Open: the page's item in view, the focus on ✕, Tab kept inside, Escape closes,
  // and the page behind doesn't scroll
  useEffect(() => {
    const panel = panelRef.current;
    if (!isOpen || !panel) return undefined;

    const list = panel.querySelector("nav");
    const current = list?.querySelector('[aria-current="page"]');
    if (current) {
      const box = list.getBoundingClientRect();
      const { top, bottom } = current.getBoundingClientRect();
      if (bottom > box.bottom) list.scrollTop += bottom - box.bottom;
      else if (top < box.top) list.scrollTop -= box.top - top;
    }
    closeRef.current?.focus({ preventScroll: true });

    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== "Tab") return;
      const items = [...panel.querySelectorAll(FOCUSABLE)].filter(canFocus);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = panel.contains(active);
      if (event.shiftKey && (active === first || !inside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !inside)) {
        event.preventDefault();
        first.focus();
      }
    };

    const root = document.documentElement;
    root.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      root.style.overflow = "";
    };
  }, [isOpen, close]);

  // Open (only ever on a phone) the panel is a modal dialog; closed, or on a wider
  // screen, it is the plain sidebar
  const panelProps = isOpen
    ? { role: "dialog", "aria-modal": "true", "aria-label": "Menu" }
    : {};

  return { isOpen, open, close, buttonRef, panelRef, closeRef, panelProps };
};

export default usePhoneMenu;
