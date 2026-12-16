import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

// The phone menu (UI remodel U1): at 768 px or narrower the sidebar is a strip of the
// main items, and a group (HR, Logistics) opens its pages in a drop-down panel under
// the strip instead of folding open. Wider screens keep the folding groups.
//
// - A mouse opens a panel by hovering the group and closes it by leaving; a finger
//   or the keyboard (Enter, Space) opens and closes it with the group's button. A
//   mouse click on an open group closes it too, unless hovering opened it a moment
//   ago (the click that follows the hover keeps it open).
// - One panel at a time. A tap or focus outside it, Escape (the focus goes back to
//   the group's button) or picking a page closes it.
// - The panel sits under the group's item, kept inside the screen.
//
// The panel is the group's own .sidebar-submenu, so it lists exactly the pages the
// menu already shows (filterByAccess is not involved here).

const STRIP_QUERY = "(max-width: 768px)"; // the same step as the CSS
const HOVER_CLOSE_MS = 200; // time to move the mouse from the item to its panel
const HOVER_CLICK_MS = 400; // a click this soon after a hover opened the panel keeps it
const SCREEN_EDGE = 8; // the panel keeps this far from the screen's sides

const isStripWidth = () => window.matchMedia(STRIP_QUERY).matches;

const useStripMenu = (sidebarRef, pathname) => {
  const [isStrip, setIsStrip] = useState(isStripWidth);
  // The open panel, with the page it was opened on
  const [open, setOpen] = useState(null);
  const closeTimer = useRef(null);
  const lastPointer = useRef("");
  const hoverOpenedAt = useRef(0);

  // Picking a page, or widening the screen past the strip, closes it (cleared while
  // rendering, so it never shows on the new page or comes back on a later visit)
  if (open && (open.path !== pathname || !isStrip)) setOpen(null);
  const openKey = open && open.path === pathname && isStrip ? open.key : null;

  useEffect(() => {
    const query = window.matchMedia(STRIP_QUERY);
    const onChange = () => setIsStrip(query.matches);
    query.addEventListener("change", onChange);
    return () => {
      query.removeEventListener("change", onChange);
      clearTimeout(closeTimer.current);
    };
  }, []);

  const close = useCallback(() => {
    clearTimeout(closeTimer.current);
    setOpen(null);
  }, []);

  const show = (key) => {
    clearTimeout(closeTimer.current);
    setOpen({ key, path: pathname });
  };

  // While a panel is open: place it, and close it on a tap or focus outside or Escape
  useLayoutEffect(() => {
    const sidebar = sidebarRef.current;
    const button = sidebar?.querySelector('.sidebar-group[aria-expanded="true"]');
    const panel = sidebar?.querySelector(".sidebar-submenu.open");
    if (!openKey || !button || !panel) return undefined;

    const place = () => {
      const widest = document.documentElement.clientWidth - panel.offsetWidth;
      const left = button.getBoundingClientRect().left;
      panel.style.left = `${Math.max(SCREEN_EDGE, Math.min(left, widest - SCREEN_EDGE))}px`;
    };
    const isInside = (node) => button.contains(node) || panel.contains(node);
    const onOutside = (event) => {
      if (!isInside(event.target)) close();
    };
    const onKeyDown = (event) => {
      if (event.key !== "Escape") return;
      close();
      button.focus();
    };

    place();
    sidebar.addEventListener("scroll", place);
    window.addEventListener("resize", place);
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("focusin", onOutside);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      sidebar.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("focusin", onOutside);
      document.removeEventListener("keydown", onKeyDown);
      panel.style.left = "";
    };
  }, [openKey, sidebarRef, close]);

  const hover = (key) => ({
    onPointerEnter: (event) => {
      if (!isStrip || event.pointerType !== "mouse") return;
      if (openKey !== key) hoverOpenedAt.current = Date.now();
      show(key);
    },
    onPointerLeave: (event) => {
      if (isStrip && event.pointerType === "mouse") {
        closeTimer.current = setTimeout(close, HOVER_CLOSE_MS);
      }
    },
  });

  // The group's button. `fold` is the wide screen's open and close.
  const groupProps = (key, fold) => ({
    ...hover(key),
    onPointerDown: (event) => {
      lastPointer.current = event.pointerType;
    },
    onClick: (event) => {
      if (!isStrip) {
        fold();
        return;
      }
      // A closed group opens. An open one closes, except on a mouse click right after
      // hovering opened it, which would otherwise shut it at once.
      const byMouse = event.detail > 0 && lastPointer.current === "mouse";
      const justHovered = Date.now() - hoverOpenedAt.current < HOVER_CLICK_MS;
      if (openKey !== key || (byMouse && justHovered)) show(key);
      else close();
    },
  });

  return { isStrip, openKey, groupProps, panelProps: hover };
};

export default useStripMenu;
