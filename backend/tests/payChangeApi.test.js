// Pay change requests through the API (pay change approval, PR C2; routes/payChanges.js,
// utils/payChangeRecords.js): sending and every refusal, the chain HR head > Vice
// President > President (PC1), reject, change and return, accept, resend, decline,
// cancel, double clicks, the final approval's pay history (N9) and its recovery, the
// saved pay copy (N10), the badges, and the activity log (N8). Examples A, A2, B and C
// are section 4 of the Dec 1 refresh, checked to the centavo through the real 13th month
// route. Who may call what (N1 to N7) is payChangeAccess.test.js; the pure rules are
// payChange.test.js. The Dec 7 rule change is here too: a first pay counts from the
// start date, which Edit Employee may still correct (FP-A, FP-C); nothing holds it for
// attendance any more.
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
const PayChangeRequest = require("../models/payChangeRequest");
const BasicPayChange = require("../models/basicPayChange");
const { manilaToday } = require("../utils/leaveCredits");
const {
  MESSAGES,
  DECLINED_REASON,
  addMonthsKey,
  seenRefusal,
} = require("../utils/payChange");

let mongo;
let boss;
let rhea;
const db = {};

const day = (key) => new Date(`${key}T00:00:00Z`);
const dayBefore = (key) => {
  const at = day(key);
  at.setUTCDate(at.getUTCDate() - 1);
  return at.toISOString().slice(0, 10);
};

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
const employee = async (username, fullName, department, position, job = {}, status = "Active") => {
  const [firstName, lastName] = fullName.split(" ");
  lastNumber += 1;
  const who = await account({ username, role: "Employee", status });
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

const setJob = (who, fields) =>
  Settings.updateOne(
    { userId: who.id },
    Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [
        `general.jobDescription.${key}`,
        value,
      ]),
    ),
  );

const call = (method, url, who, body) => {
  const req = request(app)
    [method](url)
    .set({ Authorization: `Bearer ${who.token}` });
  return body === undefined ? req : req.send(body);
};

const EXAMPLE_A = {
  amount: 24000,
  effectiveFrom: "2026-10-11",
  reason: "Yearly review",
};
const send = (who, body, by = boss) =>
  call("post", "/api/pay-changes", by, { userId: who.id, ...body });
const sent = async (who, body = EXAMPLE_A, by = boss) => {
  const res = await send(who, body, by);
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
const approved = async (who, view) => {
  const res = await act(who, "approve", view);
  expect(res.status).toBe(200);
  return res.body.request;
};
const throughChain = async (view, approvers) => {
  let current = view;
  for (const who of approvers) current = await approved(who, current);
  return current;
};
const answer = (action, view, body = {}, by = boss) =>
  call("post", `/api/pay-changes/${view._id}/${action}`, by, body);
const stored = (view) => PayChangeRequest.findById(view._id).lean();
const historyOf = async (who) =>
  (await BasicPayChange.find({ userId: who.id }).sort({ effectiveFrom: 1 }).lean()).map(
    (entry) => [entry.amount, entry.effectiveFrom.toISOString().slice(0, 10), entry.source],
  );
const savedPay = async (who) =>
  (await Settings.findOne({ userId: who.id }).lean()).general.jobDescription;
const total2026 = async (who) => {
  const res = await call(
    "get",
    `/api/thirteenth-month/${who.id}?year=2026`,
    boss,
  );
  expect(res.status).toBe(200);
  return res.body.row.total;
};
const steps = (view) =>
  view.rounds[view.rounds.length - 1].chain.map(
    (entry) => `${entry.stage} ${entry.status}${entry.skipReason ? ` (${entry.skipReason})` : ""}`,
  );
const me = async (who) => {
  const res = await call("get", "/api/auth/me", who);
  expect(res.status).toBe(200);
  return [res.body.user.pendingPayApprovals, res.body.user.returnedPayChanges];
};
// The /me reply's user (C4: decidesPay, approves)
const meUser = async (who) => {
  const res = await call("get", "/api/auth/me", who);
  expect(res.status).toBe(200);
  return res.body.user;
};
// The sign-in reply's user, after giving the account a password to sign in with
const signedIn = async (who) => {
  const password = "Sign-in-2026";
  await User.updateOne(
    { _id: who.id },
    { $set: { password: bcrypt.hashSync(password, 4) } },
  );
  const res = await request(app)
    .post("/api/auth/login")
    .send({ username: who.user.username, password });
  expect(res.status).toBe(200);
  return res.body.user;
};
// decidesPay in the sign-in and the /me replies, with the person's username
const decidesPay = async (who) => [
  who.user.username,
  (await signedIn(who)).decidesPay,
  (await meUser(who)).decidesPay,
];

const HR = () => [db.maricel, db.celia, db.gregorio];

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
  db.arnel = await employee("areyes", "Arnel Reyes", "Procurement", "Procurement Head");
  db.carlo = await employee("cmercado", "Carlo Mercado", "Procurement", "Procurement Staff", {
    basicPay: 24000,
    startDate: day("2026-08-03"),
    employmentType: "Probationary",
  });
  db.liza = await employee(
    "lfernandez",
    "Liza Fernandez",
    "HR",
    "HR Staff",
    {
      basicPay: 18000,
      startDate: day("2026-06-01"),
      resignationDate: day("2026-10-16"),
    },
    "Resigned",
  );
  rhea = await account({
    username: "hr.rhea",
    role: "Admin",
    firstName: "Rhea",
    lastName: "Cruz",
    pageAccess: ["pay-changes", "thirteenth-month"],
    payAccess: [db.angelica.id, db.carlo.id],
  });
  await Dropdown.create({
    designations: ["Head Office"],
    departments: ["HR", "Procurement", "Board"],
    employmentTypes: ["Regular", "Probationary"],
    departmentHeads: { HR: db.maricel.id, Procurement: db.arnel.id },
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
      PayChangeRequest,
      BasicPayChange,
    ].map((Model) => Model.deleteMany({})),
  );
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

describe("sending (rules 6 to 12, PC1, PC3)", () => {
  it("sends example A: Pending at the HR head, with the figures and the 13th month effect", async () => {
    const res = await send(db.angelica, EXAMPLE_A);
    expect(res.status).toBe(201);
    expect(res.body.message).toBe("Pay change sent for approval.");
    expect(res.body.warnings).toEqual([]);
    const view = res.body.request;
    expect(view).toMatchObject({
      userId: db.angelica.id,
      employee: { name: "Angelica Ramos", department: "HR", position: "HR Staff" },
      kind: "Change",
      status: "Pending",
      open: true,
      amount: 24000,
      effectiveFrom: "2026-10-11",
      previousAmount: 22000,
      percentChange: 9.09,
      currentPay: 22000,
      payUntil: null,
      round: 1,
      step: 1,
      waiting: {
        step: 1,
        stage: "HrHead",
        label: "HR head",
        holders: [{ userId: db.maricel.id, name: "Maricel Santos" }],
      },
      thirteenthMonth: { year: 2026, before: 22000, after: 22446.97 },
    });
    expect(steps(view)).toEqual([
      "HrHead Pending",
      "VicePresident Waiting",
      "President Waiting",
    ]);
    // Nothing counts until it is approved
    expect(await BasicPayChange.countDocuments()).toBe(0);
    expect((await savedPay(db.angelica)).basicPay).toBe(22000);
  });

  it("warns above 50% and for an earlier year, and still sends", async () => {
    const res = await send(db.angelica, {
      amount: 40000,
      effectiveFrom: "2025-12-01",
      reason: "Promotion",
    });
    expect(res.status).toBe(201);
    expect(res.body.warnings).toEqual([
      "The change is more than 50%.",
      "The effectivity date is in an earlier year (2025).",
    ]);
  });

  it.each([
    ["an amount of 0 (N12)", { amount: 0 }, 400, MESSAGES.amount],
    ["an amount finer than a centavo", { amount: 24000.005 }, 400, MESSAGES.amount],
    ["an amount that isn't a number", { amount: "lots" }, 400, MESSAGES.amount],
    ["an impossible day", { effectiveFrom: "2026-02-30" }, 400, MESSAGES.date],
    [
      "a day before the start date",
      { effectiveFrom: "2025-08-31" },
      400,
      MESSAGES.beforeStart("September 1, 2025"),
    ],
    [
      "a day more than 6 months ahead",
      { effectiveFrom: addMonthsKey(addMonthsKey(manilaToday(), 6), 1) },
      400,
      MESSAGES.tooFar(
        new Date(`${addMonthsKey(manilaToday(), 6)}T00:00:00Z`).toLocaleDateString(
          "en-US",
          { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" },
        ),
      ),
    ],
    ["no reason", { reason: "  " }, 400, MESSAGES.reason],
    ["a reason over 500 characters", { reason: "x".repeat(501) }, 400, MESSAGES.reason],
    ["the pay already in force that day", { amount: 22000 }, 400, MESSAGES.nothingChanges],
  ])("refuses %s and saves nothing", async (_, changes, status, message) => {
    const res = await send(db.angelica, { ...EXAMPLE_A, ...changes });
    expect([res.status, res.body.message]).toEqual([status, message]);
    expect(await PayChangeRequest.countDocuments()).toBe(0);
  });

  it("404 for no such employee, a bad id, or an Admin account, before any rule", async () => {
    for (const userId of [
      String(new mongoose.Types.ObjectId()),
      "not-an-id",
      rhea.id,
      boss.id,
    ]) {
      const res = await call("post", "/api/pay-changes", boss, {
        userId,
        amount: 0,
      });
      expect([res.status, res.body.message]).toEqual([404, "Employee not found."]);
    }
  });

  it("rule 9: one open request per employee, a returned one included", async () => {
    const view = await sent(db.angelica);
    let res = await send(db.angelica, { ...EXAMPLE_A, amount: 25000 });
    expect([res.status, res.body.message]).toEqual([
      409,
      "A pay change for Angelica Ramos is already open. Cancel it first.",
    ]);
    await act(db.maricel, "return", view, { amount: 23500, note: "Lower" });
    res = await send(db.angelica, { ...EXAMPLE_A, amount: 25000 });
    expect(res.status).toBe(409);
    expect(await PayChangeRequest.countDocuments()).toBe(1);
  });

  it("two sends at the same moment: the database lets one through (E11000 becomes 409)", async () => {
    const results = await Promise.all([
      send(db.angelica, EXAMPLE_A),
      send(db.angelica, { ...EXAMPLE_A, amount: 25000 }),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
    const refused = results.find((res) => res.status === 409);
    expect(refused.body.message).toBe(
      "A pay change for Angelica Ramos is already open. Cancel it first.",
    );
    expect(await PayChangeRequest.countDocuments()).toBe(1);
  });

  it("PC3: refused while HR has no head, or while two people are the Vice President", async () => {
    await Dropdown.updateOne({}, { $unset: { "departmentHeads.HR": "" } });
    let res = await send(db.angelica, EXAMPLE_A);
    expect([res.status, res.body.message]).toEqual([409, MESSAGES.noHrHead]);

    await Dropdown.updateOne({}, { $set: { "departmentHeads.HR": db.maricel.id } });
    await setJob(db.paolo, { position: "Vice President" });
    res = await send(db.angelica, EXAMPLE_A);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(
      "This change can't go through approval: more than one person is the Vice President (Celia Navarro, Paolo Garcia). Correct their positions first.",
    );
    expect(await PayChangeRequest.countDocuments()).toBe(0);
  });

  it("example C: a resigned employee, not after the last working day", async () => {
    const res = await send(db.liza, {
      amount: 19200,
      effectiveFrom: "2026-10-17",
      reason: "Adjustment",
    });
    expect([res.status, res.body.message]).toEqual([
      400,
      MESSAGES.afterLastDay("October 16, 2026"),
    ]);
  });

  it("a first pay (decided d): the start date, no old amount, the chain of a blank department", async () => {
    const pia = await employee("pnew", "Pia New", "", "", {
      basicPay: 0,
      payNotSet: true,
      startDate: day("2026-11-16"),
    });
    const res = await send(pia, { amount: 20000, reason: "Hired" });
    expect(res.status).toBe(201);
    expect(res.body.request).toMatchObject({
      kind: "First",
      effectiveFrom: "2026-11-16",
      previousAmount: null,
      percentChange: null,
      currentPay: null,
      thirteenthMonth: { year: 2026, before: null },
    });
    expect(steps(res.body.request)).toEqual([
      "HrHead Pending",
      "VicePresident Waiting",
      "President Waiting",
    ]);
    const other = await send(pia, {
      amount: 20000,
      effectiveFrom: "2026-11-17",
      reason: "Hired",
    });
    expect([other.status, other.body.message]).toEqual([
      409,
      "A pay change for Pia New is already open. Cancel it first.",
    ]);
  });
});

describe("the chain, step by step (PC1, rules 14 and 18, N9, N10)", () => {
  it("example A: HR head, Vice President, President; the Baseline and the approved pay; 22,446.97", async () => {
    const view = await sent(db.angelica);
    let res = await act(db.maricel, "approve", view);
    expect([res.status, res.body.message]).toEqual([
      200,
      "Approved. Sent to the Vice President.",
    ]);
    expect(res.body.request.step).toBe(2);
    res = await act(db.celia, "approve", res.body.request, { note: "Fine" });
    expect(res.body.message).toBe("Approved. Sent to the President.");
    res = await act(db.gregorio, "approve", res.body.request);
    expect([res.status, res.body.message]).toEqual([200, "Pay change approved."]);
    expect(res.body.request).toMatchObject({
      status: "Approved",
      open: false,
      replacedAmount: null,
      sentAndApprovedBySameAccount: false,
    });

    const saved = await stored(view);
    expect(saved.open).toBe(false);
    expect(saved.payChangeId).toBeDefined();
    expect(saved.rounds[0].chain.map((entry) => String(entry.decidedBy))).toEqual([
      db.maricel.id,
      db.celia.id,
      db.gregorio.id,
    ]);
    expect(await historyOf(db.angelica)).toEqual([
      [22000, "2025-09-01", "Baseline"],
      [24000, "2026-10-11", "Approved"],
    ]);
    const record = await BasicPayChange.findById(saved.payChangeId).lean();
    expect(String(record.requestId)).toBe(view._id);
    expect(String(record.approvedBy)).toBe(db.gregorio.id);
    expect(String(record.changedBy)).toBe(String(boss.user._id));
    // N10: the saved pay is the pay in force today
    expect(await savedPay(db.angelica)).toMatchObject({ basicPay: 24000, payNotSet: false });
    expect(await total2026(db.angelica)).toBe(22446.97);
  });

  it("example A2: returned with changes at the HR head, accepted, round 2 approved: 22,272.73", async () => {
    const view = await sent(db.angelica);
    const res = await act(db.maricel, "return", view, {
      amount: 23500,
      effectiveFrom: "2026-10-26",
      note: "Raise starts after the evaluation period",
    });
    expect([res.status, res.body.message]).toEqual([
      200,
      "Returned to the requester with your changes.",
    ]);
    expect(res.body.request.status).toBe("Returned");
    expect(res.body.request.rounds[0].returned).toMatchObject({
      stage: "HrHead",
      amount: 23500,
      effectiveFrom: "2026-10-26",
      byName: "Maricel Santos",
    });

    const returnedList = await call("get", "/api/pay-changes?view=returned", boss);
    expect(returnedList.body.requests.map((one) => one._id)).toEqual([view._id]);
    expect(await me(boss)).toEqual([0, 1]);

    const accepted = await answer("accept-changes", view, { round: 1 });
    expect([accepted.status, accepted.body.message]).toEqual([
      200,
      "Changes accepted. Sent for approval again.",
    ]);
    expect(accepted.body.request).toMatchObject({
      status: "Pending",
      round: 2,
      step: 1,
      amount: 23500,
      effectiveFrom: "2026-10-26",
    });
    expect(accepted.body.request.rounds[0].response).toMatchObject({ action: "Accepted" });

    await throughChain(accepted.body.request, HR());
    expect(await historyOf(db.angelica)).toEqual([
      [22000, "2025-09-01", "Baseline"],
      [23500, "2026-10-26", "Approved"],
    ]);
    expect(await total2026(db.angelica)).toBe(22272.73);
  });

  it("example B: future-dated, his department head takes no step (PC2); 9,977.27; the pay copy waits for Dec 21", async () => {
    const view = await sent(db.carlo, {
      amount: 26000,
      effectiveFrom: "2026-12-21",
      reason: "Regularization",
    });
    expect(view.waiting.holders.map((one) => one.name)).toEqual(["Maricel Santos"]);
    const arnel = await act(db.arnel, "approve", view);
    expect([arnel.status, arnel.body.message]).toEqual([404, "Pay change request not found."]);

    await throughChain(view, HR());
    expect(await total2026(db.carlo)).toBe(9977.27);
    expect((await savedPay(db.carlo)).basicPay).toBe(
      manilaToday() < "2026-12-21" ? 24000 : 26000,
    );
  });

  it("example C: resigned in the middle of a cut-off: 6,875.00 becomes 6,900.00", async () => {
    expect(await total2026(db.liza)).toBe(6875);
    const view = await sent(db.liza, {
      amount: 19200,
      effectiveFrom: "2026-10-12",
      reason: "Adjustment",
    });
    await throughChain(view, HR());
    expect(await total2026(db.liza)).toBe(6900);
  });

  it("the Baseline is written once: a second change adds only its own record", async () => {
    await throughChain(await sent(db.angelica), HR());
    await throughChain(
      await sent(db.angelica, { amount: 25000, effectiveFrom: "2026-11-11", reason: "Again" }),
      HR(),
    );
    expect(await historyOf(db.angelica)).toEqual([
      [22000, "2025-09-01", "Baseline"],
      [24000, "2026-10-11", "Approved"],
      [25000, "2026-11-11", "Approved"],
    ]);
  });

  it("rule 18: a change on a day that already has a record replaces it, and keeps the old amount", async () => {
    await throughChain(await sent(db.angelica), HR());
    const last = await throughChain(
      await sent(db.angelica, { ...EXAMPLE_A, amount: 24500 }),
      HR(),
    );
    expect(last.replacedAmount).toBe(24000);
    expect(await historyOf(db.angelica)).toEqual([
      [22000, "2025-09-01", "Baseline"],
      [24500, "2026-10-11", "Approved"],
    ]);
  });

  it("shows payUntil before approval: a backdated change stops the day before a later record", async () => {
    const future = addMonthsKey(manilaToday(), 1);
    await throughChain(
      await sent(db.angelica, { amount: 25000, effectiveFrom: future, reason: "Next" }),
      HR(),
    );
    const view = await sent(db.angelica);
    expect(view.payUntil).toBe(dayBefore(future));
    expect(view.currentPay).toBe(22000);
  });

  it("an approved first pay clears \"Pay needs an update\" and starts the history (N10)", async () => {
    const pia = await employee("pnew", "Pia New", "", "", {
      basicPay: 0,
      payNotSet: true,
      startDate: day("2026-11-16"),
    });
    const view = await sent(pia, { amount: 20000, reason: "Hired" });
    expect((await savedPay(pia)).payNotSet).toBe(true);
    await throughChain(view, HR());
    expect(await historyOf(pia)).toEqual([[20000, "2026-11-16", "Approved"]]);
    expect(await savedPay(pia)).toMatchObject({ basicPay: 20000, payNotSet: false });
  });

  it("the Vice President's own goes to the President, and the HR head's own skips her step (PC1)", async () => {
    const celias = await sent(db.celia, { amount: 35000, effectiveFrom: "2026-11-02", reason: "Review" });
    expect(steps(celias)).toEqual(["President Pending"]);
    await throughChain(celias, [db.gregorio]);

    const maricels = await sent(db.maricel, { amount: 35000, effectiveFrom: "2026-11-02", reason: "Review" });
    expect(steps(maricels)).toEqual([
      "HrHead Skipped (own pay)",
      "VicePresident Pending",
      "President Waiting",
    ]);
    expect(maricels.step).toBe(2);
    expect((await act(db.maricel, "approve", maricels)).status).toBe(404);
    await throughChain(maricels, [db.celia, db.gregorio]);
    expect((await stored(maricels)).status).toBe("Approved");
  });

  it("decision 7: the main account sends and approves the President's change, marked and logged", async () => {
    const view = await sent(db.gregorio, { amount: 160000, effectiveFrom: "2026-11-02", reason: "Board" });
    expect(steps(view)).toEqual(["SuperAdmin Pending"]);
    expect(view.waiting.label).toBe("Main account");
    expect(await me(boss)).toEqual([1, 0]);
    const res = await act(boss, "approve", view);
    expect([res.status, res.body.message]).toEqual([200, "Pay change approved."]);
    expect((await stored(view)).sentAndApprovedBySameAccount).toBe(true);
    const entry = await ActivityLog.findOne({ action: "payChange.approve" }).lean();
    expect(entry).toMatchObject({ group: "payChanges", targetName: "Gregorio Esguerra (AC-001)" });
  });

  it("rule 17: the final approval checks the figures again and refuses what no longer fits", async () => {
    const view = await sent(db.angelica);
    const atPresident = await throughChain(view, [db.maricel, db.celia]);
    await setJob(db.angelica, { startDate: day("2026-10-12") });
    const res = await act(db.gregorio, "approve", atPresident);
    expect([res.status, res.body.message]).toEqual([
      400,
      "This change can't be approved: The effectivity date can't be before the start date (October 12, 2026).",
    ]);
    expect(await stored(view)).toMatchObject({ status: "Pending", step: 3, open: true });
    expect(await BasicPayChange.countDocuments()).toBe(0);
  });
});

describe("reject, return, answer and cancel (rules 15, 16, 20)", () => {
  it("rule 15: a reject needs a reason and ends the request; the Vice President never sees it", async () => {
    const view = await sent(db.angelica);
    let res = await act(db.maricel, "reject", view);
    expect([res.status, res.body.message]).toEqual([400, MESSAGES.rejectReason]);
    res = await act(db.maricel, "reject", view, { reason: "Not this year" });
    expect([res.status, res.body.message]).toEqual([200, "Pay change rejected."]);
    expect(res.body.request).toMatchObject({ status: "Rejected", open: false });

    const celia = await call("get", "/api/pay-changes/approvals", db.celia);
    expect(celia.body.requests).toEqual([]);
    expect((await act(db.celia, "approve", { ...view, step: 2 })).status).toBe(404);
    // The employee can have a new one
    expect((await send(db.angelica, EXAMPLE_A)).status).toBe(201);
  });

  it("rule 16: a return must change something and carry a note", async () => {
    const view = await sent(db.angelica);
    let res = await act(db.maricel, "return", view, { amount: 23500 });
    expect([res.status, res.body.message]).toEqual([400, MESSAGES.returnNote]);
    res = await act(db.maricel, "return", view, { note: "Same" });
    expect([res.status, res.body.message]).toEqual([400, MESSAGES.returnNothing]);
    res = await act(db.maricel, "return", view, { amount: 0, note: "Zero" });
    expect([res.status, res.body.message]).toEqual([400, MESSAGES.amount]);
    expect((await stored(view)).status).toBe("Pending");
  });

  it("a return at the Vice President's step goes back to the requester; a resend starts again at the HR head", async () => {
    const atVp = await approved(db.maricel, await sent(db.angelica));
    await act(db.celia, "return", atVp, { effectiveFrom: "2026-11-01", note: "Later" });

    const missing = await answer("resend", atVp, { amount: 24000 });
    expect([missing.status, missing.body.message]).toEqual([400, MESSAGES.date]);
    const res = await answer("resend", atVp, {
      amount: 24000,
      effectiveFrom: "2026-11-02",
      round: 1,
    });
    expect([res.status, res.body.message]).toEqual([200, "Pay change sent for approval again."]);
    expect(res.body.request).toMatchObject({
      round: 2,
      step: 1,
      effectiveFrom: "2026-11-02",
      reason: "Yearly review",
    });
    expect(res.body.request.rounds[0].response.action).toBe("Edited");
    expect(steps(res.body.request)[0]).toBe("HrHead Pending");
  });

  it("decline cancels the request; answering what isn't returned is refused", async () => {
    const view = await sent(db.angelica);
    let res = await answer("accept-changes", view);
    expect([res.status, res.body.message]).toEqual([409, MESSAGES.notReturned]);
    await act(db.maricel, "return", view, { amount: 23500, note: "Lower" });
    res = await answer("decline-changes", view, { note: "We keep ours" });
    expect([res.status, res.body.message]).toEqual([
      200,
      "Returned changes declined. The request is cancelled.",
    ]);
    expect(await stored(view)).toMatchObject({
      status: "Cancelled",
      open: false,
      cancelReason: DECLINED_REASON,
    });
    res = await answer("decline-changes", view);
    expect(res.status).toBe(409);
  });

  it("rule 20: an Admin with the tick cancels an open request; a closed one can't be cancelled", async () => {
    const view = await sent(db.angelica);
    let res = await answer("cancel", view, { reason: "Sent by mistake" }, rhea);
    expect([res.status, res.body.message]).toEqual([200, "Pay change request cancelled."]);
    expect(res.body.request).toMatchObject({
      status: "Cancelled",
      cancelReason: "Sent by mistake",
      cancelledByName: "Rhea Cruz",
    });
    res = await answer("cancel", view);
    expect([res.status, res.body.message]).toEqual([409, "This pay change was already cancelled."]);
    // N6: it no longer waits on the HR head, who never decided it
    expect((await act(db.maricel, "approve", view)).status).toBe(404);
  });

  it("a round sent by the requester must be the request's", async () => {
    const view = await sent(db.angelica);
    await act(db.maricel, "return", view, { amount: 23500, note: "Lower" });
    let res = await answer("accept-changes", view, { round: 2 });
    expect([res.status, res.body.message]).toEqual([409, MESSAGES.staleView]);
    res = await answer("accept-changes", view, { round: "x" });
    expect([res.status, res.body.message]).toEqual([400, MESSAGES.noView]);
  });
});

describe("double clicks (rule 17, C1 handover)", () => {
  it("a decision needs the round and step the screen showed", async () => {
    const view = await sent(db.angelica);
    const res = await call("patch", `/api/pay-changes/${view._id}/approve`, db.maricel, {});
    expect([res.status, res.body.message]).toEqual([400, MESSAGES.noView]);
    expect((await stored(view)).step).toBe(1);
  });

  it("PC5: one person in two steps decides each in turn; a late second click doesn't decide the next one", async () => {
    // Vic heads HR and is the Vice President
    await setJob(db.celia, { position: "Adviser" });
    const vic = await employee("vtan", "Vic Tan", "HR", "Vice President");
    await Dropdown.updateOne({}, { $set: { "departmentHeads.HR": vic.id } });

    const view = await sent(db.angelica);
    const [first, late] = [await act(vic, "approve", view), await act(vic, "approve", view)];
    expect([first.status, first.body.request.step]).toEqual([200, 2]);
    expect([late.status, late.body.message]).toEqual([409, MESSAGES.staleView]);
    expect((await stored(view)).step).toBe(2);

    const second = await act(vic, "approve", first.body.request);
    expect([second.status, second.body.message]).toEqual([200, "Approved. Sent to the President."]);
  });

  it("two decisions at the same moment: one is saved, the other gets 409", async () => {
    const view = await sent(db.angelica);
    const results = await Promise.all([
      act(db.maricel, "approve", view),
      act(db.maricel, "reject", view, { reason: "No" }),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    const saved = await stored(view);
    expect(saved.rounds[0].chain[0].status).not.toBe("Pending");
  });
});

describe("the final approval's recovery (C1 handover)", () => {
  it("a failed history write puts the request back at the last step, open; nothing is recorded; a retry works", async () => {
    const atPresident = await throughChain(await sent(db.angelica), [db.maricel, db.celia]);
    jest
      .spyOn(BasicPayChange, "findOneAndUpdate")
      .mockImplementationOnce(() => ({
        lean: () => Promise.reject(new Error("disk full")),
      }));
    jest.spyOn(console, "error").mockImplementation(() => {});

    let res = await act(db.gregorio, "approve", atPresident);
    expect([res.status, res.body.message]).toEqual([
      500,
      "The pay change couldn't be approved because the pay history couldn't be saved. It is still waiting for your approval; please try again.",
    ]);
    const back = await stored(atPresident);
    expect(back).toMatchObject({ status: "Pending", open: true, step: 3 });
    expect(back.rounds[0].chain[2].status).toBe("Pending");
    expect(back).not.toHaveProperty("replacedAmount");
    // Only the Baseline may be left: it changes no day's pay
    expect(await historyOf(db.angelica)).toEqual([[22000, "2025-09-01", "Baseline"]]);
    expect((await savedPay(db.angelica)).basicPay).toBe(22000);
    expect(await total2026(db.angelica)).toBe(22000);

    res = await act(db.gregorio, "approve", atPresident);
    expect(res.status).toBe(200);
    expect(await historyOf(db.angelica)).toEqual([
      [22000, "2025-09-01", "Baseline"],
      [24000, "2026-10-11", "Approved"],
    ]);
  });

  it("while the history is written, the employee's one open slot stays taken", async () => {
    const atPresident = await throughChain(await sent(db.angelica), [db.maricel, db.celia]);
    let during;
    const real = BasicPayChange.findOneAndUpdate.bind(BasicPayChange);
    jest.spyOn(BasicPayChange, "findOneAndUpdate").mockImplementationOnce((...args) => ({
      lean: async () => {
        during = await send(db.angelica, { ...EXAMPLE_A, amount: 26000 });
        return real(...args).lean();
      },
    }));
    const res = await act(db.gregorio, "approve", atPresident);
    expect(res.status).toBe(200);
    expect(during.status).toBe(409);
    expect((await stored(atPresident)).open).toBe(false);
  });
});

// Dec 7 rule change. A new hire with no pay yet: Pia, started Mon Nov 16, 2026. Her
// first pay takes the full chain, like any change.
const FIRST_PAY = { amount: 20000, reason: "Hired" };
const newHire = (job = {}, username = "pnew", fullName = "Pia New") =>
  employee(username, fullName, "Procurement", "Procurement Staff", {
    basicPay: 0,
    payNotSet: true,
    startDate: day("2026-11-16"),
    employmentType: "Probationary",
    ...job,
  });

// A first pay always counts from the start date (FP-A). Edit Employee changes the start
// date with no approval step, and the pay follows it (FP-C): before the final approval
// the record is dated the start date as it is then; after it, the 13th month counts
// from the new start date at the first pay's amount. Pia started Mon Nov 16, 2026 at
// 20,000; from Mon Nov 2 the year gives 3,289.14.
describe("FP-A and FP-C: the pay follows the start date", () => {
  const editStart = (who, key, by = boss) =>
    call("put", `/api/employee/edit-employee-via-admin/${who.id}`, by, { startDate: key });
  // What the 13th month route gives someone hired that day at 20,000 who never had a
  // pay change: a second new hire, saved the old way
  const hiredOn = async (key, username) => {
    const twin = await employee(username, "Tina Twin", "Procurement", "Procurement Staff", {
      basicPay: 20000,
      startDate: day(key),
      employmentType: "Probationary",
    });
    return total2026(twin);
  };

  it("after the approval: moved earlier or later, the 13th month counts from the new start date at the first pay's amount", async () => {
    const pia = await newHire();
    await throughChain(await sent(pia, FIRST_PAY), HR());
    const fromNov16 = await total2026(pia);
    expect(fromNov16).toBe(await hiredOn("2026-11-16", "twin16"));

    // Earlier: Mon Nov 2. No approval, nothing for anyone to decide.
    let res = await editStart(pia, "2026-11-02");
    expect(res.status).toBe(200);
    expect((await savedPay(pia)).startDate).toEqual(day("2026-11-02"));
    expect(await total2026(pia)).toBe(3289.14);
    expect(await hiredOn("2026-11-02", "twin02")).toBe(3289.14);

    // Later: Tue Dec 1
    res = await editStart(pia, "2026-12-01");
    expect(res.status).toBe(200);
    const fromDec1 = await total2026(pia);
    expect(fromDec1).toBe(await hiredOn("2026-12-01", "twin01"));
    expect(fromDec1).toBeLessThan(fromNov16);
    expect(fromNov16).toBeLessThan(3289.14);

    // The edit touched neither the pay nor its history, and opened nothing
    expect(await historyOf(pia)).toEqual([[20000, "2026-11-16", "Approved"]]);
    expect(await savedPay(pia)).toMatchObject({ basicPay: 20000, payNotSet: false });
    expect(await PayChangeRequest.countDocuments({ open: true })).toBe(0);
    for (const who of [db.maricel, db.celia, db.gregorio, boss]) {
      expect(await me(who)).toEqual([0, 0]);
    }
  });

  it("after the approval: the row's cut-offs give nothing before the new start date and leave no unpaid gap after it", async () => {
    const pia = await newHire();
    await throughChain(await sent(pia, FIRST_PAY), HR());
    expect((await editStart(pia, "2026-11-02")).status).toBe(200);
    const res = await call("get", `/api/thirteenth-month/${pia.id}?year=2026`, boss);
    expect(res.body.row.flags ?? []).toEqual([]);
    const cutoffs = res.body.row.cutoffs.map((one) => [one.cutoff, one.weekdaysEmployed, one.amount]);
    // Employed Nov 2 to Dec 31: 7 of the 12 weekdays of Oct 26 to Nov 10, then every day
    expect(cutoffs.filter(([, days]) => days > 0)).toEqual([
      ["2026-10-2nd", 7, 486.11],
      ["2026-11-1st", 11, 833.33],
      ["2026-11-2nd", 11, 833.33],
      ["2026-12-1st", 11, 833.33],
      ["2026-12-yearEnd", 4, 303.03],
    ]);
    expect(cutoffs.filter(([, days, amount]) => days === 0 && amount !== 0)).toEqual([]);
  });

  it("before the approval: an open first pay shows the corrected start date, and is approved and recorded from it", async () => {
    const pia = await newHire();
    const view = await sent(pia, FIRST_PAY);
    expect(view.effectiveFrom).toBe("2026-11-16");
    expect((await editStart(pia, "2026-11-02")).status).toBe(200);

    // What each approver sees before deciding, and the requester's list
    const seenBy = async (who) => {
      const [row] = (await call("get", "/api/pay-changes/approvals", who)).body.requests;
      expect(row).toMatchObject({
        _id: view._id,
        effectiveFrom: "2026-11-02",
        canDecide: true,
        thirteenthMonth: { year: 2026, before: null, after: 3289.14 },
      });
    };
    await seenBy(db.maricel);
    const [listed] = (await call("get", "/api/pay-changes", boss)).body.requests;
    expect(listed.effectiveFrom).toBe("2026-11-02");

    const atVp = await approved(db.maricel, view);
    // An earlier step saves nothing about the date
    expect((await stored(view)).effectiveFrom).toEqual(day("2026-11-16"));
    await seenBy(db.celia);
    const atPresident = await approved(db.celia, atVp);
    await seenBy(db.gregorio);
    const res = await act(db.gregorio, "approve", atPresident);
    expect([res.status, res.body.message]).toEqual([200, "Pay change approved."]);
    expect(res.body.request.effectiveFrom).toBe("2026-11-02");
    expect(await historyOf(pia)).toEqual([[20000, "2026-11-02", "Approved"]]);
    const saved = await stored(view);
    expect(saved.effectiveFrom).toEqual(day("2026-11-02"));
    expect(saved.rounds[0].effectiveFrom).toEqual(day("2026-11-02"));
    expect(await total2026(pia)).toBe(3289.14);
  });

  it("before the final approval, moved later while it waits on the President: the record is dated the later start date", async () => {
    const pia = await newHire();
    const atPresident = await throughChain(await sent(pia, FIRST_PAY), [db.maricel, db.celia]);
    expect((await editStart(pia, "2026-12-01")).status).toBe(200);
    await approved(db.gregorio, atPresident);
    expect(await historyOf(pia)).toEqual([[20000, "2026-12-01", "Approved"]]);
    expect(await total2026(pia)).toBe(await hiredOn("2026-12-01", "twin01"));
  });

  it("returned, then the start date corrected: accepting starts the new round from the new start date", async () => {
    const pia = await newHire();
    const view = await sent(pia, FIRST_PAY);
    await act(db.maricel, "return", view, { amount: 19000, note: "Per the offer" });
    expect((await editStart(pia, "2026-11-09")).status).toBe(200);
    const res = await answer("accept-changes", view);
    expect(res.status).toBe(200);
    expect(res.body.request).toMatchObject({ round: 2, amount: 19000, effectiveFrom: "2026-11-09" });
    await throughChain(res.body.request, HR());
    expect(await historyOf(pia)).toEqual([[19000, "2026-11-09", "Approved"]]);
  });

  it("attendance never holds a first pay, and keepPayStart means nothing any more", async () => {
    const pia = await newHire({ startDate: day("2026-11-02") });
    await Attendance.insertMany(
      ["2026-10-30", "2026-11-02", "2026-11-03"].map((key) => ({
        userId: pia.id,
        date: day(key),
        timeIn: new Date(`${key}T00:30:00Z`),
        behavior: "On-Time",
      })),
    );
    // A day after the start date is refused outright, with no code and no suggestion
    const later = await send(pia, { ...FIRST_PAY, effectiveFrom: "2026-11-16", keepPayStart: true });
    expect(later.status).toBe(400);
    expect(later.body).toEqual({
      message: "A first pay takes effect on the start date (November 2, 2026).",
    });
    const res = await send(pia, FIRST_PAY);
    expect(res.status).toBe(201);
    expect(res.body.request.effectiveFrom).toBe("2026-11-02");
  });
});

describe("the requester's lists and the profile card", () => {
  it("open, returned and decided (by the year it closed); an unknown view or year is refused", async () => {
    const angelicas = await sent(db.angelica);
    const carlos = await sent(db.carlo, { amount: 25000, effectiveFrom: "2026-11-02", reason: "Review" });
    await act(db.maricel, "return", carlos, { amount: 24500, note: "Lower" });
    const lizas = await sent(db.liza, { amount: 19000, effectiveFrom: "2026-10-01", reason: "Fix" });
    await answer("cancel", lizas);

    const ids = async (query) =>
      (await call("get", `/api/pay-changes${query}`, boss)).body.requests.map((one) => one._id).sort();
    expect(await ids("")).toEqual([angelicas._id, carlos._id].sort());
    expect(await ids("?view=returned")).toEqual([carlos._id]);
    expect(await ids("?view=decided")).toEqual([lizas._id]);
    const year = Number(manilaToday().slice(0, 4));
    expect(await ids(`?view=decided&year=${year}`)).toEqual([lizas._id]);

    let res = await call("get", "/api/pay-changes?view=all", boss);
    expect([res.status, res.body.message]).toEqual([400, "Pick a view: returned, open or decided."]);
    res = await call("get", "/api/pay-changes?view=decided&year=1999", boss);
    expect(res.status).toBe(400);
  });

  it("the profile card: the pay in force, the history with each record's last day, the open request", async () => {
    await throughChain(await sent(db.angelica), HR());
    const open = await sent(db.angelica, { amount: 25000, effectiveFrom: "2026-11-11", reason: "Again" });
    const res = await call("get", `/api/pay-changes/employee/${db.angelica.id}`, boss);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      employee: { userId: db.angelica.id, name: "Angelica Ramos", status: "Active" },
      kind: "Change",
      currentPay: 24000,
      history: [
        { amount: 22000, effectiveFrom: "2025-09-01", until: "2026-10-10", source: "Baseline" },
        { amount: 24000, effectiveFrom: "2026-10-11", until: null, source: "Approved" },
      ],
      open: { _id: open._id, status: "Pending" },
    });
    expect(res.body.requests).toHaveLength(2);
    expect(res.body.requests[1].requestedByName).toBe("admin");

    const one = await call("get", `/api/pay-changes/${open._id}`, boss);
    expect(one.body.request).toMatchObject({ _id: open._id, amount: 25000 });
    expect((await call("get", `/api/pay-changes/${new mongoose.Types.ObjectId()}`, boss)).status).toBe(404);
  });
});

// C6 (the admin Pay Changes page): the card's dates for Edit and resend (choice k), and
// the main account's To approve list
describe("C6: the card's dates and the main account's To approve list (B3, B4)", () => {
  const cardEmployee = async (who, by = boss) => {
    const res = await call("get", `/api/pay-changes/employee/${who.id}`, by);
    expect(res.status).toBe(200);
    return res.body.employee;
  };

  it("B3: the card's employee carries the start date and the last working day as day keys, or null", async () => {
    expect(await cardEmployee(db.liza)).toEqual({
      userId: db.liza.id,
      name: "Liza Fernandez",
      employeeId: "AC-008",
      status: "Resigned",
      startDate: "2026-06-01",
      resignationDate: "2026-10-16",
    });
    // An Admin with the tick and the person on its pay list gets the same dates
    expect(await cardEmployee(db.angelica, rhea)).toMatchObject({
      name: "Angelica Ramos",
      startDate: "2025-09-01",
      resignationDate: null,
    });
  });

  it("B4: the main account's To approve list holds the President's change, not one waiting on the HR head; an Admin's is empty", async () => {
    const gregorios = await sent(db.gregorio, { amount: 160000, effectiveFrom: "2026-11-02", reason: "Board" });
    expect(steps(gregorios)).toEqual(["SuperAdmin Pending"]);
    const angelicas = await sent(db.angelica, EXAMPLE_A, rhea);
    expect(steps(angelicas)[0]).toBe("HrHead Pending");

    let res = await call("get", "/api/pay-changes/approvals?view=pending", boss);
    expect(res.status).toBe(200);
    expect(res.body.requests.map((one) => one._id)).toEqual([gregorios._id]);
    expect(res.body.requests[0]).toMatchObject({
      canDecide: true,
      requestedByName: "admin",
      employee: { name: "Gregorio Esguerra" },
    });

    res = await call("get", "/api/pay-changes/approvals?view=pending", rhea);
    expect([res.status, res.body.requests]).toEqual([200, []]);
  });

  it("Super Admin brief rule 4: view=all gives the main account both, deciding only its own; anyone else 400", async () => {
    const gregorios = await sent(db.gregorio, { amount: 160000, effectiveFrom: "2026-11-02", reason: "Board" });
    const angelicas = await sent(db.angelica, EXAMPLE_A, rhea);

    const res = await call("get", "/api/pay-changes/approvals?view=all", boss);
    expect(res.status).toBe(200);
    const canDecide = Object.fromEntries(
      res.body.requests.map((one) => [one._id, one.canDecide]),
    );
    expect(canDecide).toEqual({ [gregorios._id]: true, [angelicas._id]: false });

    for (const who of [db.maricel, rhea]) {
      const refused = await call("get", "/api/pay-changes/approvals?view=all", who);
      expect([refused.status, refused.body.message]).toEqual([
        400,
        "Pick a view: pending or decided.",
      ]);
    }
  });
});

// C5 B1 (choice c): the card's `sendCheck`, the approvals line of the "Change basic pay"
// window, worked out by the real chain rules while nothing is open
describe("C5 B1: sendCheck on the profile card", () => {
  const card = (who, by = boss) =>
    call("get", `/api/pay-changes/employee/${who.id}`, by);
  const sendCheckOf = async (who, by = boss) => {
    const res = await card(who, by);
    expect(res.status).toBe(200);
    return res.body.sendCheck;
  };
  const step = (stage, label, who) => ({ stage, label, name: who.name });
  // The Admin linked to the HR head (roles plan decision 11)
  const msantosAdmin = () =>
    account({
      username: "msantos.admin",
      role: "Admin",
      pageAccess: ["pay-changes"],
      payAccess: [db.angelica.id, db.celia.id],
      linkedEmployeeId: db.maricel.id,
    });

  it("Angelica's names the HR head, the Vice President and the President, in order", async () => {
    expect(await sendCheckOf(db.angelica)).toEqual({
      steps: [
        step("HrHead", "HR head", db.maricel),
        step("VicePresident", "Vice President", db.celia),
        step("President", "President", db.gregorio),
      ],
      refusal: null,
    });
    // An Admin with the tick and Angelica on its pay list gets the same line
    expect(await sendCheckOf(db.angelica, rhea)).toEqual(await sendCheckOf(db.angelica));
  });

  it("the HR head's own leaves out her step; the Vice President's is the President only", async () => {
    expect(await sendCheckOf(db.maricel)).toEqual({
      steps: [
        step("VicePresident", "Vice President", db.celia),
        step("President", "President", db.gregorio),
      ],
      refusal: null,
    });
    expect(await sendCheckOf(db.celia)).toEqual({
      steps: [step("President", "President", db.gregorio)],
      refusal: null,
    });
  });

  it("the President's own is the main account's step, with no name", async () => {
    expect(await sendCheckOf(db.gregorio)).toEqual({
      steps: [{ stage: "SuperAdmin", label: "Main account", name: null }],
      refusal: null,
    });
  });

  it("PC3: with no HR head, the send route's refusal and no steps", async () => {
    await Dropdown.updateOne({}, { $unset: { "departmentHeads.HR": "" } });
    expect(await sendCheckOf(db.angelica)).toEqual({
      steps: [],
      refusal: "No one can approve this change: the HR department has no head.",
    });
    const res = await send(db.angelica, EXAMPLE_A);
    expect([res.status, res.body.message]).toEqual([409, MESSAGES.noHrHead]);
  });

  it("N4: for the Admin linked to the HR head, the send route's refusal; the Vice President's own still has its line", async () => {
    const linked = await msantosAdmin();
    expect(await sendCheckOf(db.angelica, linked)).toEqual({
      steps: [],
      refusal:
        "Your linked employee approves this change. Another Admin or the main account must send it.",
    });
    const res = await send(db.angelica, EXAMPLE_A, linked);
    expect([res.status, res.body.message]).toEqual([403, MESSAGES.senderApproves]);
    // Maricel holds no step of Celia's change
    expect(await sendCheckOf(db.celia, linked)).toEqual({
      steps: [step("President", "President", db.gregorio)],
      refusal: null,
    });
  });

  it("is left out while a request is open (returned included), and back once it is cancelled", async () => {
    const view = await sent(db.angelica);
    let res = await card(db.angelica);
    expect(res.body.open).toMatchObject({ _id: view._id });
    expect(res.body).not.toHaveProperty("sendCheck");

    await act(db.maricel, "return", view, { amount: 23500, note: "Lower" });
    res = await card(db.angelica);
    expect(res.body.open).toMatchObject({ _id: view._id, status: "Returned" });
    expect(res.body).not.toHaveProperty("sendCheck");

    await answer("cancel", view);
    res = await card(db.angelica);
    expect(res.body.open).toBeNull();
    expect(res.body.sendCheck.steps).toHaveLength(3);
  });

  it("saves nothing, and a caller without the person on its pay list gets no line (403)", async () => {
    await sendCheckOf(db.angelica);
    expect(await PayChangeRequest.countDocuments()).toBe(0);
    const res = await card(db.maricel, rhea);
    expect([res.status, res.body]).toEqual([
      403,
      {
        message: "This employee's pay is not shared with you.",
        code: "PAY_NOT_SHARED",
      },
    ]);
  });
});

// C5 B2 (choice l): `jobDescription.openPayChange` on the Employees list and the profile,
// only where the pay is shown, and left out when nothing is open
describe("C5 B2: openPayChange on the Employees list and profile", () => {
  const listRow = async (who, by = boss) => {
    const res = await call("get", "/api/employee/employees", by);
    expect(res.status).toBe(200);
    return res.body.find((row) => String(row._id) === who.id);
  };
  const profileJob = async (who, by = boss) => {
    const res = await call("get", `/api/employee/employees/${who.id}`, by);
    expect(res.status).toBe(200);
    return res.body.jobDescription;
  };

  it("the open request's kind, Change or First, on the list row and the profile", async () => {
    await sent(db.angelica);
    const pia = await newHire();
    await sent(pia, FIRST_PAY);

    expect((await listRow(db.angelica)).jobDescription.openPayChange).toBe("Change");
    expect((await profileJob(db.angelica)).openPayChange).toBe("Change");
    expect((await listRow(pia)).jobDescription.openPayChange).toBe("First");
    expect((await profileJob(pia)).openPayChange).toBe("First");
  });

  it("is left out when nothing is open, and again once the request is cancelled", async () => {
    expect((await listRow(db.angelica)).jobDescription).not.toHaveProperty("openPayChange");
    expect(await profileJob(db.angelica)).not.toHaveProperty("openPayChange");

    const view = await sent(db.angelica);
    // Someone else's open request adds nothing to Carlo's row
    expect((await listRow(db.carlo)).jobDescription).not.toHaveProperty("openPayChange");
    await answer("cancel", view);
    expect((await listRow(db.angelica)).jobDescription).not.toHaveProperty("openPayChange");
    expect(await profileJob(db.angelica)).not.toHaveProperty("openPayChange");
  });

  it("N7: left out of a row redacted for an Admin without the person on its pay list; there for one with it", async () => {
    await sent(db.angelica);
    const other = await account({
      username: "ops.admin",
      role: "Admin",
      pageAccess: ["employees"],
      payAccess: [db.carlo.id],
    });
    const row = await listRow(db.angelica, other);
    expect(row.jobDescription).toMatchObject({ basicPay: null, payHidden: true });
    expect(row.jobDescription).not.toHaveProperty("openPayChange");
    const job = await profileJob(db.angelica, other);
    expect(job).toMatchObject({ basicPay: null, payHidden: true });
    expect(job).not.toHaveProperty("openPayChange");

    // Rhea has Angelica on its pay list: the list shows it (the list needs no tick)
    expect((await listRow(db.angelica, rhea)).jobDescription.openPayChange).toBe("Change");
  });
});

describe("the approvers' list (N6, decision 8)", () => {
  it("waiting on the caller now, then decided by them; with the 13th month effect and no requester's name", async () => {
    const view = await sent(db.angelica, EXAMPLE_A, rhea);
    let res = await call("get", "/api/pay-changes/approvals", db.maricel);
    expect(res.status).toBe(200);
    const [row] = res.body.requests;
    expect(row).toMatchObject({
      _id: view._id,
      canDecide: true,
      amount: 24000,
      currentPay: 22000,
      thirteenthMonth: { year: 2026, before: 22000, after: 22446.97 },
    });
    expect(row).not.toHaveProperty("requestedByName");
    expect(JSON.stringify(row)).not.toContain("Rhea");
    expect(row.rounds[0]).not.toHaveProperty("startedByName");

    await approved(db.maricel, view);
    expect((await call("get", "/api/pay-changes/approvals", db.maricel)).body.requests).toEqual([]);
    res = await call("get", "/api/pay-changes/approvals?view=decided", db.maricel);
    expect(res.body.requests.map((one) => one._id)).toEqual([view._id]);
    expect(res.body.requests[0].canDecide).toBe(false);
    expect((await call("get", "/api/pay-changes/approvals?view=later", db.maricel)).status).toBe(400);
  });
});

describe("decision 14 and RA6: nobody acts in an approver's place on pay", () => {
  const onLeave = (who, relieverId) =>
    LeaveApplication.create({
      userId: who.id,
      leaveType: "Leave Without Pay (LWOP)",
      leaveDetails: "Away",
      startDate: day(addMonthsKey(manilaToday(), -1)),
      endDate: day(addMonthsKey(manilaToday(), 1)),
      status: "Approved",
      ...(relieverId ? { relieverId } : {}),
    });

  it("the President doesn't decide the Vice President's pay step while she is on leave (pay keeps C1's routing)", async () => {
    const atVp = await approved(db.maricel, await sent(db.angelica));
    await onLeave(db.celia);
    expect((await act(db.gregorio, "approve", atVp)).status).toBe(404);
    expect((await call("get", "/api/pay-changes/approvals", db.gregorio)).body.requests).toEqual([]);
    // It waits for her (she still holds the step)
    expect((await act(db.celia, "approve", atVp)).status).toBe(200);
  });

  it("the reliever on the HR head's leave takes no pay step", async () => {
    const view = await sent(db.angelica);
    await onLeave(db.maricel, db.paolo.id);
    expect((await act(db.paolo, "approve", view)).status).toBe(404);
    expect((await call("get", "/api/pay-changes/approvals", db.paolo)).body.requests).toEqual([]);
  });
});

describe("the badges in the sign-in and /me replies (decided o)", () => {
  it("counts the steps the caller may decide and the returned requests the requester may answer", async () => {
    expect(await me(db.maricel)).toEqual([0, 0]);
    const view = await sent(db.angelica);
    await sent(db.carlo, { amount: 25000, effectiveFrom: "2026-11-02", reason: "Review" });
    await sent(db.liza, { amount: 19000, effectiveFrom: "2026-10-01", reason: "Fix" });
    expect(await me(db.maricel)).toEqual([3, 0]);
    expect(await me(db.celia)).toEqual([0, 0]);

    await act(db.maricel, "return", view, { amount: 23500, note: "Lower" });
    expect(await me(db.maricel)).toEqual([2, 0]);
    expect(await me(boss)).toEqual([0, 1]);
    expect(await me(rhea)).toEqual([0, 1]);

    // The sign-in reply carries the same counts
    await User.updateOne(
      { _id: db.maricel.id },
      { $set: { password: bcrypt.hashSync("Maricel-2026", 4) } },
    );
    const login = await request(app)
      .post("/api/auth/login")
      .send({ username: "msantos", password: "Maricel-2026" });
    expect(login.status).toBe(200);
    expect(login.body.user).toMatchObject({ pendingPayApprovals: 2, returnedPayChanges: 0 });
  });

  it("an Admin without the tick, or with the person off its list, counts none", async () => {
    const view = await sent(db.liza, { amount: 19000, effectiveFrom: "2026-10-01", reason: "Fix" });
    await act(db.maricel, "return", view, { amount: 18500, note: "Lower" });
    expect(await me(rhea)).toEqual([0, 0]);
    await User.updateOne({ _id: rhea.id }, { $set: { payAccess: [db.liza.id], pageAccess: [] } });
    expect(await me(rhea)).toEqual([0, 0]);
  });
});

describe("decidesPay in the sign-in and /me replies (C4 decision 1(b), choice q)", () => {
  it("is true for the HR head, the Vice President and the President, with no pay change request at all", async () => {
    expect(await PayChangeRequest.countDocuments()).toBe(0);
    for (const who of HR()) {
      expect(await decidesPay(who)).toEqual([who.user.username, true, true]);
    }
  });

  it("stays true with a Pending request, and the badge counts are unchanged", async () => {
    await sent(db.angelica);
    expect(await me(db.maricel)).toEqual([1, 0]);
    expect(await me(db.celia)).toEqual([0, 0]);
    for (const who of HR()) {
      expect(await decidesPay(who)).toEqual([who.user.username, true, true]);
    }
  });

  it("is false for a department head, a plain employee, an Admin account and the main account", async () => {
    for (const who of [db.arnel, db.angelica, rhea, boss]) {
      expect(await decidesPay(who)).toEqual([who.user.username, false, false]);
    }
    // Also with requests waiting: the main account's step and a returned one to answer
    await sent(db.gregorio, { amount: 90000, effectiveFrom: "2026-11-02", reason: "Review" });
    const view = await sent(db.angelica);
    await act(db.maricel, "return", view, { amount: 23500, note: "Lower" });
    expect(await me(boss)).toEqual([1, 1]);
    expect(await me(rhea)).toEqual([0, 1]);
    for (const who of [db.arnel, db.angelica, rhea, boss]) {
      expect((await meUser(who)).decidesPay).toBe(false);
    }
  });

  it("is false for the reliever acting for the HR head on her Approved leave covering today (RA6); she keeps it", async () => {
    await LeaveApplication.create({
      userId: db.maricel.id,
      leaveType: "Leave Without Pay (LWOP)",
      leaveDetails: "Away",
      startDate: day(addMonthsKey(manilaToday(), -1)),
      endDate: day(addMonthsKey(manilaToday(), 1)),
      status: "Approved",
      relieverId: db.paolo.id,
    });
    // Paolo acts for her on filings, so the Approvals page shows for him
    expect((await meUser(db.paolo)).approves).toBe(true);
    expect(await decidesPay(db.paolo)).toEqual(["pgarcia", false, false]);
    expect(await decidesPay(db.maricel)).toEqual(["msantos", true, true]);
  });

  it("moves with a change of HR head or title at the next /me", async () => {
    expect((await meUser(db.maricel)).decidesPay).toBe(true);
    expect((await meUser(db.angelica)).decidesPay).toBe(false);

    await Dropdown.updateOne({}, { $set: { "departmentHeads.HR": db.angelica.id } });
    expect((await meUser(db.maricel)).decidesPay).toBe(false);
    expect((await meUser(db.angelica)).decidesPay).toBe(true);

    await setJob(db.celia, { position: "Board Member" });
    expect((await meUser(db.celia)).decidesPay).toBe(false);
    expect((await meUser(db.gregorio)).decidesPay).toBe(true);
  });
});

describe("the activity log (decision 9, N8, decided m)", () => {
  it("logs the requester's actions with the kind and the date, never an amount; approvers' decisions are not logged", async () => {
    const view = await sent(db.angelica, EXAMPLE_A, rhea);
    await approved(db.maricel, view);
    await act(db.celia, "return", { ...view, step: 2 }, { amount: 23500, note: "Lower" });
    await answer("resend", view, { amount: 23800, effectiveFrom: "2026-10-11" }, rhea);
    const again = (await call("get", `/api/pay-changes/${view._id}`, boss)).body.request;
    await act(db.maricel, "return", again, { amount: 23700, note: "Lower" });
    await answer("accept-changes", view, {}, boss);
    const third = (await call("get", `/api/pay-changes/${view._id}`, boss)).body.request;
    await act(db.maricel, "return", third, { amount: 23600, note: "Lower" });
    await answer("decline-changes", view, {}, rhea);
    const other = await sent(db.carlo, { amount: 25000, effectiveFrom: "2026-11-02", reason: "Review" });
    await answer("cancel", other, {}, rhea);

    const entries = (await ActivityLog.find().sort({ at: 1, _id: 1 }).lean()).map(
      ({ action, group, note, actorName, targetId, targetName, changed }) => ({
        action,
        group,
        note,
        actorName,
        targetId: String(targetId),
        targetName,
        changed,
      }),
    );
    expect(entries.map((entry) => [entry.action, entry.group, entry.note])).toEqual([
      ["payChange.send", "payChanges", "Change, from 2026-10-11"],
      ["payChange.resend", "payChanges", "Change, from 2026-10-11"],
      ["payChange.accept", "payChanges", "Change, from 2026-10-11"],
      ["payChange.decline", "payChanges", "Change, from 2026-10-11"],
      ["payChange.send", "payChanges", "Change, from 2026-11-02"],
      ["payChange.cancel", "payChanges", "Change, from 2026-11-02"],
    ]);
    expect(entries[0]).toMatchObject({
      actorName: "Rhea Cruz",
      targetId: db.angelica.id,
      targetName: "Angelica Ramos (AC-004)",
      changed: [],
    });
    expect(entries[2].actorName).toBe("admin");
    const words = JSON.stringify(entries.map(({ targetId, ...rest }) => rest));
    for (const amount of ["24000", "23500", "23800", "23700", "23600", "25000", "22000"]) {
      expect(words).not.toContain(amount);
    }
    expect(words).not.toMatch(/\d{1,3},\d{3}/);
  });

  it("a refusal writes nothing", async () => {
    await send(db.angelica, { ...EXAMPLE_A, amount: 0 }, rhea);
    expect(await ActivityLog.countDocuments()).toBe(0);
  });
});

describe("seenRefusal (pure)", () => {
  const stored1 = { rounds: [{}], step: 1 };
  it("compares the round always and the step when it is required", () => {
    expect(seenRefusal(stored1, { step: 1 }, { round: 1, step: 1 })).toBeNull();
    expect(seenRefusal(stored1, { step: 1 }, { round: "1", step: "1" })).toBeNull();
    expect(seenRefusal(stored1, { step: 2 }, { round: 1, step: 1 })).toEqual({
      status: 409,
      error: MESSAGES.staleView,
    });
    expect(seenRefusal(stored1, null, { round: 1, step: 1 })).toBeNull();
    for (const seen of [{}, { round: 1 }, { round: 0, step: 1 }, { round: 1.5, step: 1 }, null]) {
      expect(seenRefusal(stored1, { step: 1 }, seen)).toEqual({ status: 400, error: MESSAGES.noView });
    }
    expect(seenRefusal(stored1, null, {}, { required: false })).toBeNull();
    expect(seenRefusal(stored1, null, { round: 2 }, { required: false }).status).toBe(409);
  });
});
