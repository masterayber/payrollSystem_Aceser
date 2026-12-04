// Filings on their approval chain through the API (approvers and roles plan, PR F1;
// routes/filing.js, utils/filingApproval.js): the chain saved at send (FC3), the decide
// routes walking it (FC5 to FC11), the Filing page safety net (FC8), old filings (FC12),
// the switch off (as today), and GET /api/filing/approvals. The worked examples (plan
// 2.7) run on real records, with a real Approved leave of Maricel's naming a reliever.
// Who holds and who acts for a step as pure data: approvers.test.js, filingChain.test.js.
// The reliever picker (RL1 to RL3) and `approves`: relieverApi.test.js.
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
const { setChainOn } = require("../utils/filingApproval");
const { manilaToday } = require("../utils/leaveCredits");

const LWOP = "Leave Without Pay (LWOP)";
// Mon to Wed, far enough ahead that nobody is on leave then
const DAYS = { startDate: "2027-03-01", endDate: "2027-03-03" };

let mongo;
let boss;
let rhea;
const db = {};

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
const employee = async (
  username,
  fullName,
  department,
  position,
  extra = {},
) => {
  const [firstName, lastName] = fullName.split(" ");
  lastNumber += 1;
  const who = await account({
    username,
    role: "Employee",
    status: extra.status ?? "Active",
  });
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
        startDate: new Date("2026-01-05T00:00:00Z"),
        basicPay: 43210,
        ...(extra.job || {}),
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

const fileLeave = async (who, body = {}) => {
  const res = await call("post", "/api/filing/apply-leave", who, {
    leaveType: LWOP,
    leaveDetails: "Personal",
    ...DAYS,
    ...body,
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

// A day `offset` days from today in Manila, as a stored leave day
const dayFromToday = (offset) => {
  const day = new Date(`${manilaToday()}T00:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() + offset);
  return day;
};
// An Approved leave of `who` covering today (yesterday to two days from now)
const awayToday = (who, fields = {}) =>
  LeaveApplication.create({
    userId: who.id,
    leaveType: LWOP,
    leaveDetails: "Away",
    startDate: dayFromToday(-1),
    endDate: dayFromToday(2),
    status: "Approved",
    ...fields,
  });

const stored = (Model, filing) => Model.findById(filing._id).lean();
const trail = (filing) =>
  filing.steps.map((entry) =>
    [entry.stage, entry.status, entry.skipReason, entry.via]
      .filter(Boolean)
      .join(" "),
  );

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});

beforeEach(async () => {
  lastNumber = 0;
  setChainOn(true);
  boss = await account({ username: "admin", role: "Super Admin" });
  rhea = await account({
    username: "hr.rhea",
    role: "Admin",
    firstName: "Rhea",
    lastName: "Cruz",
    pageAccess: ["admin-filing"],
  });
  db.gregorio = await employee(
    "gesguerra",
    "Gregorio Esguerra",
    "Board",
    "President",
  );
  db.celia = await employee(
    "cnavarro",
    "Celia Navarro",
    "Board",
    "Vice President",
  );
  db.clara = await employee("cboard", "Clara Board", "Board", "Clerk");
  db.maricel = await employee("msantos", "Maricel Santos", "HR", "HR Head");
  db.angelica = await employee("aramos", "Angelica Ramos", "HR", "HR Staff");
  db.paolo = await employee("pgarcia", "Paolo Garcia", "HR", "HR Staff");
  db.ramon = await employee(
    "rdomingo",
    "Ramon Domingo",
    "Operations",
    "Project In-Charge",
  );
  db.rowena = await employee(
    "raquino",
    "Rowena Aquino",
    "Operations",
    "Foreman",
    {
      job: { vacationLeaveOpening: 5 },
    },
  );
  db.oscar = await employee("olim", "Oscar Lim", "Operations", "Foreman");
  await Dropdown.create({
    designations: ["Head Office"],
    departments: ["HR", "Operations", "Board"],
    employmentTypes: ["Regular"],
    departmentHeads: { HR: db.maricel.id, Operations: db.ramon.id },
  });
});

afterEach(async () => {
  setChainOn(false);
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
    ].map((Model) => Model.deleteMany({})),
  );
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

describe("FC3: the chain is saved when the filing is sent", () => {
  it("each row of the chain table, as stages, step 1 Pending", async () => {
    const stagesOf = async (who) => {
      const leave = await fileLeave(who);
      return [
        leave.step,
        leave.steps.map((entry) => `${entry.stage} ${entry.status}`),
      ];
    };
    expect(await stagesOf(db.rowena)).toEqual([
      1,
      ["Head Pending", "HrHead Waiting", "VicePresident Waiting"],
    ]);
    expect(await stagesOf(db.angelica)).toEqual([
      1,
      ["HrHead Pending", "VicePresident Waiting"],
    ]);
    expect(await stagesOf(db.ramon)).toEqual([1, ["VicePresident Pending"]]);
    expect(await stagesOf(db.maricel)).toEqual([1, ["VicePresident Pending"]]);
    expect(await stagesOf(db.clara)).toEqual([1, ["President Pending"]]);
    // Decision 14: the VP's own go to the President; the President's own to the Filing page
    expect(await stagesOf(db.celia)).toEqual([1, ["President Pending"]]);
    expect(await stagesOf(db.gregorio)).toEqual([0, []]);
  });

  it("overtime gets the same chain", async () => {
    const overtime = await fileOvertime(db.rowena);
    expect(trail(overtime)).toEqual([
      "Head Pending",
      "HrHead Waiting",
      "VicePresident Waiting",
    ]);
  });
});

describe("FC5 to FC7: deciding on the Approvals page", () => {
  it("example 1: Ramon, Maricel, Celia; the On-Leave days are written only at the last step", async () => {
    const leave = await fileLeave(db.rowena);

    let res = await decide(db.ramon, "leave", leave);
    expect([res.status, res.body.step, res.body.done]).toEqual([200, 2, false]);
    expect(await Attendance.countDocuments()).toBe(0);

    res = await decide(db.maricel, "leave", leave);
    expect([res.status, res.body.step, res.body.done]).toEqual([200, 3, false]);
    expect(await Attendance.countDocuments()).toBe(0);

    res = await decide(db.celia, "leave", leave);
    expect([res.status, res.body.step, res.body.done]).toEqual([200, 3, true]);
    const saved = await stored(LeaveApplication, leave);
    expect(saved.status).toBe("Approved");
    expect(trail(saved)).toEqual([
      "Head Approved Approvals",
      "HrHead Approved Approvals",
      "VicePresident Approved Approvals",
    ]);
    expect(saved.steps.map((entry) => String(entry.decidedBy))).toEqual([
      db.ramon.id,
      db.maricel.id,
      db.celia.id,
    ]);
    expect(await Attendance.countDocuments({ behavior: "On-Leave" })).toBe(3);
    // Employee decisions live on the steps, not in the activity log
    expect(await ActivityLog.countDocuments()).toBe(0);
  });

  it("FC5: anyone else is refused with who it waits for, and nothing is saved", async () => {
    const leave = await fileLeave(db.rowena);
    for (const who of [db.maricel, db.celia, db.oscar, db.rowena]) {
      const res = await decide(who, "leave", leave);
      expect([res.status, res.body]).toEqual([
        403,
        { error: "This leave is waiting for Ramon Domingo." },
      ]);
    }
    const overtime = await fileOvertime(db.rowena);
    const res = await decide(db.maricel, "overtime", overtime);
    expect(res.body.error).toBe(
      "This overtime request is waiting for Ramon Domingo.",
    );
    expect(trail(await stored(LeaveApplication, leave))[0]).toBe(
      "Head Pending",
    );
  });

  it("example 2 / FC7: Ramon disapproves Rowena's overtime; it ends, the rest not reached", async () => {
    const overtime = await fileOvertime(db.rowena);
    const res = await decide(db.ramon, "overtime", overtime, "Disapproved");
    expect([res.status, res.body.done]).toEqual([200, true]);
    const saved = await stored(OvertimeApplication, overtime);
    expect(saved.status).toBe("Disapproved");
    expect(trail(saved)).toEqual([
      "Head Disapproved Approvals",
      "HrHead Waiting",
      "VicePresident Waiting",
    ]);
    expect((await decide(db.maricel, "overtime", overtime)).status).toBe(409);
  });

  it("example 3: Angelica's leave goes Maricel (one step), then Celia", async () => {
    const leave = await fileLeave(db.angelica);
    expect((await decide(db.maricel, "leave", leave)).body.step).toBe(2);
    expect((await decide(db.celia, "leave", leave)).body.done).toBe(true);
  });

  it("examples 9 and 10: a head's and the HR head's own leave go to Celia only", async () => {
    for (const who of [db.ramon, db.maricel]) {
      const leave = await fileLeave(who);
      const res = await decide(db.celia, "leave", leave);
      expect([res.status, res.body.done]).toEqual([200, true]);
    }
  });

  it("FC6: VL credits are re-checked only at the last step; refused there, the step stays Pending", async () => {
    const leave = await fileLeave(db.rowena, { leaveType: "Vacation Leave" });
    await setJob(db.rowena, { vacationLeaveOpening: 1 });
    expect((await decide(db.ramon, "leave", leave)).status).toBe(200);
    expect((await decide(db.maricel, "leave", leave)).status).toBe(200);
    const res = await decide(db.celia, "leave", leave);
    expect([res.status, res.body.error]).toEqual([
      409,
      "Not enough Vacation Leave: 1 day left, and this request needs 3.",
    ]);
    const saved = await stored(LeaveApplication, leave);
    expect([saved.status, saved.step, saved.steps[2].status]).toEqual([
      "Pending",
      3,
      "Pending",
    ]);
    expect(await Attendance.countDocuments()).toBe(0);
  });

  it("FC11: two clicks at once, one decision", async () => {
    const leave = await fileLeave(db.rowena);
    const replies = await Promise.all([
      decide(db.ramon, "leave", leave),
      decide(db.ramon, "leave", leave),
    ]);
    const statuses = replies.map((res) => res.status).sort();
    expect(statuses[0]).toBe(200);
    expect([403, 409]).toContain(statuses[1]);
    const saved = await stored(LeaveApplication, leave);
    expect(trail(saved)).toEqual([
      "Head Approved Approvals",
      "HrHead Pending",
      "VicePresident Waiting",
    ]);
  });
});

describe("RA: the reliever on Maricel's Approved leave", () => {
  const toStep2 = async () => {
    const leave = await fileLeave(db.rowena);
    expect((await decide(db.ramon, "leave", leave)).status).toBe(200);
    return leave;
  };

  it("example 6: her leave names Paolo; he decides step 2 for her; her default reliever can't", async () => {
    await setJob(db.maricel, { relieverId: db.angelica.user._id });
    await awayToday(db.maricel, { relieverId: db.paolo.user._id });
    const leave = await toStep2();

    for (const who of [db.angelica, db.maricel]) {
      const res = await decide(who, "leave", leave);
      expect([res.status, res.body.error]).toEqual([
        403,
        "This leave is waiting for Paolo Garcia.",
      ]);
    }
    const res = await decide(db.paolo, "leave", leave);
    expect([res.status, res.body.step]).toEqual([200, 3]);
    const saved = await stored(LeaveApplication, leave);
    expect(String(saved.steps[1].decidedBy)).toBe(db.paolo.id);
    expect(String(saved.steps[1].actingFor)).toBe(db.maricel.id);
  });

  it("example 6b: her leave names none; her default reliever Angelica decides", async () => {
    await setJob(db.maricel, { relieverId: db.angelica.user._id });
    await awayToday(db.maricel);
    const leave = await toStep2();
    expect((await decide(db.paolo, "leave", leave)).status).toBe(403);
    const res = await decide(db.angelica, "leave", leave);
    expect(res.status).toBe(200);
    const saved = await stored(LeaveApplication, leave);
    expect(String(saved.steps[1].actingFor)).toBe(db.maricel.id);
  });

  it("example 7 / FC8: nobody can act, so an Admin decides on the Filing page and the chain ends", async () => {
    await awayToday(db.maricel);
    const leave = await toStep2();
    expect((await decide(db.paolo, "leave", leave)).body.error).toBe(
      "This leave is waiting for Maricel Santos.",
    );
    const res = await decide(rhea, "leave", leave);
    expect([res.status, res.body.status]).toEqual([200, "Approved"]);
    const saved = await stored(LeaveApplication, leave);
    expect(trail(saved)).toEqual([
      "Head Approved Approvals",
      "HrHead Approved Filing page",
      "VicePresident Skipped decided on the Filing page",
    ]);
    expect(String(saved.steps[1].decidedBy)).toBe(rhea.id);
    expect(await ActivityLog.countDocuments({ action: "leave.approve" })).toBe(
      1,
    );
    expect(await Attendance.countDocuments({ behavior: "On-Leave" })).toBe(3);
  });

  it("example 8: Paolo files while he is the reliever on her leave; nobody acts, it waits", async () => {
    await awayToday(db.maricel, { relieverId: db.paolo.user._id });
    const leave = await fileLeave(db.paolo);
    expect((await decide(db.paolo, "leave", leave)).status).toBe(403);
    expect((await decide(rhea, "leave", leave)).status).toBe(200);
  });

  it("example 16: Paolo is on an Approved leave too; nothing passes on to Angelica", async () => {
    await awayToday(db.maricel, { relieverId: db.paolo.user._id });
    await awayToday(db.paolo, { relieverId: db.angelica.user._id });
    const leave = await toStep2();
    for (const who of [db.paolo, db.angelica]) {
      expect((await decide(who, "leave", leave)).body.error).toBe(
        "This leave is waiting for Maricel Santos.",
      );
    }
  });

  it("RA1: a Pending leave of Maricel's doesn't count; she decides herself", async () => {
    await awayToday(db.maricel, {
      relieverId: db.paolo.user._id,
      status: "Pending",
    });
    const leave = await toStep2();
    expect((await decide(db.paolo, "leave", leave)).status).toBe(403);
    expect((await decide(db.maricel, "leave", leave)).status).toBe(200);
  });

  it("example 11 / Question 3: Celia away naming Clara; Clara can't approve, the President decides for Celia", async () => {
    await awayToday(db.celia, { relieverId: db.clara.user._id });
    const leave = await fileLeave(db.ramon);
    for (const who of [db.clara, rhea]) {
      const res = await decide(who, "leave", leave);
      expect([res.status, res.body.error]).toEqual([
        403,
        "This leave is waiting for Gregorio Esguerra.",
      ]);
    }
    const res = await decide(db.gregorio, "leave", leave);
    expect([res.status, res.body.done]).toEqual([200, true]);
    const saved = await stored(LeaveApplication, leave);
    expect(String(saved.steps[0].decidedBy)).toBe(db.gregorio.id);
    expect(String(saved.steps[0].actingFor)).toBe(db.celia.id);
  });

  it("decision 14: the VP's own leave is decided by the President", async () => {
    const leave = await fileLeave(db.celia);
    expect((await decide(db.celia, "leave", leave)).body.error).toBe(
      "This leave is waiting for Gregorio Esguerra.",
    );
    const res = await decide(db.gregorio, "leave", leave);
    expect([res.status, res.body.done]).toEqual([200, true]);
  });
});

describe("FC8: the Filing page safety net", () => {
  it("an Admin is refused while someone can act; nothing saved, nothing logged", async () => {
    const leave = await fileLeave(db.rowena);
    const res = await decide(rhea, "leave", leave);
    expect([res.status, res.body]).toEqual([
      403,
      { error: "This leave is waiting for Ramon Domingo." },
    ]);
    expect((await stored(LeaveApplication, leave)).status).toBe("Pending");
    expect(await ActivityLog.countDocuments()).toBe(0);
  });

  it("the main account decides at any step; the step says 'Main account'", async () => {
    const overtime = await fileOvertime(db.rowena);
    const res = await decide(boss, "overtime", overtime, "Disapproved");
    expect([res.status, res.body.status]).toEqual([200, "Disapproved"]);
    expect(trail(await stored(OvertimeApplication, overtime))).toEqual([
      "Head Disapproved Main account",
      "HrHead Skipped decided on the Filing page",
      "VicePresident Skipped decided on the Filing page",
    ]);
  });

  it("the President's own leave (no chain) is decided on the Filing page; nobody decides it on Approvals", async () => {
    const leave = await fileLeave(db.gregorio);
    expect((await decide(db.celia, "leave", leave)).body.error).toBe(
      "This leave is decided on the Filing page.",
    );
    expect((await decide(rhea, "leave", leave)).status).toBe(200);
  });
});

describe("FC10: no edit once a step approved it", () => {
  it("leave and overtime", async () => {
    const leave = await fileLeave(db.rowena);
    expect(
      (
        await call("patch", `/api/filing/edit-leave/${leave._id}`, db.rowena, {
          leaveDetails: "Before any approval",
        })
      ).status,
    ).toBe(200);
    await decide(db.ramon, "leave", leave);
    const res = await call(
      "patch",
      `/api/filing/edit-leave/${leave._id}`,
      db.rowena,
      {
        leaveDetails: "Changed",
      },
    );
    expect([res.status, res.body.error]).toEqual([
      409,
      "This leave was already approved at step 1, so it can't be edited. Delete it and file again.",
    ]);
    expect((await stored(LeaveApplication, leave)).leaveDetails).toBe(
      "Before any approval",
    );

    const overtime = await fileOvertime(db.rowena);
    await decide(db.ramon, "overtime", overtime);
    const edit = await call(
      "patch",
      `/api/filing/edit-overtime/${overtime._id}`,
      db.rowena,
      {
        selectedOvertime: "2027-03-01",
        end: "21:00",
      },
    );
    expect([edit.status, edit.body.error]).toEqual([
      409,
      "This overtime request was already approved at step 1, so it can't be edited. Delete it and file again.",
    ]);
  });
});

describe("FC12: a Pending filing from before F1", () => {
  it("gets its chain from step 1 when it is decided", async () => {
    const [old] = await LeaveApplication.insertMany([
      {
        userId: db.rowena.id,
        leaveType: LWOP,
        leaveDetails: "Filed before F1",
        startDate: new Date("2027-03-01T00:00:00Z"),
        endDate: new Date("2027-03-01T00:00:00Z"),
      },
    ]);
    expect(old.steps).toBeUndefined();
    expect((await decide(db.maricel, "leave", old)).status).toBe(403);
    const res = await decide(db.ramon, "leave", old);
    expect([res.status, res.body.step]).toEqual([200, 2]);
    expect(trail(await stored(LeaveApplication, old))).toEqual([
      "Head Approved Approvals",
      "HrHead Pending",
      "VicePresident Waiting",
    ]);
  });
});

describe("the switch off (until F2): the Filing page decides everything, as today", () => {
  beforeEach(() => setChainOn(false));

  it("an Admin decides at step 1; the reply is the filing; the steps record it", async () => {
    const leave = await fileLeave(db.rowena);
    const res = await decide(rhea, "leave", leave);
    expect([res.status, res.body._id, res.body.status]).toEqual([
      200,
      leave._id,
      "Approved",
    ]);
    expect(trail(await stored(LeaveApplication, leave))).toEqual([
      "Head Approved Filing page",
      "HrHead Skipped decided on the Filing page",
      "VicePresident Skipped decided on the Filing page",
    ]);
    expect(await ActivityLog.countDocuments({ action: "leave.approve" })).toBe(
      1,
    );
  });

  it("an Employee, the step holder included, can't decide: 403", async () => {
    const leave = await fileLeave(db.rowena);
    const res = await decide(db.ramon, "leave", leave);
    expect([res.status, res.body]).toEqual([
      403,
      { message: "Admin access required" },
    ]);
  });

  it("the Admin's own linked employee stays refused", async () => {
    const linked = await account({
      username: "aquino.admin",
      role: "Admin",
      pageAccess: ["admin-filing"],
      linkedEmployeeId: db.rowena.user._id,
    });
    const leave = await fileLeave(db.rowena);
    const res = await decide(linked, "leave", leave);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("OWN_EMPLOYEE_RECORD");
  });
});

describe("GET /api/filing/approvals", () => {
  const list = async (who) => {
    const res = await call("get", "/api/filing/approvals", who);
    expect(res.status).toBe(200);
    return res.body;
  };

  it("the step holder sees the filing waiting on them; others don't", async () => {
    const leave = await fileLeave(db.rowena);
    const ramon = await list(db.ramon);
    expect(ramon.leave.map((entry) => entry._id)).toEqual([leave._id]);
    expect(ramon.leave[0]).toMatchObject({
      employeeName: "Rowena Aquino",
      canDecide: true,
      waiting: { step: 1, stage: "Head", actingFor: null },
    });
    expect(ramon.leave[0].basicPay).toBeUndefined();
    expect((await list(db.maricel)).leave).toEqual([]);
    expect((await list(db.oscar)).leave).toEqual([]);
    expect(await list(rhea)).toEqual({ leave: [], overtime: [] });
  });

  it("a reliever sees it with the holder and the leave's last day; the decider keeps it after", async () => {
    await awayToday(db.maricel, { relieverId: db.paolo.user._id });
    const leave = await fileLeave(db.rowena);
    await decide(db.ramon, "leave", leave);
    const paolo = await list(db.paolo);
    expect(paolo.leave[0].waiting.actingFor).toEqual({
      userId: db.maricel.id,
      name: "Maricel Santos",
      onLeaveUntil: dayFromToday(2).toISOString().slice(0, 10),
    });
    const ramon = await list(db.ramon);
    expect([ramon.leave.length, ramon.leave[0].canDecide]).toEqual([1, false]);
    expect(ramon.leave[0].steps[0]).toMatchObject({
      status: "Approved",
      decidedByName: "Ramon Domingo",
    });
  });

  it("with the switch off it lists them but nobody can decide there", async () => {
    setChainOn(false);
    await fileOvertime(db.rowena);
    const ramon = await list(db.ramon);
    expect([ramon.overtime.length, ramon.overtime[0].canDecide]).toEqual([
      1,
      false,
    ]);
  });
});
