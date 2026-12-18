// See as employee (Super Admin brief "2026-12-17 Super Admin all pages brief", decision
// 2(a), decided vii and viii, PR SA4). The main account opens an employee's own pages,
// read only, from that person's profile:
// - the person comes from GET /api/auth/view-as/:userId ({ user }, in /me's shape) and is
//   kept in UserContext's memory (`viewAs`), never on the server. A page reload keeps it
//   on the same page (SA4 choice 1, Ayber 2026-12-18): this tab's sessionStorage holds
//   only the person's id and the profile to go back to (VIEW_AS_STORAGE_KEY), never
//   their data, and after the reload UserContext reads the person again from the same
//   route (viewAsToRestore says when). Back to admin, a sign-out, a new sign-in, or
//   opening any page that is not one of the six below ends it and clears the key; so
//   does a re-read the server refuses (the Admin Dashboard opens with a red box);
// - the six pages read the person as `userData` (MainLayout gives them a UserContext
//   value of their own, seenContextValue); the sidebar, the top bar and the route guard
//   keep reading the signed-in main account;
// - nothing can be saved: Filing hides its Apply, Edit and Delete buttons, and the
//   server refuses an admin account's filing saves anyway (403 ADMIN_NO_EMPLOYEE_RECORD).
// One definition for the page list, the guard, the menu, the bar's words and the Filing
// reads; backend/tests/viewAsScreen.test.js proves them.
import { homePath, isSuperAdmin } from "./roles";
import { refusalText } from "./feedback";

// The pages seen as the person, in menu order. Each one's route path and page key are
// the same word. Approvals (the main account has its own) and Settings (decision 2) are
// not in it.
export const VIEW_AS_PAGES = [
  "dashboard",
  "payroll",
  "payslips",
  "attendance",
  "calendar",
  "filing",
];

// Where See as employee opens, and where a page the person can't open sends you
export const VIEW_AS_HOME = "/dashboard";

export const VIEW_AS_TEXT = {
  button: "See as employee",
  opening: "Opening...",
  back: "Back to admin",
  barLabel: "See as employee",
  // Shown in the profile's red box when the server gives no words of its own
  loadFailed: "Could not open this employee's pages. Please try again.",
  // Filing, seen as the person: the VL and SL cards could not be read
  creditsFailed: "Could not load the leave credits.",
  // The Admin Dashboard's red box when a reload could not read the person again: these
  // words, then the server's own ("Employee not found.") or restoreFailed
  restoreEnded: "See as employee ended after the reload.",
  restoreFailed: "Open the employee's profile and try again.",
};

// Only the main account has the button and the pages (never a plain Admin)
export const canSeeAsEmployee = (userData) => isSuperAdmin(userData?.role);

export const isViewAsPage = (key) => VIEW_AS_PAGES.includes(key);

// The page key of a seen page's path ("/filing" -> "filing"), or null for any other path
export const viewAsPageOf = (pathname) => {
  const key = String(pathname ?? "").replace(/^\//, "");
  return isViewAsPage(key) ? key : null;
};

// The main account is looking at someone (whichever page is showing)
export const isSeeingAs = (userData, viewAs) =>
  canSeeAsEmployee(userData) && Boolean(viewAs?.user?._id);

// ...and one of the six pages is showing: the bar, the seen menu and the person's data
// are drawn only then
export const isSeeingPage = (userData, viewAs, pathname) =>
  isSeeingAs(userData, viewAs) && viewAsPageOf(pathname) !== null;

// ---------- Surviving a page reload (SA4 choice 1) ----------
// This tab's sessionStorage (gone when the tab closes) keeps { userId, returnTo } under
// one key while seeing: the id to read the person again, and the profile Back to admin
// opens. Storage can be blocked or full, so every read and write is guarded; without it
// a reload simply ends seeing-as, as before.
export const VIEW_AS_STORAGE_KEY = "viewAs";

const tabStorage = () => globalThis.sessionStorage;

// A path inside the portal ("/employees/64b..."), never another site ("//x.com")
const isPortalPath = (value) =>
  typeof value === "string" && value.startsWith("/") && !value.startsWith("//");

export const saveViewAs = (userId, returnTo) => {
  if (typeof userId !== "string" || !userId) return;
  try {
    tabStorage().setItem(
      VIEW_AS_STORAGE_KEY,
      JSON.stringify({
        userId,
        returnTo: isPortalPath(returnTo) ? returnTo : null,
      }),
    );
  } catch {
    // Storage unavailable: a reload ends seeing-as
  }
};

// The kept { userId, returnTo }, or null when there is none or it is unreadable
export const readViewAs = () => {
  let stored = null;
  try {
    stored = tabStorage().getItem(VIEW_AS_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!stored) return null;
  try {
    const kept = JSON.parse(stored);
    if (!kept || typeof kept.userId !== "string" || !kept.userId) return null;
    return {
      userId: kept.userId,
      returnTo: isPortalPath(kept.returnTo) ? kept.returnTo : null,
    };
  } catch {
    return null;
  }
};

export const clearViewAs = () => {
  try {
    tabStorage().removeItem(VIEW_AS_STORAGE_KEY);
  } catch {
    // Storage unavailable: nothing was kept
  }
};

// After a reload: the kept { userId, returnTo } to read again, or null to end seeing-as.
// Only the main account, and only when the reloaded page is one of the six.
export const viewAsToRestore = (userData, kept, pathname) => {
  if (!canSeeAsEmployee(userData)) return null;
  if (!kept?.userId) return null;
  if (viewAsPageOf(pathname) === null) return null;
  return kept;
};

// The read GET /api/auth/view-as/:userId (the profile button and the reload use it)
export const viewAsPath = (userId) =>
  `/api/auth/view-as/${encodeURIComponent(userId)}`;

// The red box after a reload whose re-read failed: "See as employee ended after the
// reload. Employee not found." (a refusal's own words; refusalText's for no reply, a
// fixed line for a server fault)
export const viewAsRestoreFailedText = (error) => {
  const words = refusalText(error, VIEW_AS_TEXT.restoreFailed);
  // The server's words may come without a full stop ("Employee not found")
  return `${VIEW_AS_TEXT.restoreEnded} ${/[.!?]$/.test(words) ? words : `${words}.`}`;
};

// Where that red box shows: the home page the guard sends the main account to
export const viewAsRestoreNotice = (userData, error) => ({
  text: viewAsRestoreFailedText(error),
  path: homePath(userData?.role),
});

// The person's name as their own pages draw it, else the username
export const seenName = (user) => {
  const employee = user?.employee || {};
  return (
    `${employee.firstName ?? ""} ${employee.lastName ?? ""}`.trim() ||
    user?.username ||
    "this employee"
  );
};

// "Seeing the portal as Angelica Ramos (read only)"
export const viewAsBarText = (user) =>
  `Seeing the portal as ${seenName(user)} (read only)`;

// PrivateRoute's answer for an employee route while the main account is looking at
// someone: null when the normal rules apply (not seeing, or not one of the six pages),
// "allow", or "home" when the person's own page access hides that page (as their own
// sign-in would send them to their Dashboard).
export const viewAsRoute = (userData, viewAs, allowedRoles, pageKey) => {
  if (!isSeeingAs(userData, viewAs)) return null;
  if (!isViewAsPage(pageKey)) return null;
  if (!Array.isArray(allowedRoles) || !allowedRoles.includes("Employee")) {
    return null;
  }
  const pages = viewAs.user.allowedPages;
  if (
    `/${pageKey}` === VIEW_AS_HOME ||
    !Array.isArray(pages) ||
    pages.includes(pageKey)
  ) {
    return "allow";
  }
  return "home";
};

// The seen menu: of the employee menu (already cut to the person's page access), only
// the six pages; groups (Logistics), Approvals and Settings drop out
export const viewAsMenu = (items) =>
  (Array.isArray(items) ? items : []).filter(
    (item) => !item.children && isViewAsPage(item.key),
  );

const ignore = () => {};
const ignoreAsync = async () => false;

// The UserContext value the six pages get while seen: the person as `userData`, every
// writer a no-op (nothing seen is ever stored or sent back), `seeingAs: true` for the
// pages that draw differently (Filing), and the signed-in main account as
// `signedInUser`.
export const seenContextValue = (value, seenUser) => ({
  ...value,
  userData: seenUser,
  setUserData: ignore,
  setInitialUserData: ignore,
  refreshUserData: ignoreAsync,
  refreshDataSection: ignoreAsync,
  updateUserDataLocally: ignore,
  updateUserProfilePhoto: ignore,
  seeingAs: true,
  signedInUser: value?.userData ?? null,
});

// Filing, seen as the person: their lists (`?userId=`, main account only) and their
// credits (the admin profile's read). Without an id: the caller's own, as today.
export const filingListPath = (kind, seenId) =>
  seenId
    ? `/api/filing/user-${kind}-requests?userId=${encodeURIComponent(seenId)}`
    : `/api/filing/user-${kind}-requests`;

export const leaveCreditsPath = (seenId) =>
  seenId
    ? `/api/filing/leave-credits/${encodeURIComponent(seenId)}`
    : "/api/filing/leave-credits";

// Filing's Apply, Edit and Delete buttons: never while seen
export const canChangeFilings = (contextValue) => !contextValue?.seeingAs;
