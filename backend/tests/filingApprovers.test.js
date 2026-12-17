// Filings on their approval chain through the API (approvers and roles plan, PRs F1 and
// F2; routes/filing.js, utils/filingApproval.js): the chain saved at send (FC3), the
// decide routes walking it (FC5 to FC11), the Filing page safety net (FC8), old filings
// (FC12, on decide and on read), the chain always on (F2 removed F1's switch), and what
// the screens read: GET /api/filing/approvals, the Admin Filing lists (GET /api/filing
// and /api/filing/overtime), the filer's own lists (GET /api/filing/user-leave-requests
// and /user-overtime-requests) and GET /api/filing/leave-form. The worked examples (plan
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
const filingApproval = require("../utils/filingApproval");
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

// A person as the replies name them
const named = (who) => ({ userId: who.id, name: who.name });
// A stored day as the replies give it ("YYYY-MM-DD")
const dayKey = (date) => date.toISOString().slice(0, 10);

// A Pending leave stored as before F1: no `steps`, no `step`
const oldLeave = async (who, fields = {}) => {
  const [old] = await LeaveApplication.insertMany([
    {
      userId: who.id,
      leaveType: LWOP,
      leaveDetails: "Filed before F1",
      startDate: new Date("2027-03-01T00:00:00Z"),
      endDate: new Date("2027-03-01T00:00:00Z"),
      ...fields,
    },
  ]);
  expect(old.steps).toBeUndefined();
  return old;
};
const oldOvertime = async (who, fields = {}) => {
  const [old] = await OvertimeApplication.insertMany([
    {
      userId: who.id,
      selectedOvertime: new Date("2027-03-01T00:00:00Z"),
      end: "20:00",
      ...fields,
    },
  ]);
  expect(old.steps).toBeUndefined();
  return old;
};

// The lists the screens read
const read = async (url, who) => {
  const res = await call("get", url, who);
  expect(res.status).toBe(200);
  return res.body;
};
const approvalsOf = (who) => read("/api/filing/approvals", who);
const LISTS = {
  leave: { page: "/api/filing", own: "/api/filing/user-leave-requests" },
  overtime: {
    page: "/api/filing/overtime",
    own: "/api/filing/user-overtime-requests",
  },
};
// One filing from the Admin Filing list as `who` sees it, and from its filer's own list
const onFilingPage = async (who, kind, filing) =>
  (await read(LISTS[kind].page, who)).find(
    (entry) => entry._id === String(filing._id),
  );
const onOwnList = async (who, kind, filing) =>
  (await read(LISTS[kind].own, who)).find(
    (entry) => entry._id === String(filing._id),
  );

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});

beforeEach(async () => {
  lastNumber = 0;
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

describe("FC12: a Pending filing stored without steps (from before F1)", () => {
  const CHAIN = ["Head Pending", "HrHead Waiting", "VicePresident Waiting"];

  it("gets its chain from step 1 when it is decided", async () => {
    const old = await oldLeave(db.rowena);
    expect((await decide(db.maricel, "leave", old)).status).toBe(403);
    const res = await decide(db.ramon, "leave", old);
    expect([res.status, res.body.step]).toEqual([200, 2]);
    expect(trail(await stored(LeaveApplication, old))).toEqual([
      "Head Approved Approvals",
      "HrHead Pending",
      "VicePresident Waiting",
    ]);
  });

  it("reads at step 1 with who it waits for: Approvals, the Filing lists, the filer's own list; reading saves nothing", async () => {
    const old = {
      leave: await oldLeave(db.rowena),
      overtime: await oldOvertime(db.rowena),
    };
    const waiting = {
      step: 1,
      stage: "Head",
      holder: named(db.ramon),
      actor: named(db.ramon),
      actingFor: null,
    };

    const approvals = await approvalsOf(db.ramon);
    for (const kind of ["leave", "overtime"]) {
      const shown = {
        approvals: approvals[kind].find(
          (entry) => entry._id === String(old[kind]._id),
        ),
        admin: await onFilingPage(rhea, kind, old[kind]),
        main: await onFilingPage(boss, kind, old[kind]),
        own: await onOwnList(db.rowena, kind, old[kind]),
      };
      for (const entry of Object.values(shown)) {
        expect(trail(entry)).toEqual(CHAIN);
        expect(entry.step).toBe(1);
        expect(entry.waiting).toEqual(waiting);
      }
      expect([
        shown.approvals.canDecide,
        shown.admin.canDecide,
        shown.main.canDecide,
        shown.own.canDecide,
      ]).toEqual([true, false, true, undefined]);
    }

    for (const saved of [
      await stored(LeaveApplication, old.leave),
      await stored(OvertimeApplication, old.overtime),
    ]) {
      expect([saved.steps, saved.step]).toEqual([undefined, undefined]);
    }
  });

  it("a decided filing stored without steps stays without them", async () => {
    const old = {
      leave: await oldLeave(db.rowena, { status: "Approved" }),
      overtime: await oldOvertime(db.rowena, { status: "Disapproved" }),
    };
    for (const kind of ["leave", "overtime"]) {
      for (const entry of [
        await onFilingPage(rhea, kind, old[kind]),
        await onFilingPage(boss, kind, old[kind]),
        await onOwnList(db.rowena, kind, old[kind]),
      ]) {
        expect("steps" in entry || "step" in entry).toBe(false);
        expect(entry.waiting).toBeNull();
        expect(entry.canDecide ?? false).toBe(false);
      }
    }
    expect(await approvalsOf(db.ramon)).toEqual({ leave: [], overtime: [] });
  });
});

describe("the chain is always on (F2 removed F1's switch)", () => {
  it("no switch is exported", () => {
    for (const name of ["SWITCH", "isChainOn", "setChainOn"]) {
      expect(filingApproval[name]).toBeUndefined();
    }
  });

  it("with no set-up: the step holder decides; any other Employee gets FC5's refusal, not 'Admin access required'; an Admin waits", async () => {
    const overtime = await fileOvertime(db.rowena);
    const waits = {
      error: "This overtime request is waiting for Ramon Domingo.",
    };
    expect((await approvalsOf(db.ramon)).overtime[0].canDecide).toBe(true);

    for (const who of [db.oscar, db.rowena, rhea]) {
      const res = await decide(who, "overtime", overtime);
      expect([res.status, res.body]).toEqual([403, waits]);
    }
    const res = await decide(db.ramon, "overtime", overtime);
    expect([res.status, res.body.step, res.body.done]).toEqual([200, 2, false]);
  });

  it("the decide routes still need a sign-in, and an Admin the Filing tick", async () => {
    const leave = await fileLeave(db.gregorio);
    const noTick = await account({
      username: "hr.notick",
      role: "Admin",
      pageAccess: [],
    });
    const res = await decide(noTick, "leave", leave);
    expect([res.status, res.body.code]).toEqual([403, "PAGE_ACCESS_DENIED"]);
    const unsigned = await request(app)
      .patch(`/api/filing/leave/${leave._id}/status`)
      .send({ status: "Approved" });
    expect(unsigned.status).toBe(401);
    expect((await stored(LeaveApplication, leave)).status).toBe("Pending");
  });
});

describe("FC8: an Admin's own linked employee", () => {
  it("stays refused on the decide route, even when nobody can act; the list leaves that check to the route", async () => {
    const linked = await account({
      username: "aquino.admin",
      role: "Admin",
      pageAccess: ["admin-filing"],
      linkedEmployeeId: db.rowena.user._id,
    });
    // Ramon is on leave with no reliever: nobody can act on Rowena's step 1
    await awayToday(db.ramon);
    const leave = await fileLeave(db.rowena);
    expect((await onFilingPage(linked, "leave", leave)).canDecide).toBe(true);

    const res = await decide(linked, "leave", leave);
    expect([res.status, res.body]).toEqual([
      403,
      {
        error: "You can't act on your own employee record.",
        code: "OWN_EMPLOYEE_RECORD",
      },
    ]);
    expect((await stored(LeaveApplication, leave)).status).toBe("Pending");
    expect((await decide(rhea, "leave", leave)).status).toBe(200);
  });
});

describe("GET /api/filing/approvals", () => {
  it("the step holder sees the filing waiting on them; others don't", async () => {
    const leave = await fileLeave(db.rowena);
    const ramon = await approvalsOf(db.ramon);
    expect(ramon.leave.map((entry) => entry._id)).toEqual([leave._id]);
    expect(ramon.leave[0]).toMatchObject({
      employeeName: "Rowena Aquino",
      relieverName: null,
      step: 1,
      canDecide: true,
    });
    // The same `waiting` as on the Filing lists and the filer's own list, with `actor`
    expect(ramon.leave[0].waiting).toEqual({
      step: 1,
      stage: "Head",
      holder: named(db.ramon),
      actor: named(db.ramon),
      actingFor: null,
    });
    expect(ramon.leave[0].basicPay).toBeUndefined();
    expect((await approvalsOf(db.maricel)).leave).toEqual([]);
    expect((await approvalsOf(db.oscar)).leave).toEqual([]);
    expect(await approvalsOf(rhea)).toEqual({ leave: [], overtime: [] });
    // The main account sees every Pending filing, as Ramon does plus canDecide (its
    // Filing page decision, FC8; Super Admin brief, rule 2)
    expect((await approvalsOf(boss)).leave).toEqual(ramon.leave);
  });

  it("the main account: every Pending filing and those it decided, decidable while Pending (Super Admin brief, rule 2)", async () => {
    const leave = await fileLeave(db.rowena);
    const overtime = await fileOvertime(db.oscar);
    const byRamon = await fileOvertime(db.rowena);
    expect((await decide(db.ramon, "overtime", byRamon)).status).toBe(200);
    expect((await decide(db.ramon, "leave", leave)).status).toBe(200);

    let mine = await approvalsOf(boss);
    // Rowena's overtime is Pending at step 2 after Ramon; Oscar's at step 1
    expect(
      mine.overtime
        .map((entry) => [entry.employeeName, entry.step, entry.canDecide])
        .sort(),
    ).toEqual([
      ["Oscar Lim", 1, true],
      ["Rowena Aquino", 2, true],
    ]);
    expect(mine.leave[0]).toMatchObject({ _id: leave._id, step: 2, canDecide: true });

    expect((await decide(boss, "overtime", overtime, "Disapproved")).status).toBe(200);
    mine = await approvalsOf(boss);
    const decided = mine.overtime.find((entry) => entry._id === overtime._id);
    expect([decided.status, decided.canDecide]).toEqual(["Disapproved", false]);
    expect(trail(decided)[0]).toBe("Head Disapproved Main account");
  });

  it("a reliever sees it with the holder and the leave's last day; the decider keeps it after", async () => {
    const away = await awayToday(db.maricel, { relieverId: db.paolo.user._id });
    const leave = await fileLeave(db.rowena);
    await decide(db.ramon, "leave", leave);
    const waiting = {
      step: 2,
      stage: "HrHead",
      holder: named(db.maricel),
      actor: named(db.paolo),
      actingFor: { ...named(db.maricel), onLeaveUntil: dayKey(away.endDate) },
    };
    const paolo = await approvalsOf(db.paolo);
    expect(paolo.leave[0].waiting).toEqual(waiting);
    expect(paolo.leave[0].canDecide).toBe(true);

    const ramon = await approvalsOf(db.ramon);
    expect([ramon.leave.length, ramon.leave[0].canDecide]).toEqual([1, false]);
    expect(ramon.leave[0].waiting).toEqual(waiting);
    expect(ramon.leave[0].steps[0]).toMatchObject({
      status: "Approved",
      decidedByName: "Ramon Domingo",
    });
  });

  it("an overtime request is listed for its step holder, who can decide it there", async () => {
    await fileOvertime(db.rowena);
    const ramon = await approvalsOf(db.ramon);
    expect([ramon.overtime.length, ramon.overtime[0].canDecide]).toEqual([
      1,
      true,
    ]);
    expect("relieverName" in ramon.overtime[0]).toBe(false);
  });
});

describe("the Admin Filing lists: GET /api/filing and /api/filing/overtime", () => {
  const DENIED = {
    message: "You do not have access to this page",
    code: "PAGE_ACCESS_DENIED",
  };
  const CHAIN = [
    { stage: "Head", status: "Pending" },
    { stage: "HrHead", status: "Waiting" },
    { stage: "VicePresident", status: "Waiting" },
  ];
  const toStep2 = async () => {
    const leave = await fileLeave(db.rowena);
    expect((await decide(db.ramon, "leave", leave)).status).toBe(200);
    return leave;
  };

  it("leave: every field it had, plus the chain; an Admin can't decide while the holder can act, the main account can", async () => {
    const leave = await fileLeave(db.rowena, { relieverId: db.oscar.id });
    const forAdmin = await onFilingPage(rhea, "leave", leave);
    expect(forAdmin).toEqual({
      _id: leave._id,
      leaveType: LWOP,
      leaveDetails: "Personal",
      startDate: "2027-03-01T00:00:00.000Z",
      endDate: "2027-03-03T00:00:00.000Z",
      status: "Pending",
      appliedAt: leave.appliedAt,
      employeeFirstName: "Rowena",
      employeeLastName: "Aquino",
      employeeEmail: "raquino@example.com",
      relieverId: db.oscar.id,
      relieverName: "Oscar Lim",
      steps: CHAIN,
      step: 1,
      waiting: {
        step: 1,
        stage: "Head",
        holder: { userId: db.ramon.id, name: "Ramon Domingo" },
        actor: { userId: db.ramon.id, name: "Ramon Domingo" },
        actingFor: null,
      },
      canDecide: false,
    });
    expect(await onFilingPage(boss, "leave", leave)).toEqual({
      ...forAdmin,
      canDecide: true,
    });
  });

  it("overtime: the same, with no reliever", async () => {
    const overtime = await fileOvertime(db.rowena);
    const forAdmin = await onFilingPage(rhea, "overtime", overtime);
    expect(forAdmin).toEqual({
      _id: overtime._id,
      selectedOvertime: "2027-03-01T00:00:00.000Z",
      overtimeDetails: "Pour",
      start: "18:00",
      end: "20:00",
      status: "Pending",
      appliedAt: overtime.appliedAt,
      employeeFirstName: "Rowena",
      employeeLastName: "Aquino",
      employeeEmail: "raquino@example.com",
      steps: CHAIN,
      step: 1,
      waiting: {
        step: 1,
        stage: "Head",
        holder: named(db.ramon),
        actor: named(db.ramon),
        actingFor: null,
      },
      canDecide: false,
    });
    expect(await onFilingPage(boss, "overtime", overtime)).toEqual({
      ...forAdmin,
      canDecide: true,
    });
  });

  it("FC8, FC9: an Admin can decide when nobody can act (the holder away with no reliever, or no holder); the trail names who decided", async () => {
    await awayToday(db.maricel);
    const leave = await toStep2();
    const entry = await onFilingPage(rhea, "leave", leave);
    expect(entry.waiting).toEqual({
      step: 2,
      stage: "HrHead",
      holder: named(db.maricel),
      actor: null,
      actingFor: null,
    });
    expect([entry.step, entry.canDecide, entry.relieverName]).toEqual([
      2,
      true,
      null,
    ]);
    expect("relieverId" in entry).toBe(false);
    expect(entry.steps[0]).toEqual({
      stage: "Head",
      status: "Approved",
      decidedBy: db.ramon.id,
      decidedByName: "Ramon Domingo",
      decidedAt: expect.any(String),
      via: "Approvals",
    });

    // Operations loses its head: Oscar's overtime has no holder at step 1
    await Dropdown.updateOne(
      {},
      { $unset: { "departmentHeads.Operations": "" } },
    );
    const overtime = await fileOvertime(db.oscar);
    const stuck = await onFilingPage(rhea, "overtime", overtime);
    expect(stuck.waiting).toEqual({
      step: 1,
      stage: "Head",
      holder: null,
      actor: null,
      actingFor: null,
    });
    expect(stuck.canDecide).toBe(true);
    expect((await decide(rhea, "overtime", overtime)).status).toBe(200);
  });

  it("RA7: while a reliever acts, the actor is the reliever and actingFor the holder with her leave's last day; an Admin can't decide", async () => {
    const away = await awayToday(db.maricel, { relieverId: db.paolo.user._id });
    const leave = await toStep2();
    const waiting = {
      step: 2,
      stage: "HrHead",
      holder: { userId: db.maricel.id, name: "Maricel Santos" },
      actor: { userId: db.paolo.id, name: "Paolo Garcia" },
      actingFor: {
        userId: db.maricel.id,
        name: "Maricel Santos",
        onLeaveUntil: dayKey(away.endDate),
      },
    };
    const forAdmin = await onFilingPage(rhea, "leave", leave);
    expect([forAdmin.waiting, forAdmin.canDecide]).toEqual([waiting, false]);
    const forMain = await onFilingPage(boss, "leave", leave);
    expect([forMain.waiting, forMain.canDecide]).toEqual([waiting, true]);
    expect((await decide(rhea, "leave", leave)).body.error).toBe(
      "This leave is waiting for Paolo Garcia.",
    );

    // After Paolo's approval the trail reads "Paolo Garcia for Maricel Santos"
    expect((await decide(db.paolo, "leave", leave)).status).toBe(200);
    const after = await onFilingPage(rhea, "leave", leave);
    expect(after.steps[1]).toEqual({
      stage: "HrHead",
      status: "Approved",
      decidedBy: db.paolo.id,
      decidedByName: "Paolo Garcia",
      actingFor: db.maricel.id,
      actingForName: "Maricel Santos",
      decidedAt: expect.any(String),
      via: "Approvals",
    });
    expect(after.waiting).toEqual({
      step: 3,
      stage: "VicePresident",
      holder: named(db.celia),
      actor: named(db.celia),
      actingFor: null,
    });
  });

  it("the President's own filing has no chain: nothing waits, and the Filing page decides it", async () => {
    const leave = await fileLeave(db.gregorio);
    for (const who of [rhea, boss]) {
      expect(await onFilingPage(who, "leave", leave)).toMatchObject({
        steps: [],
        step: 0,
        waiting: null,
        canDecide: true,
      });
    }
  });

  it("a decided filing: nothing waits and nobody decides it again; the trail stays", async () => {
    const leave = await fileLeave(db.ramon);
    expect((await decide(db.celia, "leave", leave)).body.done).toBe(true);
    for (const who of [rhea, boss]) {
      const entry = await onFilingPage(who, "leave", leave);
      expect(entry).toMatchObject({
        status: "Approved",
        step: 1,
        waiting: null,
        canDecide: false,
      });
      expect(entry.steps).toEqual([
        {
          stage: "VicePresident",
          status: "Approved",
          decidedBy: db.celia.id,
          decidedByName: "Celia Navarro",
          decidedAt: expect.any(String),
          via: "Approvals",
        },
      ]);
    }
  });

  it("who may read them: the main account and an Admin with the Filing tick; never pay or the filer's account id", async () => {
    await fileLeave(db.rowena);
    await fileOvertime(db.rowena);
    const noTick = await account({
      username: "hr.notick",
      role: "Admin",
      pageAccess: [],
    });
    for (const url of [LISTS.leave.page, LISTS.overtime.page]) {
      const employee = await call("get", url, db.ramon);
      expect([employee.status, employee.body]).toEqual([
        403,
        { message: "Admin access required" },
      ]);
      const admin = await call("get", url, noTick);
      expect([admin.status, admin.body]).toEqual([403, DENIED]);
      expect((await request(app).get(url)).status).toBe(401);

      const [entry] = await read(url, rhea);
      expect("userId" in entry || "basicPay" in entry).toBe(false);
      expect(JSON.stringify(entry)).not.toContain("43210");
    }
  });
});

describe("the filer's own lists: GET /api/filing/user-leave-requests and /user-overtime-requests", () => {
  it("leave: as stored, plus the reliever's name and who it waits for ('Step 1 of 3: waiting for Ramon Domingo'); no canDecide", async () => {
    const leave = await fileLeave(db.rowena, { relieverId: db.oscar.id });
    const list = await read(LISTS.leave.own, db.rowena);
    expect(list).toEqual([
      {
        _id: leave._id,
        userId: db.rowena.id,
        leaveType: LWOP,
        leaveDetails: "Personal",
        startDate: "2027-03-01T00:00:00.000Z",
        endDate: "2027-03-03T00:00:00.000Z",
        status: "Pending",
        appliedAt: leave.appliedAt,
        relieverId: db.oscar.id,
        relieverName: "Oscar Lim",
        steps: [
          { stage: "Head", status: "Pending" },
          { stage: "HrHead", status: "Waiting" },
          { stage: "VicePresident", status: "Waiting" },
        ],
        step: 1,
        __v: 0,
        waiting: {
          step: 1,
          stage: "Head",
          holder: { userId: db.ramon.id, name: "Ramon Domingo" },
          actor: { userId: db.ramon.id, name: "Ramon Domingo" },
          actingFor: null,
        },
      },
    ]);
    // Every stored field reads as it did before (the reply to the filing)
    expect(list[0]).toMatchObject(leave);
  });

  it("at step 2 while a reliever acts: 'Step 2 of 3: waiting for Paolo Garcia (for Maricel Santos, on leave)'", async () => {
    const away = await awayToday(db.maricel, { relieverId: db.paolo.user._id });
    const leave = await fileLeave(db.rowena);
    await decide(db.ramon, "leave", leave);
    const entry = await onOwnList(db.rowena, "leave", leave);
    expect([entry.step, entry.steps.length, entry.relieverName]).toEqual([
      2,
      3,
      null,
    ]);
    expect(entry.steps[0]).toMatchObject({
      status: "Approved",
      decidedByName: "Ramon Domingo",
    });
    expect(entry.waiting).toEqual({
      step: 2,
      stage: "HrHead",
      holder: named(db.maricel),
      actor: named(db.paolo),
      actingFor: { ...named(db.maricel), onLeaveUntil: dayKey(away.endDate) },
    });
  });

  it("overtime: as stored plus who it waits for, no relieverName; once decided nothing waits", async () => {
    const overtime = await fileOvertime(db.rowena);
    const list = await read(LISTS.overtime.own, db.rowena);
    expect(list).toEqual([
      {
        ...overtime,
        waiting: {
          step: 1,
          stage: "Head",
          holder: named(db.ramon),
          actor: named(db.ramon),
          actingFor: null,
        },
      },
    ]);
    expect(overtime).toMatchObject({ userId: db.rowena.id, step: 1 });

    await decide(db.ramon, "overtime", overtime, "Disapproved");
    const after = await onOwnList(db.rowena, "overtime", overtime);
    expect([after.status, after.step, after.waiting]).toEqual([
      "Disapproved",
      1,
      null,
    ]);
    expect(after.steps[0]).toMatchObject({
      status: "Disapproved",
      decidedByName: "Ramon Domingo",
    });
  });

  it("FC9: with nobody to act it waits on nobody; the President's own has no chain", async () => {
    await awayToday(db.ramon);
    const leave = await fileLeave(db.rowena);
    expect((await onOwnList(db.rowena, "leave", leave)).waiting).toEqual({
      step: 1,
      stage: "Head",
      holder: named(db.ramon),
      actor: null,
      actingFor: null,
    });
    const own = await fileLeave(db.gregorio);
    expect(await onOwnList(db.gregorio, "leave", own)).toMatchObject({
      steps: [],
      step: 0,
      waiting: null,
    });
  });

  it("only the caller's own filings; needs a sign-in and the Filing page", async () => {
    await fileLeave(db.rowena);
    await fileOvertime(db.rowena);
    await User.updateOne({ _id: db.oscar.id }, { pageAccess: [] });
    for (const url of [LISTS.leave.own, LISTS.overtime.own]) {
      expect(await read(url, db.ramon)).toEqual([]);
      expect(await read(url, rhea)).toEqual([]);
      const refused = await call("get", url, db.oscar);
      expect([refused.status, refused.body.code]).toEqual([
        403,
        "PAGE_ACCESS_DENIED",
      ]);
      expect((await request(app).get(url)).status).toBe(401);
    }
  });
});

describe("GET /api/filing/leave-form (RL1, decided ff)", () => {
  const form = (who) => read("/api/filing/leave-form", who);

  it("stepHolder: a department head, the HR head and an approver; not a regular employee, the Vice President or the President (RA5)", async () => {
    await setJob(db.rowena, { approverId: db.oscar.user._id });
    const holds = {};
    for (const [name, who] of Object.entries(db)) {
      holds[name] = (await form(who)).stepHolder;
    }
    expect(holds).toEqual({
      ramon: true,
      maricel: true,
      oscar: true,
      rowena: false,
      angelica: false,
      paolo: false,
      clara: false,
      celia: false,
      gregorio: false,
    });
  });

  it("an approver who no longer qualifies, or a head who was replaced, is no step holder", async () => {
    await setJob(db.rowena, { approverId: db.oscar.user._id });
    await setJob(db.oscar, { department: "HR" });
    await Dropdown.updateOne({}, { "departmentHeads.HR": db.paolo.id });
    expect((await form(db.oscar)).stepHolder).toBe(false);
    expect((await form(db.maricel)).stepHolder).toBe(false);
    expect((await form(db.paolo)).stepHolder).toBe(true);
  });

  it("defaultRelieverId: the default reliever while still a reliever option, else null", async () => {
    expect(await form(db.maricel)).toEqual({
      stepHolder: true,
      defaultRelieverId: null,
    });

    await setJob(db.maricel, { relieverId: db.paolo.user._id });
    expect(await form(db.maricel)).toEqual({
      stepHolder: true,
      defaultRelieverId: db.paolo.id,
    });
    // The same person the picker lists first
    const options = await read("/api/filing/reliever-options", db.maricel);
    expect(options[0]).toEqual({ userId: db.paolo.id, name: "Paolo Garcia" });

    // Paolo moves to Operations: no longer an option, so nothing to prefill
    await setJob(db.paolo, { department: "Operations" });
    expect((await form(db.maricel)).defaultRelieverId).toBeNull();

    // Back in HR but resigned: the same
    await setJob(db.paolo, { department: "HR" });
    expect((await form(db.maricel)).defaultRelieverId).toBe(db.paolo.id);
    await User.updateOne({ _id: db.paolo.id }, { status: "Resigned" });
    expect((await form(db.maricel)).defaultRelieverId).toBeNull();
  });

  it("needs a sign-in and the Filing page; an Admin account holds no step", async () => {
    expect((await request(app).get("/api/filing/leave-form")).status).toBe(401);
    await User.updateOne({ _id: db.ramon.id }, { pageAccess: [] });
    const refused = await call("get", "/api/filing/leave-form", db.ramon);
    expect([refused.status, refused.body]).toEqual([
      403,
      {
        message: "You do not have access to this page",
        code: "PAGE_ACCESS_DENIED",
      },
    ]);
    expect(await form(rhea)).toEqual({
      stepHolder: false,
      defaultRelieverId: null,
    });
  });
});
