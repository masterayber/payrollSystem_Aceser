// The reliever on a leave and who sees the Approvals page, through the API (approvers and
// roles plan, PR F1; routes/filing.js, routes/auth.js, utils/filingApproval.js):
// RL1 GET /api/filing/reliever-options; RL2 the reliever checks on apply-leave and
// edit-leave; RL3 no notice; decision 10 the `approves` flag on sign-in and /me, with
// relievers who may act (revision 7), and always for the main account (Super Admin brief,
// rule 1). The chain itself: filingApprovers.test.js.
jest.mock("../utils/nodemailer", () => jest.fn().mockResolvedValue());

const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { MongoMemoryServer } = require("mongodb-memory-server");

const app = require("../app");
const sendEmail = require("../utils/nodemailer");
const User = require("../models/authUsers");
const Employee = require("../models/employees");
const Settings = require("../models/settings");
const Dropdown = require("../models/dropdownOption");
const LeaveApplication = require("../models/leaveApplication");
const { manilaToday } = require("../utils/leaveCredits");
const {
  relieverOptions,
  checkRelieverPick,
  relieverLeaveRefusal,
} = require("../utils/filingApproval");

const LWOP = "Leave Without Pay (LWOP)";
const DAYS = { startDate: "2027-03-01", endDate: "2027-03-03" };
const PICK = "Pick an active colleague from your department as your reliever.";
const OWN = "You can't be your own reliever.";

let mongo;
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
const employee = async (username, fullName, department, position, status) => {
  const [firstName, lastName] = fullName.split(" ");
  lastNumber += 1;
  const who = await account({
    username,
    role: "Employee",
    status: status ?? "Active",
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
      },
    },
  });
  return { ...who, name: fullName };
};

const setDefaultReliever = (who, reliever) =>
  Settings.updateOne(
    { userId: who.id },
    { "general.jobDescription.relieverId": reliever.user._id },
  );

const call = (method, url, who, body) => {
  const req = request(app)
    [method](url)
    .set({ Authorization: `Bearer ${who.token}` });
  return body === undefined ? req : req.send(body);
};
const apply = (who, body = {}) =>
  call("post", "/api/filing/apply-leave", who, {
    leaveType: LWOP,
    leaveDetails: "Personal",
    ...DAYS,
    ...body,
  });

const dayFromToday = (offset) => {
  const day = new Date(`${manilaToday()}T00:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() + offset);
  return day;
};
const leaveOf = (who, fields) =>
  LeaveApplication.create({
    userId: who.id,
    leaveType: LWOP,
    leaveDetails: "Away",
    status: "Approved",
    ...fields,
  });

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});

beforeEach(async () => {
  lastNumber = 0;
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
  db.liza = await employee(
    "lfernandez",
    "Liza Fernandez",
    "HR",
    "HR Staff",
    "Resigned",
  );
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
  );
  db.oscar = await employee("olim", "Oscar Lim", "Operations", "Foreman");
  await Dropdown.create({
    designations: ["Head Office"],
    departments: ["HR", "Operations", "Board"],
    employmentTypes: ["Regular"],
    departmentHeads: { HR: db.maricel.id, Operations: db.ramon.id },
  });
  sendEmail.mockClear();
});

afterEach(async () => {
  await Promise.all(
    [User, Employee, Settings, Dropdown, LeaveApplication].map((Model) =>
      Model.deleteMany({}),
    ),
  );
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

describe("RL1: GET /api/filing/reliever-options", () => {
  it("active colleagues of the same department by name, never the filer or a resigned one", async () => {
    const res = await call("get", "/api/filing/reliever-options", db.paolo);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      { userId: db.angelica.id, name: "Angelica Ramos" },
      { userId: db.maricel.id, name: "Maricel Santos" },
    ]);
  });

  it("the default reliever comes first", async () => {
    await setDefaultReliever(db.paolo, db.maricel);
    const res = await call("get", "/api/filing/reliever-options", db.paolo);
    expect(res.body.map((option) => option.name)).toEqual([
      "Maricel Santos",
      "Angelica Ramos",
    ]);
  });

  it("needs a sign-in", async () => {
    const res = await request(app).get("/api/filing/reliever-options");
    expect(res.status).toBe(401);
  });

  it("pure: nobody for a filer with no department", () => {
    expect(relieverOptions({ userId: "x", department: "" }, [])).toEqual([]);
  });
});

describe("RL2: the reliever on apply-leave and edit-leave", () => {
  it("a colleague is stored; blank is allowed", async () => {
    const res = await apply(db.rowena, { relieverId: db.oscar.id });
    expect(res.status).toBe(201);
    expect(String(res.body.relieverId)).toBe(db.oscar.id);
    const blank = await apply(db.rowena, { relieverId: "" });
    expect([blank.status, blank.body.relieverId]).toEqual([201, undefined]);
  });

  it("refusals, and nothing is saved", async () => {
    const cases = [
      [db.rowena.id, OWN],
      [db.paolo.id, PICK], // another department
      [db.liza.id, PICK], // resigned (from Paolo's HR side below)
      ["not-an-id", PICK],
    ];
    for (const [relieverId, error] of cases) {
      const res = await apply(db.rowena, { relieverId });
      expect([res.status, res.body]).toEqual([400, { error }]);
    }
    const resigned = await apply(db.paolo, { relieverId: db.liza.id });
    expect([resigned.status, resigned.body.error]).toEqual([400, PICK]);
    expect(await LeaveApplication.countDocuments()).toBe(0);
  });

  it("example 15: a reliever with a Pending or Approved leave on one of the days is refused", async () => {
    await leaveOf(db.oscar, {
      startDate: new Date("2027-03-03T00:00:00Z"),
      endDate: new Date("2027-03-03T00:00:00Z"),
      status: "Pending",
    });
    const res = await apply(db.rowena, { relieverId: db.oscar.id });
    expect([res.status, res.body.error]).toEqual([
      400,
      "Oscar Lim is on leave on some of these days. Pick another reliever.",
    ]);
    // A Disapproved one, or one on other days, doesn't count
    const later = await apply(db.rowena, {
      relieverId: db.oscar.id,
      startDate: "2027-03-08",
      endDate: "2027-03-09",
    });
    expect(later.status).toBe(201);
    expect(
      await LeaveApplication.countDocuments({ userId: db.rowena.id }),
    ).toBe(1);
  });

  it("edit: a new reliever is checked; moving the dates re-checks the stored one; null clears it", async () => {
    const leave = (await apply(db.rowena, { relieverId: db.oscar.id })).body;
    const url = `/api/filing/edit-leave/${leave._id}`;

    expect(
      (await call("patch", url, db.rowena, { relieverId: db.paolo.id })).body,
    ).toEqual({
      error: PICK,
    });

    await leaveOf(db.oscar, {
      startDate: new Date("2027-03-10T00:00:00Z"),
      endDate: new Date("2027-03-10T00:00:00Z"),
    });
    const moved = await call("patch", url, db.rowena, {
      startDate: "2027-03-10",
      endDate: "2027-03-10",
    });
    expect([moved.status, moved.body.error]).toEqual([
      400,
      "Oscar Lim is on leave on some of these days. Pick another reliever.",
    ]);

    const ramon = await call("patch", url, db.rowena, {
      relieverId: db.ramon.id,
    });
    expect(String(ramon.body.relieverId)).toBe(db.ramon.id);
    const cleared = await call("patch", url, db.rowena, { relieverId: null });
    expect([cleared.status, cleared.body.relieverId]).toEqual([200, undefined]);
  });

  it("pure: the pick and the leave check", () => {
    const people = [
      { userId: "a", name: "Ana", department: "HR" },
      { userId: "b", name: "Ben", department: "HR" },
    ];
    const filer = { userId: "a", department: "HR" };
    expect(checkRelieverPick(filer, "a", people)).toEqual({
      status: 400,
      error: OWN,
    });
    expect(checkRelieverPick(filer, "b", people)).toEqual({
      reliever: { userId: "b", name: "Ben" },
    });
    const dates = { startKey: "2027-03-01", endKey: "2027-03-03" };
    const leave = (status) => ({
      status,
      startDate: new Date("2027-03-03T00:00:00Z"),
      endDate: new Date("2027-03-05T00:00:00Z"),
    });
    expect(
      relieverLeaveRefusal({ name: "Ben" }, [leave("Disapproved")], dates),
    ).toBeNull();
    expect(
      relieverLeaveRefusal({ name: "Ben" }, [leave("Approved")], dates).error,
    ).toBe("Ben is on leave on some of these days. Pick another reliever.");
  });
});

describe("RL3: no notice", () => {
  it("naming a reliever sends nobody an email", async () => {
    await apply(db.rowena, { relieverId: db.oscar.id });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("decision 10: `approves` on /me and sign-in", () => {
  const approves = async (who) => {
    const res = await call("get", "/api/auth/me", who);
    expect(res.status).toBe(200);
    return res.body.user.approves;
  };

  it("step holders: heads, the HR head, the VP and the President", async () => {
    for (const who of [db.ramon, db.maricel, db.celia, db.gregorio]) {
      expect([who.name, await approves(who)]).toEqual([who.name, true]);
    }
    for (const who of [db.rowena, db.oscar, db.paolo, db.clara]) {
      expect([who.name, await approves(who)]).toEqual([who.name, false]);
    }
  });

  it("an approver who qualifies", async () => {
    await Settings.updateOne(
      { userId: db.rowena.id },
      { "general.jobDescription.approverId": db.oscar.user._id },
    );
    expect(await approves(db.oscar)).toBe(true);
  });

  it("Paolo: as Maricel's default reliever, or named on her current or future Approved leave", async () => {
    await setDefaultReliever(db.maricel, db.paolo);
    expect(await approves(db.paolo)).toBe(true);
    await Settings.updateOne(
      { userId: db.maricel.id },
      { $unset: { "general.jobDescription.relieverId": "" } },
    );
    expect(await approves(db.paolo)).toBe(false);

    const past = await leaveOf(db.maricel, {
      startDate: dayFromToday(-10),
      endDate: dayFromToday(-8),
      relieverId: db.paolo.user._id,
    });
    expect(await approves(db.paolo)).toBe(false);
    await LeaveApplication.deleteOne({ _id: past._id });

    const pending = await leaveOf(db.maricel, {
      startDate: dayFromToday(5),
      endDate: dayFromToday(7),
      relieverId: db.paolo.user._id,
      status: "Pending",
    });
    expect(await approves(db.paolo)).toBe(false);
    await LeaveApplication.updateOne(
      { _id: pending._id },
      { status: "Approved" },
    );
    expect(await approves(db.paolo)).toBe(true);
  });

  it("a Board member's reliever never approves (RA5)", async () => {
    await setDefaultReliever(db.celia, db.clara);
    await leaveOf(db.celia, {
      startDate: dayFromToday(1),
      endDate: dayFromToday(2),
      relieverId: db.clara.user._id,
    });
    expect(await approves(db.clara)).toBe(false);
  });

  it("an Admin account: false", async () => {
    const rhea = await account({ username: "hr.rhea", role: "Admin" });
    expect(await approves(rhea)).toBe(false);
  });

  it("the main account: true, though it holds no step (Super Admin brief, rule 1; more in superAdminApprovals.test.js)", async () => {
    const boss = await account({ username: "admin", role: "Super Admin" });
    expect(await approves(boss)).toBe(true);
  });

  it("the sign-in reply carries it too", async () => {
    await User.updateOne(
      { _id: db.ramon.id },
      { password: await bcrypt.hash("Secret-pass-1", 4) },
    );
    const res = await request(app)
      .post("/api/auth/login")
      .send({ username: "rdomingo", password: "Secret-pass-1" });
    expect(res.status).toBe(200);
    expect(res.body.user.approves).toBe(true);
  });
});
