// The main account (Super Admin) on Approvals, through the API (Super Admin all pages
// brief, Dec 17, PR SA1, rules 1 to 5; utils/filingApproval.js, routes/filing.js,
// routes/payChanges.js). Decision 1(b): every waiting request, with only the decisions
// the main account already has, and no new power:
// - rule 1: `approves` is true for it on sign-in and /me (an Admin's stays false)
// - rule 2: GET /api/filing/approvals lists every Pending filing and the ones it decided
// - rule 3: its decision from Approvals is the Filing page decision (FC8): the chain ends
// - rule 4: GET /api/pay-changes/approvals?view=all, the main account only
// - rule 5: it still can't decide a pay change step that isn't its own
// The worked example is the brief's: Rowena Aquino files, Ramon Domingo approves step 1,
// and the leave waits on Maricel Santos, then Celia Navarro.
jest.mock("../utils/nodemailer", () => jest.fn().mockResolvedValue());

const request = require("supertest");
const bcrypt = require("bcryptjs");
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
const { MESSAGES: PAY_MESSAGES } = require("../utils/payChange");
const { toDateKey } = require("../utils/leaveCredits");
const { approvalsEntry } = require("../utils/filingApproval");

const LWOP = "Leave Without Pay (LWOP)";
// Mon to Wed, far enough ahead that nobody is on leave then
const DAYS = { startDate: "2027-03-01", endDate: "2027-03-03" };
const EMPTY = { leave: [], overtime: [] };
const PICK_A_VIEW = { message: "Pick a view: pending or decided." };

let mongo;
let boss;
let rhea;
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

// ---- Filings ----

const fileLeave = async (who) => {
  const res = await call("post", "/api/filing/apply-leave", who, {
    leaveType: LWOP,
    leaveDetails: "Personal",
    ...DAYS,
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
const decide = (who, kind, filing, status = "Approved") =>
  call("patch", `/api/filing/${kind}/${filing._id}/status`, who, { status });
const stored = (Model, filing) => Model.findById(filing._id).lean();
const trail = (filing) =>
  filing.steps.map((entry) =>
    [entry.stage, entry.status, entry.skipReason, entry.via]
      .filter(Boolean)
      .join(" "),
  );
const named = (who) => ({ userId: who.id, name: who.name });

const approvalsOf = async (who) => {
  const res = await call("get", "/api/filing/approvals", who);
  expect(res.status).toBe(200);
  return res.body;
};
const idsOf = (list) => list.map((entry) => entry._id);

// The brief's example: Rowena's leave, approved at step 1 by Ramon, waits on Maricel
const rowenasLeaveAtStep2 = async () => {
  const leave = await fileLeave(db.rowena);
  expect((await decide(db.ramon, "leave", leave)).status).toBe(200);
  return leave;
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
// A decision on the step the view shows, with its round and step
const act = (who, action, view, body = {}) =>
  call("patch", `/api/pay-changes/${view._id}/${action}`, who, {
    round: view.round,
    step: view.step,
    ...body,
  });
const payApprovals = (who, view) =>
  call("get", `/api/pay-changes/approvals?view=${view}`, who);
const chainOf = (view) =>
  view.rounds[view.rounds.length - 1].chain.map(
    (entry) => `${entry.stage} ${entry.status}`,
  );

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await PayChangeRequest.init();
  await BasicPayChange.init();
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
  db.paolo = await employee("pgarcia", "Paolo Garcia", "HR", "HR Staff");
  db.ramon = await employee("rdomingo", "Ramon Domingo", "Operations", "Project In-Charge");
  db.rowena = await employee("raquino", "Rowena Aquino", "Operations", "Foreman");
  db.oscar = await employee("olim", "Oscar Lim", "Operations", "Foreman");
  // An Admin account with every tick these pages need: it still approves nothing
  rhea = await account({
    username: "hr.rhea",
    role: "Admin",
    firstName: "Rhea",
    lastName: "Cruz",
    pageAccess: ["admin-filing", "pay-changes"],
    payAccess: [db.angelica.id, db.paolo.id],
  });
  await Dropdown.create({
    designations: ["Head Office"],
    departments: ["HR", "Operations", "Board"],
    employmentTypes: ["Regular"],
    departmentHeads: { HR: db.maricel.id, Operations: db.ramon.id },
  });
});

afterEach(async () => {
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
    ].map((Model) => Model.deleteMany({})),
  );
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

describe("rule 1: `approves` on sign-in and /me", () => {
  const me = async (who) => {
    const res = await call("get", "/api/auth/me", who);
    expect(res.status).toBe(200);
    return res.body.user;
  };

  it("the main account: true on /me, though it holds no filing step; decidesPay stays false", async () => {
    const user = await me(boss);
    expect([user.approves, user.decidesPay, user.employee]).toEqual([
      true,
      false,
      null,
    ]);
  });

  it("the main account: true in the sign-in reply too", async () => {
    await User.updateOne(
      { _id: boss.id },
      { password: await bcrypt.hash("Secret-pass-1", 4) },
    );
    const res = await request(app)
      .post("/api/auth/login")
      .send({ username: "admin", password: "Secret-pass-1" });
    expect(res.status).toBe(200);
    expect([res.body.user.approves, res.body.user.decidesPay]).toEqual([
      true,
      false,
    ]);
  });

  it("an Admin account stays false, even with the Filing and Pay Changes ticks", async () => {
    expect((await me(rhea)).approves).toBe(false);
  });

  it("employees follow decision 10, as before: a step holder true, a foreman false", async () => {
    expect((await me(db.maricel)).approves).toBe(true);
    expect((await me(db.rowena)).approves).toBe(false);
  });
});

describe("rule 2, the pure part: approvalsEntry for the main account (utils/filingApproval.js)", () => {
  const bossId = new mongoose.Types.ObjectId();
  const otherId = new mongoose.Types.ObjectId();
  const mainAccount = { _id: bossId, role: "Super Admin" };
  const anEmployee = { _id: bossId, role: "Employee" };
  const context = { people: [] };
  const filer = { userId: otherId, name: "Gregorio Esguerra" };
  // A filing with no chain (the President's own): nobody acts on it on Approvals
  const pending = { status: "Pending", steps: [], step: 0 };
  const decidedBy = (who) => ({
    status: "Approved",
    step: 1,
    steps: [{ stage: "Head", status: "Approved", decidedBy: who, via: "Main account" }],
  });

  it("a Pending filing: listed, canDecide true, though no step waits on it", () => {
    expect(approvalsEntry("leave", pending, filer, mainAccount, context)).toMatchObject({
      canDecide: true,
      waiting: null,
    });
  });

  it("a filing it decided: listed with canDecide false; one someone else decided: not listed", () => {
    expect(
      approvalsEntry("overtime", decidedBy(bossId), filer, mainAccount, context),
    ).toMatchObject({ canDecide: false, step: 1 });
    expect(
      approvalsEntry("overtime", decidedBy(otherId), filer, mainAccount, context),
    ).toBeNull();
  });

  it("the role decides it, not the id: an Employee with the same id sees neither", () => {
    expect(approvalsEntry("leave", pending, filer, anEmployee, context)).toBeNull();
    expect(
      approvalsEntry("leave", { ...decidedBy(otherId) }, filer, anEmployee, context),
    ).toBeNull();
  });
});

describe("rule 2: GET /api/filing/approvals as the main account", () => {
  it("every Pending leave and overtime, whoever it waits on, with its trail and canDecide", async () => {
    const leave = await rowenasLeaveAtStep2();
    const overtime = await fileOvertime(db.oscar);

    const mine = await approvalsOf(boss);
    expect(idsOf(mine.leave)).toEqual([leave._id]);
    expect(idsOf(mine.overtime)).toEqual([overtime._id]);

    const [entry] = mine.leave;
    expect(entry).toMatchObject({
      employeeName: "Rowena Aquino",
      status: "Pending",
      step: 2,
      canDecide: true,
      relieverName: null,
    });
    expect(entry.waiting).toEqual({
      step: 2,
      stage: "HrHead",
      holder: named(db.maricel),
      actor: named(db.maricel),
      actingFor: null,
    });
    expect(trail(entry)).toEqual([
      "Head Approved Approvals",
      "HrHead Pending",
      "VicePresident Waiting",
    ]);
    expect(entry.steps[0].decidedByName).toBe("Ramon Domingo");
    // The Approvals fields only: never pay
    expect(entry.basicPay).toBeUndefined();
    expect(JSON.stringify(mine)).not.toContain("basicPay");

    expect(mine.overtime[0]).toMatchObject({
      employeeName: "Oscar Lim",
      step: 1,
      canDecide: true,
    });
    expect(mine.overtime[0].waiting.holder).toEqual(named(db.ramon));
  });

  it("newest first, like every other approver's list", async () => {
    const first = await fileLeave(db.rowena);
    const second = await fileLeave(db.angelica);
    await LeaveApplication.updateOne(
      { _id: first._id },
      { appliedAt: new Date("2026-12-01T01:00:00Z") },
    );
    await LeaveApplication.updateOne(
      { _id: second._id },
      { appliedAt: new Date("2026-12-02T01:00:00Z") },
    );
    expect(idsOf((await approvalsOf(boss)).leave)).toEqual([
      second._id,
      first._id,
    ]);
  });

  it("a filing decided by someone else leaves the list; one the main account decided stays, with no buttons", async () => {
    const byRamon = await fileOvertime(db.rowena);
    expect((await decide(db.ramon, "overtime", byRamon, "Disapproved")).status).toBe(200);
    const leave = await rowenasLeaveAtStep2();
    expect((await decide(boss, "leave", leave)).status).toBe(200);

    const mine = await approvalsOf(boss);
    expect(mine.overtime).toEqual([]);
    expect(idsOf(mine.leave)).toEqual([leave._id]);
    expect(mine.leave[0]).toMatchObject({ status: "Approved", canDecide: false });
    expect(mine.leave[0].waiting).toBeNull();
  });

  it("the President's own leave (no chain) is listed too: the main account decides it on the Filing page already", async () => {
    const leave = await fileLeave(db.gregorio);
    const [entry] = (await approvalsOf(boss)).leave;
    expect(entry).toMatchObject({
      _id: leave._id,
      employeeName: "Gregorio Esguerra",
      canDecide: true,
      waiting: null,
    });
  });

  it("a hidden account's filing is never listed (an Admin's, or the main account's own)", async () => {
    await LeaveApplication.insertMany([
      { userId: rhea.id, leaveType: LWOP, leaveDetails: "Hidden", ...DAYS },
      { userId: boss.id, leaveType: LWOP, leaveDetails: "Hidden", ...DAYS },
    ]);
    await OvertimeApplication.insertMany([
      { userId: rhea.id, selectedOvertime: day("2027-03-01"), end: "20:00" },
    ]);
    expect(await approvalsOf(boss)).toEqual(EMPTY);
  });

  it("an Admin account still gets empty lists, even with the Filing tick", async () => {
    await rowenasLeaveAtStep2();
    await fileOvertime(db.oscar);
    expect(await approvalsOf(rhea)).toEqual(EMPTY);
  });

  it("employees' lists are unchanged: Maricel sees what waits on her, not Oscar's overtime waiting on Ramon", async () => {
    const leave = await rowenasLeaveAtStep2();
    await fileOvertime(db.oscar);
    const maricel = await approvalsOf(db.maricel);
    expect(idsOf(maricel.leave)).toEqual([leave._id]);
    expect(maricel.overtime).toEqual([]);
    expect(await approvalsOf(db.rowena)).toEqual(EMPTY);
  });

  it("needs a sign-in", async () => {
    const res = await request(app).get("/api/filing/approvals");
    expect(res.status).toBe(401);
  });
});

describe("rule 3: a main-account decision from Approvals is the Filing page decision (FC8)", () => {
  it("Approve at step 2: 'via Main account', Celia's step Skipped, On-Leave days written, logged", async () => {
    const leave = await rowenasLeaveAtStep2();
    const res = await decide(boss, "leave", leave);
    // The Filing page's reply: the filing itself
    expect([res.status, res.body._id, res.body.status]).toEqual([
      200,
      leave._id,
      "Approved",
    ]);

    const saved = await stored(LeaveApplication, leave);
    expect(trail(saved)).toEqual([
      "Head Approved Approvals",
      "HrHead Approved Main account",
      "VicePresident Skipped decided on the Filing page",
    ]);
    expect(String(saved.steps[1].decidedBy)).toBe(boss.id);
    expect(saved.step).toBe(2);
    const onLeave = await Attendance.find({
      userId: db.rowena.id,
      behavior: "On-Leave",
    }).lean();
    expect(onLeave.map((row) => toDateKey(row.date)).sort()).toEqual([
      "2027-03-01",
      "2027-03-02",
      "2027-03-03",
    ]);
    expect(await ActivityLog.countDocuments({ action: "leave.approve" })).toBe(1);
  });

  it("a second decision gets 409 and saves nothing more", async () => {
    const leave = await rowenasLeaveAtStep2();
    expect((await decide(boss, "leave", leave)).status).toBe(200);
    const before = await stored(LeaveApplication, leave);

    let res = await decide(boss, "leave", leave, "Disapproved");
    expect([res.status, res.body]).toEqual([
      409,
      { error: "This leave application was already approved." },
    ]);
    res = await decide(db.maricel, "leave", leave);
    expect(res.status).toBe(409);
    expect(await stored(LeaveApplication, leave)).toEqual(before);
    expect(await ActivityLog.countDocuments()).toBe(1);
  });

  it("Disapprove on an overtime at step 1 ends it the same way", async () => {
    const overtime = await fileOvertime(db.oscar);
    const res = await decide(boss, "overtime", overtime, "Disapproved");
    expect([res.status, res.body.status]).toEqual([200, "Disapproved"]);
    expect(trail(await stored(OvertimeApplication, overtime))).toEqual([
      "Head Disapproved Main account",
      "HrHead Skipped decided on the Filing page",
      "VicePresident Skipped decided on the Filing page",
    ]);
    expect(await ActivityLog.countDocuments({ action: "overtime.disapprove" })).toBe(1);
  });

  it("no new power for an Admin: still refused while someone can act, nothing saved", async () => {
    const leave = await rowenasLeaveAtStep2();
    const res = await decide(rhea, "leave", leave);
    expect([res.status, res.body]).toEqual([
      403,
      { error: "This leave is waiting for Maricel Santos." },
    ]);
    expect((await stored(LeaveApplication, leave)).status).toBe("Pending");
    expect(await Attendance.countDocuments()).toBe(0);
  });
});

describe("rule 4: GET /api/pay-changes/approvals?view=all", () => {
  // Angelica's change waits on the HR head; the President's on the main account
  const twoWaiting = async () => {
    const angelicas = await sent(db.angelica, EXAMPLE_A, rhea);
    const gregorios = await sent(db.gregorio, {
      amount: 160000,
      effectiveFrom: "2026-11-02",
      reason: "Board",
    });
    await PayChangeRequest.updateOne(
      { _id: angelicas._id },
      { requestedAt: new Date("2026-12-01T01:00:00Z") },
    );
    await PayChangeRequest.updateOne(
      { _id: gregorios._id },
      { requestedAt: new Date("2026-12-02T01:00:00Z") },
    );
    return { angelicas, gregorios };
  };

  it("the main account: every Pending request, newest first, with its trail; canDecide only on its own step", async () => {
    const { angelicas, gregorios } = await twoWaiting();
    const res = await payApprovals(boss, "all");
    expect(res.status).toBe(200);
    expect(res.body.view).toBe("all");
    expect(res.body.requests.map((one) => one._id)).toEqual([
      gregorios._id,
      angelicas._id,
    ]);

    const [president, hrHeads] = res.body.requests;
    expect(president).toMatchObject({
      canDecide: true,
      employee: { name: "Gregorio Esguerra" },
      waiting: { stage: "SuperAdmin", label: "Main account" },
    });
    expect(president).not.toHaveProperty("cannotDecide");
    expect(hrHeads).toMatchObject({
      canDecide: false,
      cannotDecide: PAY_MESSAGES.waitingFor("HrHead"),
      employee: { name: "Angelica Ramos" },
      requestedByName: "Rhea Cruz",
      waiting: { stage: "HrHead", holders: [named(db.maricel)] },
    });
    expect(chainOf(hrHeads)).toEqual([
      "HrHead Pending",
      "VicePresident Waiting",
      "President Waiting",
    ]);
  });

  it("a closed or returned request is not waiting: it leaves the list", async () => {
    const { angelicas } = await twoWaiting();
    const paolos = await sent(db.paolo);
    expect(
      (await act(db.maricel, "reject", paolos, { reason: "Not this year" })).status,
    ).toBe(200);
    expect(
      (await act(db.maricel, "return", angelicas, { amount: 23500, note: "Lower" }))
        .status,
    ).toBe(200);
    const res = await payApprovals(boss, "all");
    expect(res.body.requests.map((one) => one.employee.name)).toEqual([
      "Gregorio Esguerra",
    ]);
  });

  it("view=pending is unchanged: To approve lists only the main account's own step", async () => {
    const { gregorios } = await twoWaiting();
    const res = await payApprovals(boss, "pending");
    expect(res.body.requests.map((one) => one._id)).toEqual([gregorios._id]);
  });

  it("anyone else gets 400 'Pick a view', as for any unknown view: an approver, an Admin, an employee", async () => {
    await twoWaiting();
    for (const who of [db.maricel, rhea, db.rowena]) {
      const res = await payApprovals(who, "all");
      expect([who.user.username, res.status, res.body]).toEqual([
        who.user.username,
        400,
        PICK_A_VIEW,
      ]);
    }
    // Maricel's own views still work
    expect((await payApprovals(db.maricel, "pending")).body.requests).toHaveLength(1);
  });

  it("needs a sign-in", async () => {
    const res = await request(app).get("/api/pay-changes/approvals?view=all");
    expect(res.status).toBe(401);
  });
});

describe("rule 5: the main account can't decide a pay step that isn't its own", () => {
  it("approve, reject and return on the HR head's step: today's actRefusal, nothing saved or logged", async () => {
    const view = await sent(db.angelica, EXAMPLE_A, rhea);
    const before = await PayChangeRequest.findById(view._id).lean();
    const refused = [403, { message: PAY_MESSAGES.waitingFor("HrHead") }];

    let res = await act(boss, "approve", view);
    expect([res.status, res.body]).toEqual(refused);
    res = await act(boss, "reject", view, { reason: "No" });
    expect([res.status, res.body]).toEqual(refused);
    res = await act(boss, "return", view, { amount: 23000, note: "Lower" });
    expect([res.status, res.body]).toEqual(refused);

    expect(await PayChangeRequest.findById(view._id).lean()).toEqual(before);
    expect(await BasicPayChange.countDocuments()).toBe(0);
    expect(
      await ActivityLog.countDocuments({
        action: { $in: ["payChange.approve", "payChange.reject", "payChange.return"] },
      }),
    ).toBe(0);

    // Maricel, who holds the step, still can
    expect((await act(db.maricel, "approve", view)).status).toBe(200);
  });

  it("its own step (the President's change) it decides, as before", async () => {
    const view = await sent(db.gregorio, {
      amount: 160000,
      effectiveFrom: "2026-11-02",
      reason: "Board",
    });
    const res = await act(boss, "approve", view);
    expect([res.status, res.body.message]).toEqual([200, "Pay change approved."]);
  });
});
