// Super Admin: every page available (brief "2026-12-17 Super Admin all pages brief",
// rule 9 and PR SA2). Reads the screen files as text, as payChangeScreen.test.js does:
// - rule 9: every signed-in route in main.jsx lets the main account in ("Admin", which
//   both admin roles route as), or is an employee page the main account reaches another
//   way: the six "See as employee" pages (decision 2(a), PRs SA3 and SA4) and Settings,
//   whose twin is Admin Settings (decision 2). A new page that forgets the main account
//   fails here.
// - SA2: Approvals allows both roles with no page tick; the main account's menu has it
//   after Filing and before Settings, its top bar reads "Approvals", and the page and
//   both menus share one rule (showsApprovals), so an Admin account gets none of it.
// The rule itself (who sees the page) is proved in filingApprovalsScreen.test.js; the
// server's lists in superAdminApprovals.test.js.
import { showsApprovals } from "../../frontend/src/utils/filingApprovals";
import { pageRole } from "../../frontend/src/utils/roles";
import { VIEW_AS_PAGES } from "../../frontend/src/utils/viewAs";

const fs = require("fs");
const path = require("path");

const readFrontend = (file) =>
  fs.readFileSync(path.join(__dirname, "../../frontend/src", file), "utf8");

// The employee pages the main account doesn't open by its own role: "See as employee"
// (decided viii; since SA4 the one list in utils/viewAs.js, which PrivateRoute, the
// menu and the bar read) and Settings (decision 2: its own is Admin Settings)
const SEE_AS_PAGES = VIEW_AS_PAGES;
const EMPLOYEE_ONLY = [...SEE_AS_PAGES, "settings"];

test("SA4: the see-as list is the six pages of decided viii", () => {
  expect(SEE_AS_PAGES).toEqual([
    "dashboard",
    "payroll",
    "payslips",
    "attendance",
    "calendar",
    "filing",
  ]);
});

const roleList = (text) =>
  [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1]);

// Every <Route path="..." element={<PrivateRoute allowedRoles={[...]} ...>} in main.jsx:
// [{ path, roles, pageKey }]
const literalRoutes = (main) =>
  [
    ...main.matchAll(
      /<Route\s+path="([^"]+)"\s+element=\{\s*<PrivateRoute\s+allowedRoles=\{\[([^\]]*)\]\}\s*(?:pageKey="([^"]+)")?\s*>/g,
    ),
  ].map(([, routePath, roles, pageKey]) => ({
    path: routePath,
    roles: roleList(roles),
    pageKey: pageKey ?? null,
  }));

// The Logistics routes come from one list: each entry's own roles, else the default
const logisticsRoutes = (main) => {
  const list = main.match(/const LOGISTICS_ROUTES = \[([\s\S]*?)\n\];/);
  expect(list).not.toBeNull();
  const fallback = main.match(/allowedRoles=\{allowedRoles \|\| \[([^\]]*)\]\}/);
  expect(fallback).not.toBeNull();
  return [...list[1].matchAll(/\{\s*path: "([^"]+)",([\s\S]*?)\n {2}\}/g)].map(
    ([, routePath, rest]) => {
      const own = rest.match(/allowedRoles: \[([^\]]*)\]/);
      return { path: routePath, roles: roleList(own ? own[1] : fallback[1]) };
    },
  );
};

describe("rule 9: the main account can open every signed-in page", () => {
  const main = readFrontend("main.jsx");
  const routes = literalRoutes(main);
  const logistics = logisticsRoutes(main);

  test("every PrivateRoute in main.jsx is read here", () => {
    const guards = main.match(/<PrivateRoute\b/g).length;
    // The literal routes, plus the one inside LOGISTICS_ROUTES.map
    expect(routes.length + 1).toBe(guards);
    expect(logistics.length).toBe(11);
  });

  test("the main account routes as Admin", () => {
    expect(pageRole("Super Admin")).toBe("Admin");
  });

  test('each route allows "Admin", or is an employee page the main account reaches another way', () => {
    for (const route of [...routes, ...logistics]) {
      const reached =
        route.roles.includes("Admin") || EMPLOYEE_ONLY.includes(route.path);
      if (!reached) throw new Error(`/${route.path} is closed to the main account`);
    }
    // The employee-only list holds no page that has opened to Admin meanwhile, and
    // each is a real route
    for (const page of EMPLOYEE_ONLY) {
      const route = routes.find((one) => one.path === page);
      expect(route).toBeDefined();
      expect(route.roles).toEqual(["Employee"]);
    }
  });

  test('Approvals allows "Admin" and "Employee", with no page tick', () => {
    const approvals = routes.find((route) => route.path === "approvals");
    expect(approvals).toEqual({
      path: "approvals",
      roles: ["Admin", "Employee"],
      pageKey: null,
    });
    expect(main).toMatch(/<MainLayout>\s*<Approvals \/>\s*<\/MainLayout>/);
  });
});

describe("SA2: Approvals in the main account's menu, top bar and page", () => {
  test("Sidebar.jsx: both menus add Approvals by showsApprovals; the admin menu after Filing, before Settings", () => {
    const sidebar = readFrontend("components/Sidebar.jsx");
    const admin = sidebar.match(/const adminMenuItems = \[([\s\S]*?)\n {2}\];/);
    expect(admin).not.toBeNull();
    expect(admin[1]).toMatch(
      /key: "admin-filing",[\s\S]*?\},\s*\.\.\.\(showsApprovals\(userData\) \? \[approvalsPage\] : \[\]\),\s*\{\s*name: "Settings",\s*key: "admin-settings",/,
    );
    const employee = sidebar.match(/const userMenuItems = \[([\s\S]*?)\n {2}\];/);
    expect(employee).not.toBeNull();
    expect(employee[1]).toMatch(
      /key: "filing",[\s\S]*?\},\s*\.\.\.\(showsApprovals\(userData\) \? \[approvalsPage\] : \[\]\),\s*\{\s*name: "Settings",\s*key: "settings",/,
    );
    // No count on it (decided ii), and no page tick
    expect(sidebar).toMatch(
      /const approvalsPage = \{\s*name: "Approvals",\s*key: "approvals",\s*path: "\/approvals",\s*icon: <IconRubberStamp stroke=\{1\.75\} \/>,\s*noTick: true,\s*\};/,
    );
    expect(sidebar).not.toContain("userData?.approves");
  });

  test("Header.jsx: the admin titles read \"Approvals\" on /approvals", () => {
    const header = readFrontend("components/Header.jsx");
    const adminTitles = header.match(/const adminMenuTitles = \[([\s\S]*?)\];/);
    expect(adminTitles[1]).toMatch(/name: "Approvals",\s*path: "\/approvals",/);
  });

  test("the page sends anyone showsApprovals refuses home, and reads the role for the main account's view", () => {
    const page = readFrontend("pages/UserPage/Approvals.jsx");
    expect(page).toContain("const approves = showsApprovals(userData);");
    expect(page).toContain("const mainAccount = isMainAccountView(userData);");
    expect(page).toMatch(
      /if \(!approves\) \{\s*return <Navigate to=\{homePath\(userData\?\.role\)\} replace \/>;/,
    );
    // The filing decision goes through the Filing page's route (SA1 rule 3)
    expect(page).toContain("`/api/filing/${kind}/${filing._id}/status`");
    // No browser pop-up
    expect(page).not.toMatch(/\b(alert|confirm|prompt)\(/);
  });

  test("the accounts: the main account in, an Admin account out, employees by approves", () => {
    expect(showsApprovals({ role: "Super Admin", approves: true })).toBe(true);
    expect(showsApprovals({ role: "Admin", approves: true })).toBe(false);
    expect(showsApprovals({ role: "Employee", approves: true })).toBe(true);
    expect(showsApprovals({ role: "Employee", approves: false })).toBe(false);
  });
});
