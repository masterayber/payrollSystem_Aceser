// See as employee, the screens (Super Admin brief "2026-12-17 Super Admin all pages
// brief", decision 2(a), decided vii and viii, PR SA4; frontend/src/utils/viewAs.js).
// - The helpers: who gets the button (the main account only), which pages open while
//   seeing and which send to the Dashboard, the seen menu (six items at most, by the
//   person's own page access), the bar's words, the read-only UserContext value, and
//   the Filing reads by the person's id.
// - The screen files, read as text (as superAdminPages.test.js does): the profile
//   button, PrivateRoute and MainLayout using the helpers, the person kept in memory
//   only, and Filing drawing no Apply, Edit or Delete while seen.
// The server side (GET /api/auth/view-as/:userId, `?userId=` lists, admin filing saves
// refused) is proved in viewAsApi.test.js.
import {
  VIEW_AS_HOME,
  VIEW_AS_PAGES,
  VIEW_AS_TEXT,
  canChangeFilings,
  canSeeAsEmployee,
  filingListPath,
  isSeeingAs,
  isSeeingPage,
  isViewAsPage,
  leaveCreditsPath,
  seenContextValue,
  seenName,
  viewAsBarText,
  viewAsMenu,
  viewAsPageOf,
  viewAsRoute,
} from "../../frontend/src/utils/viewAs";

const fs = require("fs");
const path = require("path");

const readFrontend = (file) =>
  fs.readFileSync(path.join(__dirname, "../../frontend/src", file), "utf8");

const MAIN = { _id: "m1", role: "Super Admin", username: "admin" };
const ADMIN = { _id: "a1", role: "Admin", username: "demo.admin" };
const EMPLOYEE = { _id: "e9", role: "Employee", username: "msantos" };

const ANGELICA = {
  _id: "64b000000000000000000001",
  role: "Employee",
  username: "aramos",
  employee: { firstName: "Angelica", lastName: "Ramos" },
  allowedPages: ["dashboard", "payslips", "attendance", "calendar", "filing", "settings"],
  leaveRequests: [{ _id: "l1", status: "Pending" }],
  overtimeRequests: [],
};

const SEEING = { user: ANGELICA, returnTo: `/employees/${ANGELICA._id}` };

describe("who may see as an employee", () => {
  test("the main account only; a plain Admin and an employee never", () => {
    expect(canSeeAsEmployee(MAIN)).toBe(true);
    expect(canSeeAsEmployee(ADMIN)).toBe(false);
    expect(canSeeAsEmployee(EMPLOYEE)).toBe(false);
    expect(canSeeAsEmployee(null)).toBe(false);
  });

  test("seeing needs the main account and a person with an id", () => {
    expect(isSeeingAs(MAIN, SEEING)).toBe(true);
    expect(isSeeingAs(MAIN, null)).toBe(false);
    expect(isSeeingAs(MAIN, { user: {} })).toBe(false);
    // A state left behind never makes another account "see"
    expect(isSeeingAs(ADMIN, SEEING)).toBe(false);
    expect(isSeeingAs(EMPLOYEE, SEEING)).toBe(false);
  });
});

describe("the six pages (decided viii)", () => {
  test("Dashboard, Payroll, Pay Slips, Attendance, Calendar and Filing; no Approvals or Settings", () => {
    expect(VIEW_AS_PAGES).toEqual([
      "dashboard",
      "payroll",
      "payslips",
      "attendance",
      "calendar",
      "filing",
    ]);
    expect(isViewAsPage("approvals")).toBe(false);
    expect(isViewAsPage("settings")).toBe(false);
    expect(isViewAsPage("admin-dashboard")).toBe(false);
    expect(VIEW_AS_HOME).toBe("/dashboard");
  });

  test("a path is a seen page only when it is exactly one of them", () => {
    expect(viewAsPageOf("/filing")).toBe("filing");
    expect(viewAsPageOf("/dashboard")).toBe("dashboard");
    expect(viewAsPageOf("/admin-filing")).toBeNull();
    expect(viewAsPageOf("/employees/64b000000000000000000001")).toBeNull();
    expect(viewAsPageOf("/approvals")).toBeNull();
    expect(viewAsPageOf(undefined)).toBeNull();
  });

  test("the bar and the seen menu show only on those pages", () => {
    expect(isSeeingPage(MAIN, SEEING, "/attendance")).toBe(true);
    expect(isSeeingPage(MAIN, SEEING, "/admin-dashboard")).toBe(false);
    expect(isSeeingPage(MAIN, null, "/attendance")).toBe(false);
    expect(isSeeingPage(ADMIN, SEEING, "/attendance")).toBe(false);
  });
});

describe("PrivateRoute while seeing (viewAsRoute)", () => {
  const employeeOnly = ["Employee"];

  test("a page the person may open opens; one their access hides goes to the Dashboard", () => {
    expect(viewAsRoute(MAIN, SEEING, employeeOnly, "filing")).toBe("allow");
    expect(viewAsRoute(MAIN, SEEING, employeeOnly, "payslips")).toBe("allow");
    // Payroll is not in Angelica's page access
    expect(viewAsRoute(MAIN, SEEING, employeeOnly, "payroll")).toBe("home");
    // The Dashboard always opens, as for the person's own sign-in
    const noDashboardTick = { user: { ...ANGELICA, allowedPages: ["filing"] } };
    expect(viewAsRoute(MAIN, noDashboardTick, employeeOnly, "dashboard")).toBe(
      "allow",
    );
    // An unloaded list lets the page open, as PrivateRoute does today
    const noList = { user: { ...ANGELICA, allowedPages: undefined } };
    expect(viewAsRoute(MAIN, noList, employeeOnly, "payroll")).toBe("allow");
  });

  test("every other case keeps the normal rules (null)", () => {
    // Not seeing
    expect(viewAsRoute(MAIN, null, employeeOnly, "filing")).toBeNull();
    // A plain Admin, an employee
    expect(viewAsRoute(ADMIN, SEEING, employeeOnly, "filing")).toBeNull();
    expect(viewAsRoute(EMPLOYEE, SEEING, employeeOnly, "filing")).toBeNull();
    // Settings and Approvals, and the admin pages
    expect(viewAsRoute(MAIN, SEEING, employeeOnly, "settings")).toBeNull();
    expect(viewAsRoute(MAIN, SEEING, ["Admin", "Employee"], undefined)).toBeNull();
    expect(viewAsRoute(MAIN, SEEING, ["Admin"], "admin-filing")).toBeNull();
  });
});

describe("the seen menu (viewAsMenu)", () => {
  const items = [
    { key: "dashboard" },
    { key: "payroll" },
    { key: "payslips" },
    { key: "attendance" },
    { key: "logistics", children: [{ key: "logistics-dashboard" }] },
    { key: "calendar" },
    { key: "filing" },
    { key: "approvals", noTick: true },
    { key: "settings" },
  ];

  test("keeps the six pages in order and drops Logistics, Approvals and Settings", () => {
    expect(viewAsMenu(items).map((item) => item.key)).toEqual(VIEW_AS_PAGES);
  });

  test("keeps only what the person's access left in the list", () => {
    const cut = items.filter((item) => item.key !== "payroll");
    expect(viewAsMenu(cut).map((item) => item.key)).toEqual([
      "dashboard",
      "payslips",
      "attendance",
      "calendar",
      "filing",
    ]);
    expect(viewAsMenu(undefined)).toEqual([]);
  });
});

describe("the bar's words", () => {
  test("Seeing the portal as <name> (read only)", () => {
    expect(viewAsBarText(ANGELICA)).toBe(
      "Seeing the portal as Angelica Ramos (read only)",
    );
    expect(VIEW_AS_TEXT.back).toBe("Back to admin");
    expect(VIEW_AS_TEXT.button).toBe("See as employee");
  });

  test("the username when the record has no name", () => {
    expect(seenName({ username: "newhire", employee: {} })).toBe("newhire");
    expect(seenName({ username: "newhire" })).toBe("newhire");
    expect(seenName(null)).toBe("this employee");
  });
});

describe("the seen pages' UserContext value (seenContextValue)", () => {
  test("the person as userData, the main account kept as signedInUser, nothing written", async () => {
    const calls = [];
    const root = {
      userData: MAIN,
      loading: false,
      setUserData: () => calls.push("setUserData"),
      refreshDataSection: async () => calls.push("refreshDataSection"),
      refreshUserData: async () => calls.push("refreshUserData"),
      updateUserDataLocally: () => calls.push("updateUserDataLocally"),
      updateUserProfilePhoto: () => calls.push("updateUserProfilePhoto"),
      setInitialUserData: () => calls.push("setInitialUserData"),
    };
    const seen = seenContextValue(root, ANGELICA);

    expect(seen.userData).toBe(ANGELICA);
    expect(seen.signedInUser).toBe(MAIN);
    expect(seen.seeingAs).toBe(true);
    expect(seen.loading).toBe(false);

    seen.setUserData({});
    seen.updateUserDataLocally({});
    seen.updateUserProfilePhoto("x.png");
    seen.setInitialUserData({});
    expect(await seen.refreshDataSection()).toBe(false);
    expect(await seen.refreshUserData()).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe("Filing, seen as the person", () => {
  test("lists by ?userId= and credits by the profile's route; the caller's own without an id", () => {
    expect(filingListPath("leave", ANGELICA._id)).toBe(
      `/api/filing/user-leave-requests?userId=${ANGELICA._id}`,
    );
    expect(filingListPath("overtime", ANGELICA._id)).toBe(
      `/api/filing/user-overtime-requests?userId=${ANGELICA._id}`,
    );
    expect(leaveCreditsPath(ANGELICA._id)).toBe(
      `/api/filing/leave-credits/${ANGELICA._id}`,
    );
    expect(filingListPath("leave", null)).toBe("/api/filing/user-leave-requests");
    expect(leaveCreditsPath(null)).toBe("/api/filing/leave-credits");
  });

  test("no Apply, Edit or Delete while seen; an employee's own page keeps them", () => {
    expect(canChangeFilings({ seeingAs: true })).toBe(false);
    expect(canChangeFilings({ userData: ANGELICA })).toBe(true);
    expect(canChangeFilings(undefined)).toBe(true);
  });

  test("Filing.jsx: the buttons and the own-list reload sit behind the read-only test", () => {
    const page = readFrontend("pages/UserPage/Filing.jsx");
    expect(page).toContain("const canChange = canChangeFilings(userContext);");
    expect(page).toMatch(
      /\{canChange && \(\s*<div className="application-container">/,
    );
    expect(page).toContain('{canChange && user.status === "Pending" && (');
    expect(page).toContain('{canChange && overtime.status === "Pending" && (');
    expect(page).toContain("if (!seenId) refreshFilingData();");
    expect(page).toContain('API.get(filingListPath("leave", seenId))');
    expect(page).toContain('API.get(filingListPath("overtime", seenId))');
    expect(page).toContain("API.get(leaveCreditsPath(seenId))");
    // The form reads live in the windows, which only Apply and Edit open
    expect(page).not.toContain("/reliever-options");
    expect(page).not.toContain("/leave-form");
  });
});

describe("the screen files", () => {
  test("the profile's button: the main account only, opening the Dashboard in one transition", () => {
    const profile = readFrontend("pages/AdminPage/EmployeeProfile.jsx");
    expect(profile).toContain("const canSeeAs = canSeeAsEmployee(userData);");
    expect(profile).toMatch(/\{canSeeAs && \(\s*<button/);
    expect(profile).toContain("`/api/auth/view-as/${userId}`");
    expect(profile).toMatch(
      /startTransition\(\(\) => \{\s*startViewAs\(data\.user, `\/employees\/\$\{userId\}`\);\s*navigate\(VIEW_AS_HOME\);/,
    );
    // A refusal shows in the page's red box (the view-as route answers { message })
    expect(profile).toContain(
      "setErrorMessage(refusalText(error, VIEW_AS_TEXT.loadFailed));",
    );
  });

  test("PrivateRoute asks viewAsRoute before the role rule", () => {
    const guard = readFrontend("components/PrivateRoute.jsx");
    const seenAt = guard.indexOf("viewAsRoute(userData, viewAs, allowedRoles, pageKey)");
    const roleAt = guard.indexOf("const role = pageRole(userData.role);");
    expect(seenAt).toBeGreaterThan(-1);
    expect(seenAt).toBeLessThan(roleAt);
    // ...and after the temporary-password rule
    expect(guard.indexOf("userData.mustChangePassword")).toBeLessThan(seenAt);
  });

  test("MainLayout: the bar, Back to admin, the person's value for the page only, and leaving ends it", () => {
    const layout = readFrontend("layouts/MainLayout.jsx");
    expect(layout).toContain("isSeeingPage(userData, viewAs, location.pathname)");
    expect(layout).toContain("{viewAsBarText(viewAs.user)}");
    expect(layout).toContain("{VIEW_AS_TEXT.back}");
    expect(layout).toMatch(
      /<UserContext\.Provider value=\{seenContextValue\(context, viewAs\.user\)\}>\s*\{children\}\s*<\/UserContext\.Provider>/,
    );
    expect(layout).toContain("if (viewAs && !seeing) endViewAs();");
    // The sidebar and the top bar sit outside the person's value
    expect(layout.indexOf("<Sidebar")).toBeLessThan(
      layout.indexOf("<UserContext.Provider"),
    );
    expect(layout.indexOf("<Header")).toBeLessThan(
      layout.indexOf("<UserContext.Provider"),
    );
  });

  test("UserContext keeps the person in memory only, and a sign-in or sign-out drops it", () => {
    const context = readFrontend("context/UserContext.jsx");
    expect(context).toContain("const [viewAs, setViewAs] = useState(null);");
    expect(context).not.toMatch(/(localStorage|sessionStorage)\.setItem\([^)]*viewAs/i);
    const clear = context.match(/const clearSession = useCallback\(([\s\S]*?)\}, \[\]\);/);
    expect(clear[1]).toContain("setViewAs(null);");
    const signIn = context.match(/const setInitialUserData = useCallback\(([\s\S]*?)\}, \[\]\);/);
    expect(signIn[1]).toContain("setViewAs(null);");
  });

  test("the six routes in main.jsx use their path as the page key, which the guard reads", () => {
    const main = readFrontend("main.jsx");
    for (const page of VIEW_AS_PAGES) {
      expect(main).toMatch(
        new RegExp(
          `<Route\\s+path="${page}"\\s+element=\\{\\s*<PrivateRoute\\s+allowedRoles=\\{\\["Employee"\\]\\}\\s*pageKey="${page}"`,
        ),
      );
    }
  });

  test("Sidebar and Header: the seen menu and the employee titles while seeing", () => {
    const sidebar = readFrontend("components/Sidebar.jsx");
    expect(sidebar).toContain(
      "viewAsMenu(filterByAccess(userMenuItems, seenUser.allowedPages))",
    );
    const header = readFrontend("components/Header.jsx");
    expect(header).toContain(
      "isAdminRole(role) && !seeing ? adminMenuTitles : userMenuTitles",
    );
  });
});
