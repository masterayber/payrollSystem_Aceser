// Settings > Approvers and the Stand-ins list through the API (approvers and roles plan,
// PR R3; routes/approvers.js): AP1 to AP7 for GET and PUT /api/approvers, SI1 to SI5 for
// the stand-in routes (for the main account, an Admin with the tick, and a department
// head, with another department's head refused), the activity log entries, and the
// `chain` column changing at once when a head, a leave or a stand-in changes. AP8 and
// the pure rules are in approverLinks.test.js.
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
const LeaveApplication = require("../models/leaveApplication");
const { pagesForRole } = require("../config/pages");
const { manilaToday } = require("../utils/leaveCredits");

const ADMIN_PAGE_KEYS = pagesForRole("Admin").map((page) => page.key);
const DENIED = {
  message: "You do not have access to this page",
  code: "PAGE_ACCESS_DENIED",
};
const ADMIN_ONLY = { message: "Admin access required" };
const OWN_RECORD = {
  message: "You can't act on your own employee record.",
  code: "OWN_EMPLOYEE_RECORD",
};
const NOT_YOURS = { message: "You can't pick a stand-in for this employee." };
const NOT_FOUND = { message: "Employee not found." };
const BOARD = {
  message: "Board members' requests are decided by the President.",
};
const STAND_IN_DAYS = {
  message: "Enter the stand-in's first and last day, ending today or later.",
};

const URL = "/api/approvers";
const STAND_INS = `${URL}/stand-ins`;
const linksUrl = (who) => `${URL}/${who.id}`;
const standInUrl = (who) => `${URL}/${who.id}/stand-in`;

// Manila days around today: the stand-in rules read today
const TODAY = manilaToday();
const shift = (days) => {
  const date = new Date(`${TODAY}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

let mongo;
let boss;
let rhea;
let noTick;
const db = {};

const tokenFor = (user) =>
  jwt.sign(
    { userId: String(user._id), role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "1h" },
  );

// insertMany skips the password hashing: nobody signs in with this password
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
const employee = async (username, fullName, department, position, status) => {
  const [firstName, lastName] = fullName.split(" ");
  lastNumber += 1;
  const employeeId = `AC-${String(lastNumber).padStart(3, "0")}`;
  const who = await account({
    username,
    role: "Employee",
    status: status ?? "Active",
  });
  await Employee.create({
    userId: who.id,
    firstName,
    lastName,
    employeeId,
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
        employmentType: "Probationary",
        startDate: new Date("2026-01-05T00:00:00Z"),
        basicPay: 43210,
      },
    },
  });
  return {
    ...who,
    name: fullName,
    employeeId,
    record: `${fullName} (${employeeId})`,
  };
};

const admin = (username, pageAccess, extra = {}) =>
  account({
    username,
    role: "Admin",
    firstName: "Rhea",
    lastName: "Cruz",
    pageAccess,
    ...extra,
  });

const call = (method, url, who, body) => {
  const req = request(app)
    [method](url)
    .set({ Authorization: `Bearer ${who.token}` });
  return body === undefined ? req : req.send(body);
};

// The stored job description
const jobOf = async (who) =>
  (await Settings.findOne({ userId: who.id }).lean()).general.jobDescription;
const storedLinks = async (who) => {
  const job = await jobOf(who);
  return {
    approverId: job.approverId ? String(job.approverId) : null,
    relieverId: job.relieverId ? String(job.relieverId) : null,
    standIn: job.standIn
      ? {
          userId: String(job.standIn.userId),
          from: job.standIn.from.toISOString().slice(0, 10),
          to: job.standIn.to.toISOString().slice(0, 10),
          setBy: job.standIn.setBy ? String(job.standIn.setBy) : null,
        }
      : null,
  };
};
const NO_LINKS = { approverId: null, relieverId: null, standIn: null };

const logEntries = async () =>
  (await ActivityLog.find({}).sort({ at: 1 }).lean()).map((entry) => ({
    action: entry.action,
    actorId: String(entry.actorId),
    targetName: entry.targetName,
    changed: entry.changed,
    note: entry.note,
  }));

const rowOf = (body, who) => body.rows.find((row) => row.userId === who.id);
const chainOf = (row) =>
  row.chain.map((step) => [
    step.stage,
    step.holder?.name ?? null,
    step.actor?.name ?? null,
    step.standingIn,
  ]);

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});

beforeEach(async () => {
  lastNumber = 0;
  boss = await account({ username: "admin", role: "Super Admin" });
  rhea = await admin("hr.rhea", ["approvers"]);
  noTick = await admin(
    "hr.notick",
    ADMIN_PAGE_KEYS.filter((key) => key !== "approvers"),
  );
  db.gregorio = await employee("gesguerra", "Gregorio Esguerra", "Board", "President");
  db.celia = await employee("cnavarro", "Celia Navarro", "Board", "Vice President");
  db.clara = await employee("cboard", "Clara Board", "Board", "Clerk");
  db.maricel = await employee("msantos", "Maricel Santos", "HR", "HR Head");
  db.angelica = await employee("aramos", "Angelica Ramos", "HR", "HR Staff");
  db.paolo = await employee("pgarcia", "Paolo Garcia", "HR", "HR Staff");
  db.ramon = await employee("rdomingo", "Ramon Domingo", "Operations", "Project In-Charge");
  db.rowena = await employee("raquino", "Rowena Aquino", "Operations", "Foreman");
  db.oscar = await employee("olim", "Oscar Lim", "Operations", "Foreman");
  db.arnel = await employee("areyes", "Arnel Reyes", "Procurement", "Procurement Head");
  db.carlo = await employee("cmercado", "Carlo Mercado", "Procurement", "Procurement Staff");
  db.liza = await employee("lfernandez", "Liza Fernandez", "HR", "HR Staff", "Resigned");
  await Dropdown.create({
    designations: ["Head Office"],
    departments: ["HR", "Operations", "Procurement", "Board"],
    employmentTypes: ["Probationary"],
    departmentHeads: {
      HR: db.maricel.id,
      Operations: db.ramon.id,
      Procurement: db.arnel.id,
    },
  });
});

afterEach(async () => {
  await Promise.all(
    [User, Employee, Settings, Dropdown, ActivityLog, LeaveApplication].map(
      (Model) => Model.deleteMany({}),
    ),
  );
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

describe("AP1: who reads and sets approvers", () => {
  it("the main account and an Admin with the Approvers tick read the list", async () => {
    for (const who of [boss, rhea]) {
      const res = await call("get", URL, who);
      expect(res.status).toBe(200);
      expect(res.body.rows.map((row) => row.name)).toEqual([
        "Angelica Ramos",
        "Arnel Reyes",
        "Carlo Mercado",
        "Celia Navarro",
        "Clara Board",
        "Gregorio Esguerra",
        "Maricel Santos",
        "Oscar Lim",
        "Paolo Garcia",
        "Ramon Domingo",
        "Rowena Aquino",
      ]);
      expect(res.body.candidates).toHaveLength(11);
    }
  });

  it("an Admin without the tick: 403 'You do not have access to this page'", async () => {
    expect((await call("get", URL, noTick)).body).toEqual(DENIED);
    const res = await call("put", linksUrl(db.rowena), noTick, {
      approverId: db.oscar.id,
    });
    expect([res.status, res.body]).toEqual([403, DENIED]);
    expect(await storedLinks(db.rowena)).toEqual(NO_LINKS);
  });

  it("an Employee, a department head included: 403", async () => {
    for (const who of [db.rowena, db.ramon, db.maricel, db.celia]) {
      const read = await call("get", URL, who);
      expect([read.status, read.body]).toEqual([403, ADMIN_ONLY]);
      const save = await call("put", linksUrl(db.oscar), who, {
        relieverId: db.rowena.id,
      });
      expect([save.status, save.body]).toEqual([403, ADMIN_ONLY]);
    }
    expect(await storedLinks(db.oscar)).toEqual(NO_LINKS);
  });

  it("no basic pay, password or Admin account in the reply", async () => {
    const res = await call("get", URL, boss);
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/43210|43,210|basicPay|password/);
    expect(text).not.toContain(rhea.id);
    expect(text).not.toContain(boss.id);
    expect(text).not.toContain(db.liza.id);
  });

  it("each row: links, stand-in, fixed and the filing chain today", async () => {
    const { body } = await call("get", URL, rhea);
    expect(rowOf(body, db.rowena)).toEqual({
      userId: db.rowena.id,
      name: "Rowena Aquino",
      employeeId: db.rowena.employeeId,
      department: "Operations",
      position: "Foreman",
      approver: null,
      reliever: null,
      standIn: null,
      fixed: null,
      ownRecord: false,
      chain: [
        {
          stage: "Head",
          label: "Department head",
          holder: {
            userId: db.ramon.id,
            name: "Ramon Domingo",
            employeeId: db.ramon.employeeId,
            active: true,
          },
          actor: {
            userId: db.ramon.id,
            name: "Ramon Domingo",
            employeeId: db.ramon.employeeId,
            active: true,
          },
          standingIn: false,
          samePerson: false,
        },
        expect.objectContaining({ stage: "HrHead", label: "HR head" }),
        expect.objectContaining({
          stage: "VicePresident",
          label: "Vice President",
        }),
      ],
    });
    expect(
      [db.gregorio, db.celia, db.clara, db.ramon, db.maricel, db.angelica].map(
        (who) => rowOf(body, who).fixed,
      ),
    ).toEqual(["president", "vice-president", "board", "head", "head", null]);
    expect(chainOf(rowOf(body, db.angelica))).toEqual([
      ["HrHead", "Maricel Santos", "Maricel Santos", false],
      ["VicePresident", "Celia Navarro", "Celia Navarro", false],
    ]);
    expect(rowOf(body, db.celia).chain).toEqual([]);
  });
});

describe("PUT /api/approvers/:userId (AP2 to AP7)", () => {
  const put = (who, body, caller = rhea) => call("put", linksUrl(who), caller, body);

  it("saves an approver and a default reliever, answers the new row, and logs it", async () => {
    const res = await put(db.angelica, {
      approverId: db.paolo.id,
      relieverId: db.paolo.id,
    });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Approvers saved.");
    expect(res.body.row.approver).toMatchObject({
      userId: db.paolo.id,
      name: "Paolo Garcia",
    });
    expect(res.body.row.reliever).toMatchObject({ userId: db.paolo.id });
    // Example 4: Paolo > Maricel > Celia, at once
    expect(chainOf(res.body.row)).toEqual([
      ["Approver", "Paolo Garcia", "Paolo Garcia", false],
      ["HrHead", "Maricel Santos", "Maricel Santos", false],
      ["VicePresident", "Celia Navarro", "Celia Navarro", false],
    ]);
    expect(await storedLinks(db.angelica)).toEqual({
      approverId: db.paolo.id,
      relieverId: db.paolo.id,
      standIn: null,
    });
    expect(await logEntries()).toEqual([
      {
        action: "approvers.set",
        actorId: rhea.id,
        targetName: db.angelica.record,
        changed: ["approver", "default reliever"],
        note: "Approver: Paolo Garcia; default reliever: Paolo Garcia",
      },
    ]);
  });

  it("AP2: an employee who is not Active, an Admin account, or no one: 404", async () => {
    for (const target of [
      db.liza,
      rhea,
      boss,
      { id: String(new mongoose.Types.ObjectId()) },
      { id: "not-an-id" },
    ]) {
      const res = await put(target, { approverId: null });
      expect([res.status, res.body]).toEqual([404, NOT_FOUND]);
    }
    expect(await logEntries()).toEqual([]);
  });

  it("AP3: the approver must be an Active colleague of the same department, not the person", async () => {
    const pick = {
      message: "Pick an active employee of the HR department as the approver.",
    };
    for (const approverId of [
      db.rowena.id,
      db.liza.id,
      rhea.id,
      "nope",
      123,
    ]) {
      const res = await put(db.angelica, { approverId });
      expect([approverId, res.status, res.body]).toEqual([approverId, 400, pick]);
    }
    const own = await put(db.angelica, { approverId: db.angelica.id });
    expect([own.status, own.body]).toEqual([
      400,
      { message: "An employee can't be their own approver." },
    ]);
    expect(await storedLinks(db.angelica)).toEqual(NO_LINKS);
    expect(await logEntries()).toEqual([]);
  });

  it("AP4: the default reliever, the same checks", async () => {
    const wrong = await put(db.rowena, { relieverId: db.paolo.id });
    expect([wrong.status, wrong.body]).toEqual([
      400,
      {
        message:
          "Pick an active employee of the Operations department as the reliever.",
      },
    ]);
    const own = await put(db.rowena, { relieverId: db.rowena.id });
    expect(own.body).toEqual({
      message: "An employee can't be their own reliever.",
    });
    // Refused as a whole: a good approver with a bad reliever saves neither
    const mixed = await put(db.rowena, {
      approverId: db.oscar.id,
      relieverId: db.paolo.id,
    });
    expect(mixed.status).toBe(400);
    expect(await storedLinks(db.rowena)).toEqual(NO_LINKS);
  });

  it("AP5: no approver for a Board member or a department head; a reliever is fine", async () => {
    for (const [who, approver] of [
      [db.clara, db.celia],
      [db.celia, db.clara],
      [db.gregorio, db.clara],
    ]) {
      const res = await put(who, { approverId: approver.id });
      expect([res.status, res.body]).toEqual([400, BOARD]);
    }
    for (const [who, approver] of [
      [db.ramon, db.rowena],
      [db.maricel, db.paolo],
    ]) {
      const res = await put(who, { approverId: approver.id });
      expect([res.status, res.body]).toEqual([
        400,
        { message: "A department head's filings go to the Vice President." },
      ]);
    }
    const reliever = await put(db.ramon, { relieverId: db.rowena.id });
    expect(reliever.status).toBe(200);
    expect(await storedLinks(db.ramon)).toEqual({
      ...NO_LINKS,
      relieverId: db.rowena.id,
    });
  });

  it("AP6: a field left out stays as it is; null clears it; nothing sent is refused", async () => {
    await put(db.rowena, { approverId: db.oscar.id, relieverId: db.oscar.id });
    const relieverOnly = await put(db.rowena, { relieverId: null });
    expect(relieverOnly.status).toBe(200);
    expect(await storedLinks(db.rowena)).toEqual({
      ...NO_LINKS,
      approverId: db.oscar.id,
    });
    const cleared = await put(db.rowena, { approverId: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.row.approver).toBeNull();
    // A cleared link is not stored at all
    const job = await jobOf(db.rowena);
    expect(job).not.toHaveProperty("approverId");
    expect(job).not.toHaveProperty("relieverId");

    const nothing = await put(db.rowena, {});
    expect([nothing.status, nothing.body]).toEqual([
      400,
      { message: "Pick an approver or a default reliever to save." },
    ]);
    expect((await logEntries()).map((entry) => [entry.changed, entry.note])).toEqual([
      [["approver", "default reliever"], "Approver: Oscar Lim; default reliever: Oscar Lim"],
      [["default reliever"], "default reliever: none"],
      [["approver"], "Approver: none"],
    ]);
  });

  it("AP7: an Admin can't set its own linked employee's; another employee is fine", async () => {
    const linked = await admin("hr.linked", ["approvers"], {
      linkedEmployeeId: db.angelica.id,
    });
    const res = await put(db.angelica, { approverId: db.paolo.id }, linked);
    expect([res.status, res.body]).toEqual([403, OWN_RECORD]);
    expect(await storedLinks(db.angelica)).toEqual(NO_LINKS);
    expect((await put(db.rowena, { approverId: db.oscar.id }, linked)).status).toBe(
      200,
    );
    // The list marks the row, so the screen can lock it
    const { body } = await call("get", URL, linked);
    expect(rowOf(body, db.angelica).ownRecord).toBe(true);
    expect(rowOf(body, db.rowena).ownRecord).toBe(false);
  });

  it("a stored approver who resigned shows as not active, and the head takes step 1", async () => {
    await put(db.angelica, { approverId: db.paolo.id });
    await User.updateOne({ _id: db.paolo.id }, { $set: { status: "Resigned" } });
    const { body } = await call("get", URL, rhea);
    const row = rowOf(body, db.angelica);
    expect(row.approver).toEqual({
      userId: db.paolo.id,
      name: "Paolo Garcia",
      employeeId: db.paolo.employeeId,
      active: false,
    });
    expect(chainOf(row)).toEqual([
      ["HrHead", "Maricel Santos", "Maricel Santos", false],
      ["VicePresident", "Celia Navarro", "Celia Navarro", false],
    ]);
  });
});

describe("the stand-in routes (SI1 to SI5)", () => {
  const range = (from = TODAY, to = shift(2)) => ({ from, to });
  const pick = (who, standIn, caller, days = range()) =>
    call("put", standInUrl(who), caller, { userId: standIn.id, ...days });
  const clear = (who, caller) =>
    call("put", standInUrl(who), caller, { userId: null });

  it("SI1: the main account and an Admin with the tick set one, logged", async () => {
    const res = await pick(db.maricel, db.paolo, rhea);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      message: "Stand-in saved.",
      standIn: {
        userId: db.paolo.id,
        name: "Paolo Garcia",
        employeeId: db.paolo.employeeId,
        active: true,
        from: TODAY,
        to: shift(2),
        current: true,
        ended: false,
      },
    });
    expect(await storedLinks(db.maricel)).toEqual({
      ...NO_LINKS,
      standIn: { userId: db.paolo.id, from: TODAY, to: shift(2), setBy: rhea.id },
    });
    expect((await pick(db.rowena, db.oscar, boss)).status).toBe(200);
    expect(await logEntries()).toEqual([
      {
        action: "standIn.set",
        actorId: rhea.id,
        targetName: db.maricel.record,
        changed: [],
        note: `Paolo Garcia, ${TODAY} to ${shift(2)}`,
      },
      {
        action: "standIn.set",
        actorId: boss.id,
        targetName: db.rowena.record,
        changed: [],
        note: `Oscar Lim, ${TODAY} to ${shift(2)}`,
      },
    ]);
  });

  it("SI1: the head of the person's department, for anyone in it, themselves included", async () => {
    expect((await pick(db.rowena, db.oscar, db.ramon)).status).toBe(200);
    expect((await pick(db.ramon, db.rowena, db.ramon)).status).toBe(200);
    expect((await pick(db.angelica, db.paolo, db.maricel)).status).toBe(200);
    expect(await storedLinks(db.ramon)).toEqual({
      ...NO_LINKS,
      standIn: {
        userId: db.rowena.id,
        from: TODAY,
        to: shift(2),
        setBy: db.ramon.id,
      },
    });
    // An Employee's write has no activity log entry; the stand-in keeps who set it
    expect(await logEntries()).toEqual([]);
  });

  it("SI1: anyone else is refused, and nothing is saved", async () => {
    for (const [caller, who, standIn] of [
      [db.arnel, db.rowena, db.oscar],
      [db.maricel, db.rowena, db.oscar],
      [db.rowena, db.oscar, db.rowena],
      [db.rowena, db.rowena, db.oscar],
      [db.celia, db.angelica, db.paolo],
      [noTick, db.rowena, db.oscar],
    ]) {
      const res = await pick(who, standIn, caller);
      expect([caller.id, res.status, res.body]).toEqual([caller.id, 403, NOT_YOURS]);
    }
    const clearing = await clear(db.maricel, db.ramon);
    expect([clearing.status, clearing.body]).toEqual([403, NOT_YOURS]);
    for (const who of [db.rowena, db.oscar, db.angelica, db.maricel]) {
      expect(await storedLinks(who)).toEqual(NO_LINKS);
    }
    expect(await logEntries()).toEqual([]);
  });

  it("SI1: a head moved out of the department, or removed as head, no longer picks", async () => {
    await Dropdown.updateOne({}, { $set: { "departmentHeads.Operations": db.oscar.id } });
    expect((await pick(db.rowena, db.oscar, db.ramon)).body).toEqual(NOT_YOURS);
    expect((await pick(db.rowena, db.ramon, db.oscar)).status).toBe(200);
  });

  it("AP2: the person must be an Active employee", async () => {
    for (const target of [
      db.liza,
      rhea,
      { id: String(new mongoose.Types.ObjectId()) },
      { id: "nope" },
    ]) {
      const res = await pick(target, db.paolo, boss);
      expect([res.status, res.body]).toEqual([404, NOT_FOUND]);
    }
  });

  it("SI2: an Active colleague of the same department, not the person", async () => {
    const wrong = {
      message: "Pick an active employee of the Operations department as the stand-in.",
    };
    for (const standIn of [db.paolo, db.liza, rhea, { id: "nope" }]) {
      const res = await pick(db.rowena, standIn, db.ramon);
      expect([res.status, res.body]).toEqual([400, wrong]);
    }
    const own = await pick(db.rowena, db.rowena, db.ramon);
    expect([own.status, own.body]).toEqual([
      400,
      { message: "An employee can't be their own stand-in." },
    ]);
    expect(await storedLinks(db.rowena)).toEqual(NO_LINKS);
  });

  it("SI3: real days, the first on or before the last, ending today or later", async () => {
    for (const days of [
      {},
      { from: TODAY },
      { from: "2026-02-30", to: "2026-03-02" },
      { from: "12/07/2026", to: shift(3) },
      { from: shift(3), to: shift(1) },
      { from: shift(-5), to: shift(-1) },
      { from: 20261207, to: shift(1) },
    ]) {
      const res = await call("put", standInUrl(db.rowena), db.ramon, {
        userId: db.oscar.id,
        ...days,
      });
      expect([days, res.status, res.body]).toEqual([days, 400, STAND_IN_DAYS]);
    }
    expect(await storedLinks(db.rowena)).toEqual(NO_LINKS);
    // Ending today, or started in the past and still running, is fine
    expect((await pick(db.rowena, db.oscar, db.ramon, range(TODAY, TODAY))).status).toBe(
      200,
    );
    expect(
      (await pick(db.rowena, db.oscar, db.ramon, range(shift(-3), shift(1)))).status,
    ).toBe(200);
  });

  it("SI4: none in the Board, not even cleared", async () => {
    for (const [who, standIn] of [
      [db.celia, db.clara],
      [db.clara, db.celia],
      [db.gregorio, db.clara],
    ]) {
      const res = await pick(who, standIn, boss);
      expect([res.status, res.body]).toEqual([400, BOARD]);
    }
    expect((await clear(db.celia, boss)).body).toEqual(BOARD);
  });

  it("SI5: one per person: saving replaces it, null clears it", async () => {
    await pick(db.maricel, db.paolo, db.maricel);
    await pick(db.maricel, db.angelica, db.maricel, range(shift(3), shift(5)));
    expect(await storedLinks(db.maricel)).toEqual({
      ...NO_LINKS,
      standIn: {
        userId: db.angelica.id,
        from: shift(3),
        to: shift(5),
        setBy: db.maricel.id,
      },
    });
    const res = await clear(db.maricel, rhea);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: "Stand-in cleared.", standIn: null });
    expect(await jobOf(db.maricel)).not.toHaveProperty("standIn");
    expect((await logEntries()).map((entry) => [entry.action, entry.note])).toEqual([
      ["standIn.clear", ""],
    ]);
  });

  it("SI5 with AP7: an Admin can't set or clear its own linked employee's", async () => {
    const linked = await admin("hr.linked", ["approvers"], {
      linkedEmployeeId: db.maricel.id,
    });
    const set = await pick(db.maricel, db.paolo, linked);
    expect([set.status, set.body]).toEqual([403, OWN_RECORD]);
    expect((await clear(db.maricel, linked)).body).toEqual(OWN_RECORD);
    expect(await storedLinks(db.maricel)).toEqual(NO_LINKS);
    // The main account has no linked employee
    expect((await pick(db.maricel, db.paolo, boss)).status).toBe(200);
  });
});

describe("GET /api/approvers/stand-ins", () => {
  const names = (res) => res.body.rows.map((row) => row.name);

  it("a head: their department's people, with the colleagues who may be picked", async () => {
    await call("put", standInUrl(db.rowena), db.ramon, {
      userId: db.oscar.id,
      from: TODAY,
      to: shift(1),
    });
    const res = await call("get", STAND_INS, db.ramon);
    expect(res.status).toBe(200);
    expect(names(res)).toEqual(["Oscar Lim", "Ramon Domingo", "Rowena Aquino"]);
    expect(res.body.rows.find((row) => row.userId === db.rowena.id).standIn).toMatchObject({
      userId: db.oscar.id,
      from: TODAY,
      to: shift(1),
      current: true,
    });
    expect(res.body.candidates.map((row) => row.name)).toEqual([
      "Oscar Lim",
      "Ramon Domingo",
      "Rowena Aquino",
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(/43210|basicPay/);
  });

  it("the main account and an Admin with the tick: everyone but the Board", async () => {
    const everyone = [
      "Angelica Ramos",
      "Arnel Reyes",
      "Carlo Mercado",
      "Maricel Santos",
      "Oscar Lim",
      "Paolo Garcia",
      "Ramon Domingo",
      "Rowena Aquino",
    ];
    expect(names(await call("get", STAND_INS, boss))).toEqual(everyone);
    expect(names(await call("get", STAND_INS, rhea))).toEqual(everyone);
    const linked = await admin("hr.linked", ["approvers"], {
      linkedEmployeeId: db.oscar.id,
    });
    expect(names(await call("get", STAND_INS, linked))).not.toContain("Oscar Lim");
  });

  it("anyone who may set none: 403 'You do not have access to this page'", async () => {
    for (const who of [db.rowena, db.celia, db.gregorio, noTick]) {
      const res = await call("get", STAND_INS, who);
      expect([res.status, res.body]).toEqual([403, DENIED]);
    }
  });
});

describe("the chain column changes at once", () => {
  const rowenaChain = async () =>
    chainOf(rowOf((await call("get", URL, rhea)).body, db.rowena));

  it("a new head, the HR head away, then her stand-in", async () => {
    expect(await rowenaChain()).toEqual([
      ["Head", "Ramon Domingo", "Ramon Domingo", false],
      ["HrHead", "Maricel Santos", "Maricel Santos", false],
      ["VicePresident", "Celia Navarro", "Celia Navarro", false],
    ]);

    // A new Operations head, through Settings > Manage
    const head = await call(
      "put",
      "/api/dropdownOption/department-heads/Operations",
      boss,
      { userId: db.oscar.id },
    );
    expect(head.status).toBe(200);
    expect((await rowenaChain())[0]).toEqual([
      "Head",
      "Oscar Lim",
      "Oscar Lim",
      false,
    ]);

    // Maricel on an Approved leave today: nobody can act on step 2 (example 7)
    await LeaveApplication.create({
      userId: db.maricel.id,
      leaveType: "Vacation Leave",
      leaveDetails: "Away",
      startDate: new Date(`${shift(-1)}T00:00:00Z`),
      endDate: new Date(`${shift(1)}T00:00:00Z`),
      status: "Approved",
    });
    expect((await rowenaChain())[1]).toEqual([
      "HrHead",
      "Maricel Santos",
      null,
      false,
    ]);

    // Her stand-in Paolo, picked by the Admin: he acts for her (example 6)
    await call("put", standInUrl(db.maricel), rhea, {
      userId: db.paolo.id,
      from: TODAY,
      to: shift(1),
    });
    const chain = await rowenaChain();
    expect(chain[1]).toEqual(["HrHead", "Maricel Santos", "Paolo Garcia", true]);
    const { body } = await call("get", URL, rhea);
    expect(rowOf(body, db.maricel).standIn).toMatchObject({
      name: "Paolo Garcia",
      current: true,
    });
  });
});
