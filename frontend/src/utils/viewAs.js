// See as employee (Super Admin brief "2026-12-17 Super Admin all pages brief", decision
// 2(a), decided vii and viii, PR SA4). The main account opens an employee's own pages,
// read only, from that person's profile:
// - the person comes from GET /api/auth/view-as/:userId ({ user }, in /me's shape) and is
//   kept in UserContext's memory only (`viewAs`), never in storage and never on the
//   server: a page reload, a sign-out or Back to admin ends it; so does opening any page
//   that is not one of the six below;
// - the six pages read the person as `userData` (MainLayout gives them a UserContext
//   value of their own, seenContextValue); the sidebar, the top bar and the route guard
//   keep reading the signed-in main account;
// - nothing can be saved: Filing hides its Apply, Edit and Delete buttons, and the
//   server refuses an admin account's filing saves anyway (403 ADMIN_NO_EMPLOYEE_RECORD).
// One definition for the page list, the guard, the menu, the bar's words and the Filing
// reads; backend/tests/viewAsScreen.test.js proves them.
import { isSuperAdmin } from "./roles";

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
