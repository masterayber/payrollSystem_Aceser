// Settings > Approvers through the API (approvers and roles plan, PRs R3 and R3b;
// routes/approvers.js): AP1 to AP7 for GET and PUT /api/approvers and the activity log
// entries. Revision 7 (R3b): the rows carry no `standIn` or `chain` (decided w), and the
// stand-in routes are gone (404). AP8 and the pure rules are in approverLinks.test.js;
// who acts for a step (the reliever on the holder's leave) in approvers.test.js and
// filingChain.test.js.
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
const NOT_FOUND = { message: "Employee not found." };
const BOARD = {
  message: "Board members' requests are decided by the President.",
};

const URL = "/api/approvers";
const linksUrl = (who) => `${URL}/${who.id}`;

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
  };
};
const NO_LINKS = { approverId: null, relieverId: null };

const logEntries = async () =>
  (await ActivityLog.find({}).sort({ at: 1 }).lean()).map((entry) => ({
    action: entry.action,
    actorId: String(entry.actorId),
    targetName: entry.targetName,
    changed: entry.changed,
    note: entry.note,
  }));

const rowOf = (body, who) => body.rows.find((row) => row.userId === who.id);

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

  it("each row: links, fixed and ownRecord; no stand-in or filing chain (R3b, decided w)", async () => {
    // A stand-in stored before R3b stays unread
    await Settings.collection.updateOne(
      { userId: new mongoose.Types.ObjectId(db.rowena.id) },
      {
        $set: {
          "general.jobDescription.standIn": {
            userId: new mongoose.Types.ObjectId(db.oscar.id),
            from: new Date("2026-12-07T00:00:00Z"),
            to: new Date("2099-12-31T00:00:00Z"),
          },
        },
      },
    );
    const { body } = await call("get", URL, rhea);
    expect(rowOf(body, db.rowena)).toEqual({
      userId: db.rowena.id,
      name: "Rowena Aquino",
      employeeId: db.rowena.employeeId,
      department: "Operations",
      position: "Foreman",
      approver: null,
      reliever: null,
      fixed: null,
      ownRecord: false,
    });
    expect(
      [db.gregorio, db.celia, db.clara, db.ramon, db.maricel, db.angelica].map(
        (who) => rowOf(body, who).fixed,
      ),
    ).toEqual(["president", "vice-president", "board", "head", "head", null]);
    for (const row of body.rows) {
      expect(row).not.toHaveProperty("chain");
      expect(row).not.toHaveProperty("standIn");
    }
    expect(Object.keys(body).sort()).toEqual(["candidates", "rows"]);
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
    expect(res.body.row).not.toHaveProperty("chain");
    expect(res.body.row).not.toHaveProperty("standIn");
    expect(await storedLinks(db.angelica)).toEqual({
      approverId: db.paolo.id,
      relieverId: db.paolo.id,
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

  it("a stored approver or default reliever who resigned shows as not active (R4 decision 4)", async () => {
    await put(db.angelica, { approverId: db.paolo.id, relieverId: db.paolo.id });
    await User.updateOne({ _id: db.paolo.id }, { $set: { status: "Resigned" } });
    const { body } = await call("get", URL, rhea);
    const row = rowOf(body, db.angelica);
    const resigned = {
      userId: db.paolo.id,
      name: "Paolo Garcia",
      employeeId: db.paolo.employeeId,
      active: false,
    };
    expect([row.approver, row.reliever]).toEqual([resigned, resigned]);
    // Nothing is cleared by itself
    expect(await storedLinks(db.angelica)).toEqual({
      approverId: db.paolo.id,
      relieverId: db.paolo.id,
    });
  });
});

describe("R3b: the stand-in routes are gone", () => {
  it("GET /api/approvers/stand-ins and PUT /api/approvers/:userId/stand-in answer 404 for everyone, and save and log nothing", async () => {
    for (const who of [boss, rhea, db.ramon, db.maricel, noTick]) {
      const list = await call("get", `${URL}/stand-ins`, who);
      expect([who.id, list.status]).toEqual([who.id, 404]);
      const set = await call("put", `${URL}/${db.rowena.id}/stand-in`, who, {
        userId: db.oscar.id,
        from: "2026-12-07",
        to: "2099-12-31",
      });
      expect([who.id, set.status]).toEqual([who.id, 404]);
      const clear = await call("put", `${URL}/${db.rowena.id}/stand-in`, who, {
        userId: null,
      });
      expect([who.id, clear.status]).toEqual([who.id, 404]);
    }
    expect(await jobOf(db.rowena)).not.toHaveProperty("standIn");
    expect(await storedLinks(db.rowena)).toEqual(NO_LINKS);
    expect(await logEntries()).toEqual([]);
  });
});
