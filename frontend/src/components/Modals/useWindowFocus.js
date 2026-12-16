import { useEffect } from "react";

// What can take the focus when a window opens: its first field or button
const FOCUSABLE = [
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "button:not([disabled])",
].join(", ");

// The shared windows' focus (UI remodel U0, choice 35, built in U1): when a window
// opens, the focus moves to its first field or button (Cancel in Confirm and Delete, OK
// in Success); when it closes, the focus goes back to what had it before, normally the
// button that opened it. If that button is gone (a removed row, a closed menu), the
// focus is left where the browser puts it. Neither move scrolls the page.
//
// `windowRef` is a ref on the window's outer .modal element.
const useWindowFocus = (windowRef) => {
  useEffect(() => {
    const opener = document.activeElement;
    windowRef.current?.querySelector(FOCUSABLE)?.focus({ preventScroll: true });

    return () => {
      if (
        opener instanceof HTMLElement &&
        opener !== document.body &&
        opener.isConnected
      ) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [windowRef]);
};

export default useWindowFocus;
