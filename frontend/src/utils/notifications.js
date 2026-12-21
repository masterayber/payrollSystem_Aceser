// The notification bell in the top bar (plan "notification bell", 2026-12-18, PR N2):
// the rules behind the bell and its panel, as plain functions with no React, so the Jest
// suite can prove them (backend/tests/notificationsScreen.test.js). The server sends the
// rows ready to show (backend/utils/notifications.js, PR N1); these helpers only read
// its reply safely, write the badge and the Manila times, pick the "seen" time, and pick
// the tab a page opens on from the address (choice i).
import { APPROVAL_TABS } from "./filingApprovals";
import { PAY_TAB, showsPayTab } from "./payChange";
import { pageTabs } from "./payChangesPage";

// ---- The routes and the refresh ----

export const NOTIFICATIONS_URL = "/api/notifications";
export const SEEN_URL = "/api/notifications/seen";

// Decision 4: a read on every page change and every 60 seconds while the tab is showing
export const REFRESH_MS = 60 * 1000;

// ---- The words on screen ----

export const BELL_TEXT = {
  label: "Notifications",
  labelWithCount: (badge) => `Notifications, ${badge} new`,
  waitingHeading: "Waiting on you",
  updatesHeading: "Updates",
  empty: "Nothing waiting and no updates.",
  // Read out before an unread update's words (the dot is only drawn)
  unread: "New: ",
};

// ---- Reading the server's reply ----

const text = (value) => (typeof value === "string" ? value.trim() : "");

// A count: a whole number above 0, else 0 (missing, null, negative, not a number)
export const countOf = (value) =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;

// A link the panel may open: a path inside the portal ("/approvals?tab=leave"). Anything
// else ("//elsewhere", "https://...", missing) is null, and the row shows without a link.
export const safeLink = (link) => {
  const value = text(link);
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  return value;
};

// A moment from the server as a Date, or null for a missing or bad one
const toDate = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

// The bell's data from GET /api/notifications, with every part checked: rows without
// words are dropped, counts and the badge are whole numbers (0 when bad). The server
// already sends the newest 20 updates, newest first; the order is kept.
export const readBell = (data) => {
  const waiting = (Array.isArray(data?.waiting) ? data.waiting : [])
    .filter((row) => text(row?.text) && countOf(row?.count) > 0)
    .map((row) => ({
      kind: text(row.kind),
      count: countOf(row.count),
      text: text(row.text),
      link: safeLink(row.link),
    }));
  const updates = (Array.isArray(data?.updates) ? data.updates : [])
    .filter((row) => text(row?.text))
    .map((row, index) => ({
      id: text(row._id) || `update-${index}`,
      kind: text(row.kind),
      text: text(row.text),
      link: safeLink(row.link),
      createdAt: row.createdAt ?? null,
      read: row.read !== false,
    }));
  return { waiting, updates, badge: countOf(data?.badge) };
};

// The panel before the first reply, and after a failed first read
export const EMPTY_BELL = { waiting: [], updates: [], badge: 0 };

// ---- The badge (decision 7) ----

// The words in the red circle: "" (no circle) at 0 or a missing or bad number, "1" to
// "9", then "9+"
export const badgeText = (badge) => {
  const count = countOf(badge);
  if (count === 0) return "";
  return count > 9 ? "9+" : String(count);
};

// What a screen reader says for the bell: "Notifications, 3 new" or "Notifications"
export const bellLabel = (badge) => {
  const shown = badgeText(badge);
  return shown ? BELL_TEXT.labelWithCount(shown) : BELL_TEXT.label;
};

// The waiting rows' counts added up: the badge once every update is read
export const waitingTotal = (waiting) =>
  (Array.isArray(waiting) ? waiting : []).reduce(
    (sum, row) => sum + countOf(row?.count),
    0,
  );

// ---- Updates: Manila time and "seen" ----

const MANILA_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Manila",
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

// Choice f: "Fri Dec 18, 10:42 AM" in Manila time, whatever the computer's own zone; ""
// for a missing or bad moment. Built from the parts, so it never depends on the commas
// and spaces a browser puts between them.
export const manilaTimeText = (at) => {
  const date = toDate(at);
  if (!date) return "";
  const part = Object.fromEntries(
    MANILA_PARTS.formatToParts(date).map(({ type, value }) => [type, value]),
  );
  return `${part.weekday} ${part.month} ${part.day}, ${part.hour}:${part.minute} ${part.dayPeriod}`;
};

// True when any update shown is still unread
export const hasUnread = (updates) =>
  (Array.isArray(updates) ? updates : []).some((row) => row?.read === false);

// Decision 5: opening the panel marks the updates shown as read, up to the newest one's
// time (an update made after that stays unread, rule 10). The newest createdAt of the
// list as an ISO string, or null when it has none with a good date.
export const seenUpTo = (updates) => {
  let newest = null;
  (Array.isArray(updates) ? updates : []).forEach((row) => {
    const date = toDate(row?.createdAt);
    if (date && (!newest || date > newest)) newest = date;
  });
  return newest ? newest.toISOString() : null;
};

// After POST /seen: the updates made up to `upTo` read, and the badge the waiting count
// plus whatever the server still counts unread ({ unread })
export const markedSeen = (bell, upTo, unread) => {
  const limit = toDate(upTo);
  const updates = (bell?.updates || []).map((row) => {
    const date = toDate(row.createdAt);
    return limit && date && date <= limit ? { ...row, read: true } : row;
  });
  return {
    ...bell,
    updates,
    badge: waitingTotal(bell?.waiting) + countOf(unread),
  };
};

// ---- The tab a page opens on, from the address (choice i) ----

// `?tab=<key>` when the key is one of `keys` (the tabs this account has), else null and
// the page opens as it always did
export const tabFromAddress = (search, keys) => {
  let wanted = "";
  try {
    wanted = new URLSearchParams(typeof search === "string" ? search : "").get("tab") || "";
  } catch {
    return null;
  }
  return Array.isArray(keys) && keys.includes(wanted) ? wanted : null;
};

// Approvals: Leave and Overtime for everyone who has the page; Pay changes only for a pay
// step holder and the main account (showsPayTab)
export const approvalsTabKeys = (userData) =>
  [...APPROVAL_TABS, ...(showsPayTab(userData) ? [PAY_TAB] : [])].map(
    (tab) => tab.key,
  );

export const approvalsTabFromAddress = (search, userData) =>
  tabFromAddress(search, approvalsTabKeys(userData));

// Pay Changes: Returned to you, Open, Decided; To approve for the main account only
export const payChangesTabFromAddress = (search, userData) =>
  tabFromAddress(
    search,
    pageTabs(userData).map((tab) => tab.key),
  );
