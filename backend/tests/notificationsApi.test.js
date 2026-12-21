// The notification bell through the API (plan "notification bell", 2026-12-18, PR N1;
// routes/notifications.js, utils/notifications.js, and the updates stored by the decide
// routes in routes/filing.js and routes/payChanges.js):
// - GET /api/notifications and POST /api/notifications/seen, with every refusal
// - rules 1 to 3 through the real decisions (a filing's final answer, a pay change's
//   return, approval or rejection), and a failed save that never undoes the decision
// - rule 4: an Employee's waiting filings equal the `canDecide` rows on their Approvals
// - rule 5: the waiting and returned pay changes equal the /me badges (loadPayBadges)
// - rules 6 to 8 with the real accounts and ticks; hidden accounts left out
// - rule 9: the badge; rule 10: "seen" marks only the caller's own, up to the time
//   given; rule 11: the newest 20, newest first
// - one person's rows never reach another
// The sample company is the plan's: Rowena Aquino files, Ramon Domingo heads Operations,
// Maricel Santos is the HR head, Celia Navarro the Vice President and Gregorio Esguerra
// the President.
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
const Attendance = require("../models/attendance");
const LeaveApplication = require("../models/leaveApplication");
const OvertimeApplication = require("../models/overtimeApplication");
const PayChangeRequest = require("../models/payChangeRequest");
const BasicPayChange = require("../models/basicPayChange");
const Notification = require("../models/notification");

const LWOP = "Leave Without Pay (LWOP)";
// Mon to Wed, far enough ahead that nobody is on leave then
const DAYS = { startDate: "2027-03-01", endDate: "2027-03-03" };
const EMPTY_BELL = { waiting: [], updates: [], unread: 0, badge: 0 };
const EXPIRED = {
  message: "Your sign-in has expired. Please sign in again.",
  code: "SESSION_EXPIRED",
};

let mongo;
let boss;
let rhea;
let plainAdmin;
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

const call = (method, url, who, body) => {
  const req = request(app)
    [method](url)
    .set({ Authorization: `Bearer ${who.token}` });
  return body === undefined ? req : req.send(body);
};

const bellOf = async (who) => {
  const res = await call("get", "/api/notifications", who);
  expect(res.status).toBe(200);
  return res.body;
};
const waitingOf = async (who) =>
  Object.fromEntries((await bellOf(who)).waiting.map((row) => [row.kind, row.count]));
const seen = (who, upTo) =>
  call("post", "/api/notifications/seen", who, upTo === undefined ? {} : { upTo });
const storedFor = (who) =>
  Notification.find({ userId: who.id }).sort({ createdAt: 1 }).lean();

// ---- Filings ----

const fileLeave = async (who, days = DAYS) => {
  const res = await call("post", "/api/filing/apply-leave", who, {
    leaveType: LWOP,
    leaveDetails: "Personal",
    ...days,
  });
  expect(res.status).toBe(201);
  return res.body;
};
const fileOvertime = async (who) => {
  const res = await call("post", "/api/filing/apply-overtime", who, {
    selectedOvertime: "2027-03-01",
    start: "18:00",
    end: "20:00",
    overtimeDetails: "Pour",
  });
  expect(res.status).toBe(201);
  return res.body;
};
const decide = async (who, kind, filing, status = "Approved") => {
  const res = await call(
    "patch",
    `/api/filing/${kind}/${filing._id}/status`,
    who,
    { status },
  );
  expect(res.status).toBe(200);
  return res.body;
};
// The Approvals page's rows the caller can decide, by kind
const canDecideOn = async (who) => {
  const res = await call("get", "/api/filing/approvals", who);
  expect(res.status).toBe(200);
  const count = (list) => list.filter((entry) => entry.canDecide).length;
  return { leave: count(res.body.leave), overtime: count(res.body.overtime) };
};
// The Admin Filing page's Pending rows the caller can decide, both kinds together
const filingPageCanDecide = async (who) => {
  const lists = await Promise.all(
    ["/api/filing", "/api/filing/overtime"].map((url) => call("get", url, who)),
  );
  return lists
    .map((res) => {
      expect(res.status).toBe(200);
      return res.body.filter((row) => row.status === "Pending" && row.canDecide)
        .length;
    })
    .reduce((a, b) => a + b, 0);
};

// ---- Pay changes ----

const EXAMPLE_A = {
  amount: 24000,
  effectiveFrom: "2026-10-11",
  reason: "Yearly review",
};
const sent = async (who, body = EXAMPLE_A, by = boss) => {
  const res = await call("post", "/api/pay-changes", by, {
    userId: who.id,
    ...body,
  });
  expect(res.status).toBe(201);
  return res.body.request;
};
const act = (who, action, view, body = {}) =>
  call("patch", `/api/pay-changes/${view._id}/${action}`, who, {
    round: view.round,
    step: view.step,
    ...body,
  });
const decided = async (who, action, view, body) => {
  const res = await act(who, action, view, body);
  expect(res.status).toBe(200);
  return res.body.request;
};
const meBadges = async (who) => {
  const res = await call("get", "/api/auth/me", who);
  expect(res.status).toBe(200);
  return {
    pending: res.body.user.pendingPayApprovals,
    returned: res.body.user.returnedPayChanges,
  };
};

// An update stored directly, `minutes` after 10:00 Manila on Dec 21
const AT_TEN = new Date("2026-12-21T02:00:00.000Z");
const at = (minutes) => new Date(AT_TEN.getTime() + minutes * 60000);
const storedUpdate = (who, minutes, text = `Update at ${minutes}`) =>
  Notification.create({
    userId: who.id,
    kind: "filing.approved",
    text,
    link: "/filing",
    createdAt: at(minutes),
  });

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await PayChangeRequest.init();
  await BasicPayChange.init();
  await Notification.init();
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
  db.ramon = await employee("rdomingo", "Ramon Domingo", "Operations", "Project In-Charge");
  db.rowena = await employee("raquino", "Rowena Aquino", "Operations", "Foreman");
  db.oscar = await employee("olim", "Oscar Lim", "Operations", "Foreman");
  // An Admin with every tick the bell reads, and Angelica on its pay list
  rhea = await account({
    username: "hr.rhea",
    role: "Admin",
    firstName: "Rhea",
    lastName: "Cruz",
    pageAccess: ["employees", "admin-filing", "pay-changes"],
    payAccess: [db.angelica.id],
  });
  // An Admin with none of them
  plainAdmin = await account({
    username: "it.ivan",
    role: "Admin",
    firstName: "Ivan",
    lastName: "Tan",
    pageAccess: [],
  });
  await Dropdown.create({
    designations: ["Head Office"],
    departments: ["HR", "Operations", "Board"],
    employmentTypes: ["Regular"],
    departmentHeads: { HR: db.maricel.id, Operations: db.ramon.id },
  });
});

afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all(
    [
      User,
      Employee,
      Settings,
      Dropdown,
      ActivityLog,
      Attendance,
      LeaveApplication,
      OvertimeApplication,
      PayChangeRequest,
      BasicPayChange,
      Notification,
    ].map((Model) => Model.deleteMany({})),
  );
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

// ---- The routes and their refusals ----

describe("GET /api/notifications and POST /api/notifications/seen: who may call", () => {
  it("any signed-in account gets its bell: an Employee, an Admin, the main account; an empty one is all zeros", async () => {
    for (const who of [db.oscar, plainAdmin, boss]) {
      expect(await bellOf(who)).toEqual(EMPTY_BELL);
    }
  });

  it("no token: 401; a bad or expired token: 401 'Your sign-in has expired. Please sign in again.'", async () => {
    let res = await request(app).get("/api/notifications");
    expect(res.status).toBe(401);
    res = await request(app)
      .post("/api/notifications/seen")
      .send({ upTo: AT_TEN.toISOString() });
    expect(res.status).toBe(401);

    const bad = { token: "not-a-token" };
    res = await call("get", "/api/notifications", bad);
    expect([res.status, res.body]).toEqual([401, EXPIRED]);
    const expired = {
      token: jwt.sign(
        { userId: db.oscar.id, role: "Employee", exp: Math.floor(Date.now() / 1000) - 60 },
        process.env.JWT_SECRET,
      ),
    };
    res = await call("post", "/api/notifications/seen", expired, {
      upTo: AT_TEN.toISOString(),
    });
    expect([res.status, res.body]).toEqual([401, EXPIRED]);
  });

  it("an account that is not Active: 401, as every signed-in route", async () => {
    await User.updateOne({ _id: db.oscar.id }, { status: "Resigned" });
    const res = await call("get", "/api/notifications", db.oscar);
    expect([res.status, res.body.code]).toEqual([401, "ACCOUNT_INACTIVE"]);
  });

  it("seen: a missing or wrong `upTo` is 400 'Invalid date', and nothing is marked", async () => {
    await storedUpdate(db.oscar, 0);
    for (const upTo of [undefined, "", "yesterday-ish", 12345, null]) {
      const res = await seen(db.oscar, upTo);
      expect([res.status, res.body]).toEqual([400, { message: "Invalid date" }]);
    }
    const [row] = await storedFor(db.oscar);
    expect(row.readAt).toBeNull();
  });

  it("a server fault: 500 'Server error'", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(Notification, "find").mockImplementation(() => {
      throw new Error("database gone");
    });
    const res = await call("get", "/api/notifications", db.oscar);
    expect([res.status, res.body]).toEqual([500, { message: "Server error" }]);

    jest.spyOn(Notification, "updateMany").mockRejectedValue(new Error("gone"));
    const marked = await seen(db.oscar, AT_TEN.toISOString());
    expect([marked.status, marked.body]).toEqual([500, { message: "Server error" }]);
  });
});

// ---- Rules 1 to 3 through the decisions ----

describe("rule 1: a filing's final answer stores one update for its filer", () => {
  it("a leave through its whole chain: nothing at steps 1 and 2, one update at step 3", async () => {
    const leave = await fileLeave(db.rowena);
    await decide(db.ramon, "leave", leave);
    await decide(db.maricel, "leave", leave);
    expect(await Notification.countDocuments()).toBe(0);

    await decide(db.celia, "leave", leave);
    const rows = await Notification.find().lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "filing.approved",
      text: "Your leave on Mar 1 to Mar 3 was approved",
      link: "/filing",
      docType: "leave",
      readAt: null,
    });
    expect(String(rows[0].userId)).toBe(db.rowena.id);
    expect(String(rows[0].docId)).toBe(leave._id);

    const bell = await bellOf(db.rowena);
    expect(bell).toMatchObject({ waiting: [], unread: 1, badge: 1 });
    expect(bell.updates).toEqual([
      {
        _id: String(rows[0]._id),
        kind: "filing.approved",
        text: "Your leave on Mar 1 to Mar 3 was approved",
        link: "/filing",
        createdAt: rows[0].createdAt.toISOString(),
        read: false,
      },
    ]);
  });

  it("disapproved at step 1: one 'disapproved' update", async () => {
    const leave = await fileLeave(db.rowena);
    await decide(db.ramon, "leave", leave, "Disapproved");
    const [row] = await storedFor(db.rowena);
    expect(row).toMatchObject({
      kind: "filing.disapproved",
      text: "Your leave on Mar 1 to Mar 3 was disapproved",
    });
  });

  it("decided on the Filing page by the main account (any route): one update for the overtime's filer", async () => {
    const overtime = await fileOvertime(db.oscar);
    await decide(boss, "overtime", overtime);
    const rows = await storedFor(db.oscar);
    expect(rows.map((row) => [row.kind, row.text, row.docType])).toEqual([
      ["filing.approved", "Your overtime on Mar 1 was approved", "overtime"],
    ]);
    expect(await Notification.countDocuments()).toBe(1);
  });

  it("an approval undone because its attendance days couldn't be written stores none: the leave is still Pending", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    const leave = await fileLeave(db.rowena);
    jest
      .spyOn(Attendance, "insertMany")
      .mockRejectedValueOnce(new Error("insert failed"));
    const res = await call("patch", `/api/filing/leave/${leave._id}/status`, boss, {
      status: "Approved",
    });
    expect(res.status).toBe(500);
    expect((await LeaveApplication.findById(leave._id).lean()).status).toBe(
      "Pending",
    );
    expect(await Notification.countDocuments()).toBe(0);
  });

  it("an Admin deciding one nobody can act on (the Filing page): one update", async () => {
    const leave = await fileLeave(db.rowena);
    await Dropdown.updateOne({}, { departmentHeads: { HR: db.maricel.id } });
    await decide(rhea, "leave", leave, "Disapproved");
    expect((await storedFor(db.rowena)).map((row) => row.kind)).toEqual([
      "filing.disapproved",
    ]);
  });
});

describe("rule 2: a pay change's outcome stores one update for whoever sent that round", () => {
  it("approved through the chain: nothing at the HR head or the Vice President, one for the sender at the end", async () => {
    let view = await sent(db.angelica);
    view = await decided(db.maricel, "approve", view);
    view = await decided(db.celia, "approve", view);
    expect(await Notification.countDocuments()).toBe(0);

    await decided(db.gregorio, "approve", view);
    const rows = await Notification.find().lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "payChange.approved",
      text: "Your pay change for Angelica Ramos was approved",
      link: "/pay-changes?tab=decided",
      docType: "payChange",
    });
    expect(String(rows[0].userId)).toBe(boss.id);
    expect(String(rows[0].docId)).toBe(view._id);
  });

  it("rejected: for the Admin that sent it", async () => {
    const view = await sent(db.angelica, EXAMPLE_A, rhea);
    await decided(db.maricel, "reject", view, { reason: "Not this year" });
    expect((await storedFor(rhea)).map((row) => [row.kind, row.text])).toEqual([
      ["payChange.rejected", "Your pay change for Angelica Ramos was rejected"],
    ]);
  });

  it("returned with changes: for the sender, opening Returned to you; the employee whose pay it is gets nothing", async () => {
    const view = await sent(db.angelica, EXAMPLE_A, rhea);
    await decided(db.maricel, "return", view, { amount: 23000, note: "Lower" });
    const [row] = await storedFor(rhea);
    expect(row).toMatchObject({
      kind: "payChange.returned",
      text: "Your pay change for Angelica Ramos was returned with changes",
      link: "/pay-changes?tab=returned",
    });
    expect(await storedFor(db.angelica)).toEqual([]);
    // No amount is ever in an update
    expect(row.text).not.toMatch(/\d{4}/);
  });
});

describe("rule 3: no update for the decider or an account that is not Active", () => {
  it("choice c: the main account approving the President's change it sent stores none", async () => {
    const view = await sent(db.gregorio, {
      amount: 160000,
      effectiveFrom: "2026-11-02",
      reason: "Board",
    });
    await decided(boss, "approve", view);
    expect(await PayChangeRequest.findById(view._id).lean()).toMatchObject({
      status: "Approved",
      sentAndApprovedBySameAccount: true,
    });
    expect(await Notification.countDocuments()).toBe(0);
  });

  it("choice d: a filer who resigned before the final answer gets none; the decision stands", async () => {
    const leave = await fileLeave(db.rowena);
    await User.updateOne({ _id: db.rowena.id }, { status: "Resigned" });
    await decide(db.ramon, "leave", leave, "Disapproved");
    expect((await LeaveApplication.findById(leave._id).lean()).status).toBe(
      "Disapproved",
    );
    expect(await Notification.countDocuments()).toBe(0);
  });
});

describe("a failed save of the update never breaks or undoes the decision", () => {
  beforeEach(() => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(Notification, "create").mockRejectedValue(new Error("disk full"));
  });

  it("a filing: 200, still Disapproved, the error logged", async () => {
    const leave = await fileLeave(db.rowena);
    const res = await call("patch", `/api/filing/leave/${leave._id}/status`, db.ramon, {
      status: "Disapproved",
    });
    expect([res.status, res.body.done]).toEqual([200, true]);
    expect((await LeaveApplication.findById(leave._id).lean()).status).toBe(
      "Disapproved",
    );
    expect(console.error).toHaveBeenCalledWith(
      "Decision saved, but its notification was not:",
      expect.any(Error),
    );
  });

  it("a pay change: 200 'Pay change rejected.', still Rejected", async () => {
    const view = await sent(db.angelica);
    const res = await act(db.maricel, "reject", view, { reason: "No" });
    expect([res.status, res.body.message]).toEqual([200, "Pay change rejected."]);
    expect((await PayChangeRequest.findById(view._id).lean()).status).toBe(
      "Rejected",
    );
    expect(await Notification.countDocuments()).toBe(0);
  });
});

// ---- Waiting on you ----

describe("rule 4: an Employee's waiting filings equal the canDecide rows on their Approvals page", () => {
  it("Ramon: 2 leaves and 1 overtime; after he approves one leave, 1 for him and 1 for Maricel", async () => {
    const rowenas = await fileLeave(db.rowena);
    await fileLeave(db.oscar);
    await fileOvertime(db.rowena);

    expect(await canDecideOn(db.ramon)).toEqual({ leave: 2, overtime: 1 });
    expect(await waitingOf(db.ramon)).toEqual({
      "waiting.leave": 2,
      "waiting.overtime": 1,
    });
    const bell = await bellOf(db.ramon);
    expect(bell.waiting[0]).toEqual({
      kind: "waiting.leave",
      count: 2,
      text: "2 leave requests wait for your approval",
      link: "/approvals?tab=leave",
    });

    await decide(db.ramon, "leave", rowenas);
    expect(await canDecideOn(db.ramon)).toEqual({ leave: 1, overtime: 1 });
    expect(await waitingOf(db.ramon)).toEqual({
      "waiting.leave": 1,
      "waiting.overtime": 1,
    });
    expect(await canDecideOn(db.maricel)).toEqual({ leave: 1, overtime: 0 });
    expect(await waitingOf(db.maricel)).toEqual({ "waiting.leave": 1 });
    // A filer has nothing to approve
    expect(await waitingOf(db.rowena)).toEqual({});
  });

  it("a filing of a hidden account is left out, as on Approvals", async () => {
    await LeaveApplication.create({
      userId: rhea.id,
      leaveType: LWOP,
      leaveDetails: "Hidden",
      startDate: day(DAYS.startDate),
      endDate: day(DAYS.endDate),
      status: "Pending",
    });
    for (const who of [db.ramon, db.maricel, boss, rhea]) {
      expect(await waitingOf(who)).toEqual({});
    }
  });
});

describe("rule 5: the waiting and returned pay changes equal the /me badges", () => {
  it("the HR head's step, then the President's; the main account's own step", async () => {
    const view = await sent(db.angelica);
    expect(await meBadges(db.maricel)).toEqual({ pending: 1, returned: 0 });
    expect(await waitingOf(db.maricel)).toEqual({ "waiting.payChange": 1 });
    expect((await bellOf(db.maricel)).waiting[0]).toMatchObject({
      text: "1 pay change waits for your approval",
      link: "/approvals?tab=pay",
    });
    // Not on Celia's step yet
    expect(await waitingOf(db.celia)).toEqual({});

    await sent(db.gregorio, {
      amount: 160000,
      effectiveFrom: "2026-11-02",
      reason: "Board",
    });
    expect(await meBadges(boss)).toEqual({ pending: 1, returned: 0 });
    expect(await waitingOf(boss)).toEqual({ "waiting.payChange": 1 });
    expect((await bellOf(boss)).waiting[0].link).toBe("/pay-changes?tab=toApprove");

    await decided(db.maricel, "approve", view);
    expect(await waitingOf(db.maricel)).toEqual({});
    expect(await waitingOf(db.celia)).toEqual({ "waiting.payChange": 1 });
  });

  it("returned: the main account sees all, the Admin its pay list; with the update, the badge counts both", async () => {
    const view = await sent(db.angelica, EXAMPLE_A, rhea);
    await decided(db.maricel, "return", view, { amount: 23000, note: "Lower" });

    expect(await meBadges(rhea)).toEqual({ pending: 0, returned: 1 });
    expect(await meBadges(boss)).toEqual({ pending: 0, returned: 1 });
    expect(await waitingOf(boss)).toEqual({ "waiting.returned": 1 });

    const bell = await bellOf(rhea);
    expect(bell.waiting).toEqual([
      {
        kind: "waiting.returned",
        count: 1,
        text: "1 pay change returned to you",
        link: "/pay-changes?tab=returned",
      },
    ]);
    // Rule 9: 1 waiting + 1 unread update
    expect([bell.unread, bell.badge]).toEqual([1, 2]);
    // The Admin without the Pay Changes tick: nothing
    expect(await bellOf(plainAdmin)).toEqual(EMPTY_BELL);
  });
});

describe("rule 6: sign-ups waiting, for the main account and Admins with the Employees tick", () => {
  it("one Employee sign-up counts once; a Pending admin-role account never does", async () => {
    await account({ username: "new.hire", role: "Employee", status: "Pending" });
    await account({ username: "odd.admin", role: "Admin", status: "Pending" });

    expect(await waitingOf(boss)).toEqual({ "waiting.signUp": 1 });
    expect((await bellOf(rhea)).waiting).toEqual([
      {
        kind: "waiting.signUp",
        count: 1,
        text: "1 sign-up waits for approval",
        link: "/admin-dashboard",
      },
    ]);
    expect(await waitingOf(plainAdmin)).toEqual({});
    expect(await waitingOf(db.ramon)).toEqual({});
  });
});

describe("rules 7 and 8: filings nobody can approve", () => {
  it("decision 3's example: with the HR head post empty, the main account counts 1 of 3 Pending filings, as the Filing page", async () => {
    const rowenas = await fileLeave(db.rowena);
    await fileLeave(db.oscar);
    await fileOvertime(db.oscar);
    // Rule 8: all three wait on Ramon, so the main account counts none of them
    expect(await waitingOf(boss)).toEqual({});

    await decide(db.ramon, "leave", rowenas);
    await Dropdown.updateOne(
      {},
      { departmentHeads: { Operations: db.ramon.id } },
    );
    const bell = await bellOf(boss);
    expect(bell.waiting).toEqual([
      {
        kind: "waiting.nobodyCanAct",
        count: 1,
        text: "1 filing nobody can approve",
        link: "/admin-filing",
      },
    ]);

    // The Admin with the Filing tick: the same 1, as its Filing page's canDecide rows
    expect(await filingPageCanDecide(rhea)).toBe(1);
    expect(await waitingOf(rhea)).toEqual({ "waiting.nobodyCanAct": 1 });
    // Without the tick, and for an Employee: none
    expect(await waitingOf(plainAdmin)).toEqual({});
    expect(await waitingOf(db.ramon)).toEqual({
      "waiting.leave": 1,
      "waiting.overtime": 1,
    });
  });
});

// ---- The updates list ----

describe("rule 10: seen marks read only the caller's own updates up to the time given", () => {
  it("up to 10:05: the 10:00 and 10:05 ones are read, the 10:10 one and Oscar's stay unread", async () => {
    await storedUpdate(db.rowena, 0);
    await storedUpdate(db.rowena, 5);
    await storedUpdate(db.rowena, 10);
    await storedUpdate(db.oscar, 0);

    const res = await seen(db.rowena, at(5).toISOString());
    expect([res.status, res.body]).toEqual([200, { unread: 1 }]);

    const rows = await storedFor(db.rowena);
    expect(rows.map((row) => row.readAt !== null)).toEqual([true, true, false]);
    const [oscars] = await storedFor(db.oscar);
    expect(oscars.readAt).toBeNull();

    const bell = await bellOf(db.rowena);
    expect(bell.updates.map((row) => [row.text, row.read])).toEqual([
      ["Update at 10", false],
      ["Update at 5", true],
      ["Update at 0", true],
    ]);
    expect([bell.unread, bell.badge]).toEqual([1, 1]);
  });

  it("seen again later keeps the first time it was read", async () => {
    await storedUpdate(db.rowena, 0);
    await seen(db.rowena, at(1).toISOString());
    const [first] = await storedFor(db.rowena);
    await seen(db.rowena, at(2).toISOString());
    const [again] = await storedFor(db.rowena);
    expect(again.readAt).toEqual(first.readAt);
  });
});

describe("rule 11: the list holds the newest 20, newest first", () => {
  it("25 updates: the 20 newest listed, all 25 counted unread", async () => {
    for (let minute = 1; minute <= 25; minute += 1) {
      await storedUpdate(db.rowena, minute);
    }
    const bell = await bellOf(db.rowena);
    expect(bell.updates).toHaveLength(20);
    expect(bell.updates[0].text).toBe("Update at 25");
    expect(bell.updates[19].text).toBe("Update at 6");
    expect([bell.unread, bell.badge]).toEqual([25, 25]);
  });
});

describe("one person's rows never reach another", () => {
  it("Oscar's bell has none of Rowena's updates, and nothing of anyone's pay", async () => {
    await storedUpdate(db.rowena, 0, "Your leave on Mar 1 was approved");
    expect(await bellOf(db.oscar)).toEqual(EMPTY_BELL);

    await sent(db.angelica);
    const maricels = await call("get", "/api/notifications", db.maricel);
    expect(JSON.stringify(maricels.body)).not.toMatch(/basicPay|24000|22000/);
  });
});

describe("the stored updates", () => {
  it("are deleted by the database 180 days after they were made (decision 6)", () => {
    const ttl = Notification.schema
      .indexes()
      .find(([fields]) => fields.createdAt === 1 && Object.keys(fields).length === 1);
    expect(ttl[1]).toMatchObject({ expireAfterSeconds: 180 * 24 * 60 * 60 });
  });
});
