// Who may call which pay change route (pay change approval, PR C2; routes/payChanges.js):
// N1 the "pay-changes" tick, N2 the Admin's pay list, N3 its own linked employee, N4 and
// decision 11 (an Admin whose linked employee holds a step starts no round), C1's rule
// that a linked employee never decides a request their Admin account sent in any round,
// N6 (an approver sees only what reached their step), N7 (no amount for someone off the
// pay list), PC6 (Admin accounts never decide a step), and the 13th month effect's tick.
// The flows and figures are payChangeApi.test.js.
jest.mock("../utils/nodemailer", () => jest.fn().mockResolvedValue());

const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const { MongoMemoryServer } = require("mongodb-memory-server");

const app = require("../app");
const User = require("../models/authUsers");
const Employee = require("../models/employees");
const Settings = require("../models/settings");
const Dropdown = require("../models/dropdownOption");
const ActivityLog = require("../models/activityLog");
const PayChangeRequest = require("../models/payChangeRequest");
const BasicPayChange = require("../models/basicPayChange");
const { PAGES, ADMIN_DEFAULT_PAGE_KEYS } = require("../config/pages");
const { getAllowedPages } = require("../utils/pageAccess");
const { MESSAGES } = require("../utils/payChange");

let mongo;
let boss;
const db = {};

const day = (key) => new Date(`${key}T00:00:00Z`);

const tokenFor = (user) =>
  jwt.sign(
    { userId: String(user._id), role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "1h" },
  );

const account = async (fields) => {
  const [user] = await User.insertMany([
    {
      password: "not-used-to-sign-in",
      email: `${fields.username}@example.com`,
      status: "Active",
      ...fields,
    },
  ]);
  return { user, id: String(user._id), token: tokenFor(user) };
};

let lastNumber = 0;
const employee = async (username, fullName, department, position, job = {}) => {
  const [firstName, lastName] = fullName.split(" ");
  lastNumber += 1;
  const who = await account({ username, role: "Employee" });
  await Employee.create({
    userId: who.id,
    firstName,
    lastName,
    employeeId: `AC-${String(lastNumber).padStart(3, "0")}`,
    email: who.user.email,
    role: "Employee",
  });
  await Settings.create({
    userId: who.id,
    general: {
      jobDescription: {
        designation: "Head Office",
        department,
        position,
        employmentType: "Regular",
        startDate: day("2025-01-06"),
        basicPay: 30000,
        ...job,
      },
    },
  });
  return { ...who, name: fullName };
};

// An Admin account with these ticks and this pay list
const admin = (username, pageAccess, payList = [], extra = {}) =>
  account({
    username,
    role: "Admin",
    firstName: username,
    lastName: "Admin",
    pageAccess,
    payAccess: payList.map((who) => who.id),
    ...extra,
  });

const call = (method, url, who, body) => {
  const req = request(app)[method](url);
  if (who) req.set({ Authorization: `Bearer ${who.token}` });
  return body === undefined ? req : req.send(body);
};

const EXAMPLE_A = {
  amount: 24000,
  effectiveFrom: "2026-10-11",
  reason: "Yearly review",
};
const send = (who, by = boss, body = EXAMPLE_A) =>
  call("post", "/api/pay-changes", by, { userId: who.id, ...body });
const sent = async (who, by = boss, body = EXAMPLE_A) => {
  const res = await send(who, by, body);
  expect(res.status).toBe(201);
  return res.body.request;
};
const act = (who, action, view, body = {}) =>
  call("patch", `/api/pay-changes/${view._id}/${action}`, who, {
    round: view.round,
    step: view.step,
    ...body,
  });
const returned = async (view) => {
  const res = await act(db.maricel, "return", view, {
    amount: 23500,
    note: "Lower",
  });
  expect(res.status).toBe(200);
  return res.body.request;
};
const approvals = async (who, view = "pending") => {
  const res = await call("get", `/api/pay-changes/approvals?view=${view}`, who);
  expect(res.status).toBe(200);
  return res.body.requests.map((one) => one._id);
};

// Every requester route, for an existing request `id` and employee `userId`
const requesterRoutes = (id, userId) => [
  ["post", "/api/pay-changes", { userId, ...EXAMPLE_A }],
  ["get", "/api/pay-changes"],
  ["get", `/api/pay-changes/${id}`],
  ["get", `/api/pay-changes/employee/${userId}`],
  ["post", `/api/pay-changes/${id}/cancel`, {}],
  ["post", `/api/pay-changes/${id}/accept-changes`, {}],
  ["post", `/api/pay-changes/${id}/resend`, EXAMPLE_A],
  ["post", `/api/pay-changes/${id}/decline-changes`, {}],
];

const nothingChanged = async (before) => {
  expect(await PayChangeRequest.find().lean()).toEqual(before);
  expect(await BasicPayChange.countDocuments()).toBe(0);
  expect(await ActivityLog.countDocuments({ action: { $ne: "payChange.send" } })).toBe(0);
};

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await PayChangeRequest.init();
});

beforeEach(async () => {
  lastNumber = 0;
  boss = await account({ username: "admin", role: "Super Admin" });
  db.gregorio = await employee("gesguerra", "Gregorio Esguerra", "Board", "President");
  db.celia = await employee("cnavarro", "Celia Navarro", "Board", "Vice President");
  db.maricel = await employee("msantos", "Maricel Santos", "HR", "HR Head");
  db.angelica = await employee("aramos", "Angelica Ramos", "HR", "HR Staff", {
    basicPay: 22000,
    startDate: day("2025-09-01"),
  });
  db.arnel = await employee("areyes", "Arnel Reyes", "Procurement", "Procurement Head");
  db.carlo = await employee("cmercado", "Carlo Mercado", "Procurement", "Procurement Staff", {
    basicPay: 24000,
    startDate: day("2026-08-03"),
  });
  await Dropdown.create({
    designations: ["Head Office"],
    departments: ["HR", "Procurement", "Board"],
    employmentTypes: ["Regular"],
    departmentHeads: { HR: db.maricel.id, Procurement: db.arnel.id },
  });
});

afterEach(async () => {
  await Promise.all(
    [User, Employee, Settings, Dropdown, ActivityLog, PayChangeRequest, BasicPayChange].map(
      (Model) => Model.deleteMany({}),
    ),
  );
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

describe("the tick (decided a)", () => {
  it('"Pay Changes" is an Admin page, off for a new Admin, always on for the main account', () => {
    expect(PAGES.find((page) => page.key === "pay-changes")).toEqual({
      key: "pay-changes",
      label: "Pay Changes",
      role: "Admin",
    });
    expect(ADMIN_DEFAULT_PAGE_KEYS).not.toContain("pay-changes");
    expect(getAllowedPages({ role: "Super Admin" })).toContain("pay-changes");
    expect(getAllowedPages({ role: "Employee" })).not.toContain("pay-changes");
  });
});

describe("N1 and the role check: every requester route", () => {
  it("refuses an Admin without the tick, an Employee, and no sign-in; saves and logs nothing", async () => {
    const view = await sent(db.angelica);
    await returned(view);
    const before = await PayChangeRequest.find().lean();
    const noTick = await admin("hr.notick", ["employees", "thirteenth-month"], [db.angelica]);

    for (const [method, url, body] of requesterRoutes(view._id, db.angelica.id)) {
      let res = await call(method, url, noTick, body);
      expect([res.status, res.body]).toEqual([
        403,
        { message: "You do not have access to this page", code: "PAGE_ACCESS_DENIED" },
      ]);
      res = await call(method, url, db.maricel, body);
      expect([res.status, res.body.message]).toEqual([403, "Admin access required"]);
      res = await call(method, url, null, body);
      expect(res.status).toBe(401);
    }
    await nothingChanged(before);
  });

  it("an Admin with the tick and the person on its pay list may send", async () => {
    const rhea = await admin("hr.rhea", ["pay-changes"], [db.angelica]);
    const res = await send(db.angelica, rhea);
    expect(res.status).toBe(201);
    // No "13th month" tick: no 13th month effect (decided a)
    expect(res.body.request).not.toHaveProperty("thirteenthMonth");
    const withTick = await admin("hr.tick", ["pay-changes", "thirteenth-month"], [db.angelica]);
    const one = await call("get", `/api/pay-changes/${res.body.request._id}`, withTick);
    expect(one.body.request.thirteenthMonth).toEqual({
      year: 2026,
      before: 22000,
      after: 22446.97,
    });
  });
});

describe("N2 and N7: only the Admin's pay list, and no amount for anyone else", () => {
  it("403 on send (before any rule), 404 for a request outside the list, and lists without it", async () => {
    const rhea = await admin("hr.rhea", ["pay-changes", "thirteenth-month"], [db.carlo]);
    const angelicas = await sent(db.angelica);
    const carlos = await sent(db.carlo, boss, {
      amount: 25000,
      effectiveFrom: "2026-11-02",
      reason: "Review",
    });
    const before = await PayChangeRequest.find().lean();

    for (const body of [EXAMPLE_A, { amount: 0 }]) {
      const res = await send(db.angelica, rhea, body);
      expect([res.status, res.body]).toEqual([
        403,
        { message: "This employee's pay is not shared with you.", code: "PAY_NOT_SHARED" },
      ]);
    }
    const card = await call("get", `/api/pay-changes/employee/${db.angelica.id}`, rhea);
    expect([card.status, card.body.code]).toEqual([403, "PAY_NOT_SHARED"]);

    for (const [method, url, body] of requesterRoutes(angelicas._id, db.angelica.id).slice(2)) {
      if (url.includes("/employee/")) continue;
      const res = await call(method, url, rhea, body);
      expect([res.status, res.body]).toEqual([404, { message: "Pay change request not found." }]);
      expect(JSON.stringify(res.body)).not.toMatch(/22000|24000/);
    }
    for (const view of ["open", "returned", "decided"]) {
      const res = await call("get", `/api/pay-changes?view=${view}`, rhea);
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain(angelicas._id);
    }
    const open = await call("get", "/api/pay-changes", rhea);
    expect(open.body.requests.map((one) => one._id)).toEqual([carlos._id]);
    // Admins approve nothing, so their approvals list is empty whatever their pay list
    expect(await approvals(rhea)).toEqual([]);
    await nothingChanged(before);
  });
});

describe("N3: never the Admin's own linked employee", () => {
  it("refuses sending, cancelling and answering for it; reading stays with the pay list", async () => {
    const linked = await admin("aramos.admin", ["pay-changes"], [db.angelica], {
      linkedEmployeeId: db.angelica.id,
    });
    let res = await send(db.angelica, linked);
    expect([res.status, res.body]).toEqual([
      403,
      { message: "You can't act on your own employee record.", code: "OWN_EMPLOYEE_RECORD" },
    ]);
    const view = await sent(db.angelica);
    await returned(view);
    for (const action of ["cancel", "accept-changes", "resend", "decline-changes"]) {
      res = await call("post", `/api/pay-changes/${view._id}/${action}`, linked, EXAMPLE_A);
      expect([res.status, res.body.code]).toEqual([403, "OWN_EMPLOYEE_RECORD"]);
    }
    expect((await call("get", `/api/pay-changes/${view._id}`, linked)).status).toBe(200);
    expect((await PayChangeRequest.findById(view._id).lean()).status).toBe("Returned");
  });
});

describe("N4 and decision 11: an Admin whose linked employee holds a step starts no round", () => {
  it("msantos.admin sends nothing while msantos is the HR head; the main account sends instead", async () => {
    const msantosAdmin = await admin(
      "msantos.admin",
      ["pay-changes"],
      [db.angelica, db.carlo, db.celia],
      { linkedEmployeeId: db.maricel.id },
    );
    for (const who of [db.angelica, db.carlo]) {
      const res = await send(who, msantosAdmin, { ...EXAMPLE_A, amount: 25000 });
      expect([res.status, res.body.message]).toEqual([403, MESSAGES.senderApproves]);
    }
    expect(await PayChangeRequest.countDocuments()).toBe(0);
    // The Vice President's own goes to the President only: Maricel holds no step of it
    expect(
      (await send(db.celia, msantosAdmin, { ...EXAMPLE_A, amount: 35000 })).status,
    ).toBe(201);

    const view = await sent(db.angelica);
    await returned(view);
    for (const [action, body] of [
      ["accept-changes", {}],
      ["resend", EXAMPLE_A],
    ]) {
      const res = await call("post", `/api/pay-changes/${view._id}/${action}`, msantosAdmin, body);
      expect([res.status, res.body.message]).toEqual([403, MESSAGES.senderApproves]);
    }
    // Declining starts no round
    const declined = await call(
      "post",
      `/api/pay-changes/${view._id}/decline-changes`,
      msantosAdmin,
      {},
    );
    expect(declined.status).toBe(200);
  });

  it("C1's rule (kept): a linked employee never decides a request their Admin account sent in any round", async () => {
    const rhea = await admin("hr.rhea", ["pay-changes"], [db.angelica]);
    const view = await sent(db.angelica);
    await returned(view);
    // Rhea starts round 2, then is linked to Celia
    const accepted = await call("post", `/api/pay-changes/${view._id}/accept-changes`, rhea, {});
    expect(accepted.status).toBe(200);
    await User.updateOne({ _id: rhea.id }, { $set: { linkedEmployeeId: db.celia.id } });

    const atVp = await act(db.maricel, "approve", accepted.body.request);
    expect(atVp.status).toBe(200);
    const res = await act(db.celia, "approve", atVp.body.request);
    expect([res.status, res.body.message]).toEqual([403, MESSAGES.approverSent]);
    const listed = await call("get", "/api/pay-changes/approvals", db.celia);
    expect(listed.body.requests[0]).toMatchObject({
      canDecide: false,
      cannotDecide: MESSAGES.approverSent,
    });
    const me = await call("get", "/api/auth/me", db.celia);
    expect(me.body.user.pendingPayApprovals).toBe(0);
  });
});

describe("N6: an approver sees only what reached their step", () => {
  it("not before their step, never their own, never for a department head (PC2); and kept once decided", async () => {
    const view = await sent(db.angelica);
    // Celia's step hasn't come
    expect(await approvals(db.celia)).toEqual([]);
    expect((await act(db.celia, "approve", { ...view, step: 2 })).status).toBe(404);
    // Neither the employee nor a department head ever sees it
    for (const who of [db.angelica, db.arnel, db.carlo]) {
      expect(await approvals(who)).toEqual([]);
      for (const action of ["approve", "reject", "return"]) {
        const res = await act(who, action, view, { reason: "x", note: "x", amount: 1 });
        expect([res.status, res.body.message]).toEqual([404, "Pay change request not found."]);
      }
    }
    expect(await approvals(db.maricel)).toEqual([view._id]);

    const atVp = await act(db.maricel, "approve", view);
    expect(await approvals(db.celia)).toEqual([view._id]);
    // Maricel can't decide again
    const again = await act(db.maricel, "approve", atVp.body.request);
    expect([again.status, again.body.message]).toEqual([
      403,
      "This pay change is waiting for the Vice President.",
    ]);

    await act(db.celia, "approve", atVp.body.request);
    const done = await call("get", `/api/pay-changes/${view._id}`, boss);
    await act(db.gregorio, "approve", done.body.request);
    for (const who of [db.maricel, db.celia, db.gregorio]) {
      expect(await approvals(who, "decided")).toEqual([view._id]);
    }
    expect(await approvals(db.angelica, "decided")).toEqual([]);
  });

  it("a bad or unknown id is 404 for everyone", async () => {
    for (const id of ["nope", String(new mongoose.Types.ObjectId())]) {
      for (const who of [boss, db.maricel]) {
        const res = await call("patch", `/api/pay-changes/${id}/approve`, who, {});
        expect([res.status, res.body.message]).toEqual([404, "Pay change request not found."]);
      }
    }
  });
});

describe("PC6: Admin accounts never decide a step", () => {
  it("an Admin with the tick and the person on its list is refused; without them it isn't told the request exists", async () => {
    const view = await sent(db.angelica);
    const rhea = await admin("hr.rhea", ["pay-changes"], [db.angelica]);
    const other = await admin("hr.other", ["pay-changes"], [db.carlo]);
    for (const action of ["approve", "reject", "return"]) {
      let res = await act(rhea, action, view, { reason: "x", note: "x", amount: 1 });
      expect([res.status, res.body.message]).toEqual([
        403,
        "This pay change is waiting for the HR head.",
      ]);
      res = await act(other, action, view, { reason: "x", note: "x", amount: 1 });
      expect(res.status).toBe(404);
      // The main account decides only its own step
      res = await act(boss, action, view, { reason: "x", note: "x", amount: 1 });
      expect([res.status, res.body.message]).toEqual([
        403,
        "This pay change is waiting for the HR head.",
      ]);
    }
    expect((await PayChangeRequest.findById(view._id).lean()).step).toBe(1);
    expect(await ActivityLog.countDocuments({ action: /approve|reject|return/ })).toBe(0);
  });
});
