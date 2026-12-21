import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import PropTypes from "prop-types";
import { IconBell } from "@tabler/icons-react";
import useNotifications from "../useNotifications";
import {
  BELL_TEXT,
  badgeText,
  bellLabel,
  manilaTimeText,
  seenUpTo,
} from "../../utils/notifications";

const PANEL_ID = "notification-panel";

// A row of the panel: a link to its page (React Router, so the app doesn't reload) that
// closes the panel, or plain words when the server sent no usable link
const PanelRow = ({ link, className, onPick, children }) =>
  link ? (
    <Link to={link} className={className} onClick={onPick}>
      {children}
    </Link>
  ) : (
    <div className={className}>{children}</div>
  );

PanelRow.propTypes = {
  link: PropTypes.string,
  className: PropTypes.string.isRequired,
  onPick: PropTypes.func.isRequired,
  children: PropTypes.node,
};

// The notification bell in the top bar (plan "notification bell", 2026-12-18, PR N2),
// left of the first name. Header.jsx owns whether it is open, so opening it closes the
// profile menu and the other way round (choice h).
// - The red circle is the server's badge: none at 0, "9+" above 9 (decision 7).
// - The panel drops under the bar, 360 px wide (the screen's full width on a phone,
//   decision 8), with "Waiting on you" and "Updates"; a part with no rows is left out,
//   and with neither the panel says "Nothing waiting and no updates.".
// - Opening it with unread updates marks them read on the server (POST /seen, up to
//   the newest one shown) and the badge drops to the waiting count; their dots stay
//   until the panel closes (decision 5).
// - A row opens its page and closes the panel. Escape and a click outside close it;
//   Escape puts the focus back on the bell, as the profile menu does.
function NotificationBell({ open, onToggle, onClose }) {
  const { bell, markSeen } = useNotifications();
  const buttonRef = useRef(null);
  const panelRef = useRef(null);
  // The updates that were unread while the panel is open: they keep their dot until it
  // closes, though the server has them read by then
  const [dotted, setDotted] = useState([]);
  // The "seen" time already sent while this panel is open (or refused): not sent twice
  const sentUpTo = useRef(null);

  // Open with unread updates: dot them, and tell the server they were seen. A later read
  // that brings a newer unread update while it is open does the same for that one.
  useEffect(() => {
    if (!open) {
      setDotted((prev) => (prev.length ? [] : prev));
      sentUpTo.current = null;
      return;
    }
    const unreadIds = bell.updates
      .filter((row) => !row.read)
      .map((row) => row.id);
    if (!unreadIds.length) return;
    setDotted((prev) => {
      const missing = unreadIds.filter((id) => !prev.includes(id));
      return missing.length ? [...prev, ...missing] : prev;
    });
    const upTo = seenUpTo(bell.updates);
    if (!upTo || sentUpTo.current === upTo) return;
    sentUpTo.current = upTo;
    markSeen(upTo);
  }, [open, bell.updates, markSeen]);

  // A click outside the bell and its panel closes it (the focus stays where the click
  // put it)
  useEffect(() => {
    if (!open) return undefined;
    const handleClickOutside = (event) => {
      if (panelRef.current?.contains(event.target)) return;
      if (buttonRef.current?.contains(event.target)) return;
      onClose();
    };
    document.addEventListener("click", handleClickOutside);
    return () => {
      document.removeEventListener("click", handleClickOutside);
    };
  }, [open, onClose]);

  // Escape closes it and puts the focus back on the bell
  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        onClose();
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  const shownBadge = badgeText(bell.badge);
  const isEmpty = bell.waiting.length === 0 && bell.updates.length === 0;

  return (
    <div className="notification-bell">
      <button
        type="button"
        className="notification-toggle"
        ref={buttonRef}
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={open ? PANEL_ID : undefined}
        aria-label={bellLabel(bell.badge)}
      >
        <IconBell stroke={1.75} width={22} height={22} aria-hidden="true" />
        {shownBadge && (
          <span className="notification-badge" aria-hidden="true">
            {shownBadge}
          </span>
        )}
      </button>
      {open && (
        <div
          className="notification-panel"
          id={PANEL_ID}
          ref={panelRef}
          role="region"
          aria-label={BELL_TEXT.label}
        >
          {isEmpty && <p className="notification-empty">{BELL_TEXT.empty}</p>}

          {bell.waiting.length > 0 && (
            <section className="notification-section">
              <h4 className="notification-heading">
                {BELL_TEXT.waitingHeading}
              </h4>
              <ul className="notification-list">
                {bell.waiting.map((row, index) => (
                  <li key={row.kind || `waiting-${index}`}>
                    <PanelRow
                      link={row.link}
                      className="notification-row notification-waiting"
                      onPick={onClose}
                    >
                      <span className="notification-text">{row.text}</span>
                    </PanelRow>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {bell.updates.length > 0 && (
            <section className="notification-section">
              <h4 className="notification-heading">
                {BELL_TEXT.updatesHeading}
              </h4>
              <ul className="notification-list">
                {bell.updates.map((row) => {
                  const unread = !row.read || dotted.includes(row.id);
                  const when = manilaTimeText(row.createdAt);
                  return (
                    <li key={row.id}>
                      <PanelRow
                        link={row.link}
                        className={`notification-row notification-update${
                          unread ? " unread" : ""
                        }`}
                        onPick={onClose}
                      >
                        <span className="notification-dot" aria-hidden="true" />
                        <span className="notification-body">
                          <span className="notification-text">
                            {unread && (
                              <span className="notification-sr-only">
                                {BELL_TEXT.unread}
                              </span>
                            )}
                            {row.text}
                          </span>
                          {when && (
                            <time
                              className="notification-time"
                              dateTime={String(row.createdAt)}
                            >
                              {when}
                            </time>
                          )}
                        </span>
                      </PanelRow>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

NotificationBell.propTypes = {
  open: PropTypes.bool.isRequired,
  onToggle: PropTypes.func.isRequired,
  onClose: PropTypes.func.isRequired,
};

export default NotificationBell;
