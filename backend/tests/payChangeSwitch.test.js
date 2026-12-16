// The pay change switch-over (C7; brief of 2026-12-15, section 3). C7a closes Edit
// Employee: PUT /api/employee/edit-employee-via-admin/:id never saves a basic pay, never
// clears "Pay needs an update" and never writes a pay history record. The only way in is
// a pay change request (routes/payChanges.js).
// - SW1: a basic pay that differs from the saved one is refused (400), in one of two
//   wordings; nothing of that edit is saved
// - SW2: the same amount, in any spelling, is ignored; the other fields save
// - SW3: a blank pay: FP1's refusal for a pay on record; ignored otherwise, and the
//   stored figure is not overwritten
// - SW4: Edit Employee never clears "Pay needs an update"; only a final approval does
// - SW5: Edit Employee writes no pay history record; payChangesToRecord is gone
// - SW6: where the refusal sits among the others
// - SW7: a refused edit writes no activity log entry; no entry lists "basic pay"
// - SW9: isPayChanged and normalisePay are gone from the screens
// - SW10: sign-up and approve sign-up are unchanged
// (SW8, the 13th month note, is thirteenthMonthScreen.test.js.) The worked examples are
// the brief's section 4: Angelica Ramos and Liza Fernandez, on Wed Dec 16, 2026.
jest.mock("../utils/nodemailer", () => jest.fn().mockResolvedValue());

// "Today" is the day of the worked examples. Only manilaToday() is replaced.
jest.mock("../utils/leaveCredits", () => ({
  ...jest.requireActual("../utils/leaveCredits"),
  manilaToday: jest.fn(() => "2026-12-16"),
}));

const fs = require("fs");
const path = require("path");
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
const basicPayHistory = require("../utils/basicPayHistory");
const { MESSAGES, editPayRefusal } = require("../utils/payChange");

const CHANGE_HERE =
  "Basic pay can't be changed here. Use Change basic pay, which sends the change for approval.";
const SET_HERE =
  "Basic pay can't be set here. Use Set basic pay, which sends it for approval.";
const ON_RECORD = "A basic pay on record can't be removed. Send a pay change instead.";
const BAD_AMOUNT = "Basic pay must be an amount of 0 or more.";
const UPDATED = "Employee updated successfully";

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

// An account, signed in. insertMany skips the password hashing: nobody signs in with it.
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

// An Employee account with its employee record and job details
const employee = async (
  username,
  fullName,
  employeeId,
  department,
  position,
  job = {},
  status = "Active",
) => {
  const [firstName, lastName] = fullName.split(" ");
  const who = await account({ username, role: "Employee", status });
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
        startDate: day("2025-01-06"),
        basicPay: 30000,
        ...job,
      },
    },
  });
  return { ...who, name: fullName, employeeId };
};

const call = (method, url, who, body) => {
  let req = request(app)[method](url);
  if (who) req = req.set({ Authorization: `Bearer ${who.token}` });
  return body === undefined ? req : req.send(body);
};

const edit = (who, body, by = boss) =>
  call("put", `/api/employee/edit-employee-via-admin/${who.id}`, by, body);
const refused = (res) => [res.status, res.body.message];

const jobOf = async (who) =>
  (await Settings.findOne({ userId: who.id }).lean()).general.jobDescription;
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

// Everything an edit can change for one person: the account, the employee record and
// the job details
const recordOf = async (who) => {
  const [user, person, job] = await Promise.all([
    User.findById(who.id).lean(),
    Employee.findOne({ userId: who.id }).lean(),
    jobOf(who),
  ]);
  return {
    username: user.username,
    email: user.email,
    password: user.password,
    mustChangePassword: user.mustChangePassword,
    firstName: person.firstName,
    contactNumber: person.contactNumber,
    job,
  };
};

// The pay history as [amount, "YYYY-MM-DD", source], oldest first
const historyOf = async (who) =>
  (await BasicPayChange.find({ userId: who.id }).sort({ effectiveFrom: 1 }).lean()).map(
    (entry) => [entry.amount, entry.effectiveFrom.toISOString().slice(0, 10), entry.source],
  );

// Nothing was written beside the people's own records: no pay history record, no pay
// change request and no activity log entry
const expectNothingWritten = async () => {
  expect(await BasicPayChange.countDocuments()).toBe(0);
  expect(await PayChangeRequest.countDocuments()).toBe(0);
  expect(await ActivityLog.countDocuments()).toBe(0);
};

const total2026 = async (who) => {
  const res = await call("get", `/api/thirteenth-month/${who.id}?year=2026`, boss);
  expect(res.status).toBe(200);
  return res.body.row.total;
};

// ---- The pure rule ----

describe("editPayRefusal (utils/payChange.js)", () => {
  const angelica = { basicPay: 22000 };
  const signUp = { basicPay: 0, payNotSet: true };
  const refusal = (error) => ({ status: 400, error });

  it("SW1: an amount that differs from the saved pay is refused (400), worded by whether the person has a pay", () => {
    for (const sent of [24000, "24000", "24000.50", 21999.99, 0, "0"]) {
      expect(editPayRefusal(sent, angelica)).toEqual(refusal(CHANGE_HERE));
    }
    // A real pay of 0 is a pay too
    expect(editPayRefusal(5, { basicPay: 0, payNotSet: false })).toEqual(
      refusal(CHANGE_HERE),
    );

    // None yet: no pay at all, or a sign-up's starting 0 ("Pay needs an update")
    expect(editPayRefusal(20000, signUp)).toEqual(refusal(SET_HERE));
    for (const savedJob of [{}, undefined, { basicPay: null }]) {
      expect(editPayRefusal(20000, savedJob)).toEqual(refusal(SET_HERE));
      expect(editPayRefusal(0, savedJob)).toEqual(refusal(SET_HERE));
    }
  });

  it("SW1: an amount is never rounded into the saved one", () => {
    expect(editPayRefusal(22000.004, angelica)).toEqual(refusal(CHANGE_HERE));
    expect(editPayRefusal("22000.004", angelica)).toEqual(refusal(CHANGE_HERE));
  });

  it("SW2: the saved amount is not refused, as a number or as its digits", () => {
    for (const sent of [22000, "22000", "22000.00", " 22000 ", 22000.0]) {
      expect(editPayRefusal(sent, angelica)).toBeNull();
    }
    expect(editPayRefusal(0, { basicPay: 0, payNotSet: false })).toBeNull();
    // A sign-up's starting 0 sent back is the same amount too (SW4 keeps its badge)
    expect(editPayRefusal(0, signUp)).toBeNull();
    expect(editPayRefusal("0.00", signUp)).toBeNull();
  });

  it("SW3: a blank pay, or none sent, is not refused here (FP1 answers a blank one on record)", () => {
    for (const sent of [undefined, null, "", "   "]) {
      for (const savedJob of [angelica, signUp, {}, undefined]) {
        expect(editPayRefusal(sent, savedJob)).toBeNull();
      }
    }
  });

  it("the two sentences are the brief's, and carry no amount", () => {
    expect(MESSAGES.editChangesPay).toBe(CHANGE_HERE);
    expect(MESSAGES.editSetsPay).toBe(SET_HERE);
    for (const text of [MESSAGES.editChangesPay, MESSAGES.editSetsPay]) {
      expect(text).not.toMatch(/₱|\d/);
    }
  });
});

// ---- SW5 and SW9: what no longer exists ----

const read = (file) => fs.readFileSync(file, "utf8");
// Every file under a folder, as full paths
const filesUnder = (folder) =>
  fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(folder, entry.name);
    return entry.isDirectory() ? filesUnder(full) : [full];
  });
const CODE_FILE = /\.(js|jsx|ts|tsx|css|json|html)$/;
const namedIn = (folder, name) =>
  filesUnder(folder)
    .filter((file) => CODE_FILE.test(file) && read(file).includes(name))
    .map((file) => path.relative(folder, file));

describe("what the switch removed", () => {
  const BACKEND = path.join(__dirname, "..");
  const FRONTEND_SRC = path.join(__dirname, "../../frontend/src");

  it("SW5: payChangesToRecord no longer exists, and no route, util, scheduler or script names it", () => {
    expect(basicPayHistory).not.toHaveProperty("payChangesToRecord");
    for (const folder of ["routes", "utils", "schedulers", "scripts", "middleware"]) {
      expect(namedIn(path.join(BACKEND, folder), "payChangesToRecord")).toEqual([]);
    }
  });

  it("SW5: the Employees routes no longer reach the pay history at all", () => {
    const routes = read(path.join(BACKEND, "routes/employee.js"));
    expect(routes).not.toContain("BasicPayChange");
    expect(routes).not.toContain("basicPayHistory");
  });

  it("SW9: isPayChanged and normalisePay are gone from frontend/src/utils/payVisibility.js", () => {
    const helper = read(path.join(FRONTEND_SRC, "utils/payVisibility.js"));
    expect(helper).not.toContain("isPayChanged");
    expect(helper).not.toContain("normalisePay");
  });

  it("SW9: no file under frontend/src names either", () => {
    expect(namedIn(FRONTEND_SRC, "isPayChanged")).toEqual([]);
    expect(namedIn(FRONTEND_SRC, "normalisePay")).toEqual([]);
  });
});

// ---- Through the routes ----

describe("through the routes", () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    await PayChangeRequest.init();
    await BasicPayChange.init();
  });

  beforeEach(async () => {
    boss = await account({ username: "admin", role: "Super Admin" });
    db.gregorio = await employee("gesguerra", "Gregorio Esguerra", "AC-001", "Board", "President");
    db.celia = await employee("cnavarro", "Celia Navarro", "AC-002", "Board", "Vice President");
    db.maricel = await employee("msantos", "Maricel Santos", "AC-003", "HR", "HR Head");
    // The brief's two people: a regular employee, and one who resigned mid cut-off
    db.angelica = await employee("aramos", "Angelica Ramos", "AC-008", "HR", "HR Staff", {
      employmentType: "Regular",
      startDate: day("2025-09-01"),
      regularizationDate: day("2026-03-01"),
      basicPay: 22000,
    });
    db.liza = await employee(
      "lfernandez",
      "Liza Fernandez",
      "AC-013",
      "HR",
      "HR Staff",
      { startDate: day("2026-06-01"), resignationDate: day("2026-10-16"), basicPay: 18000 },
      "Resigned",
    );
    db.carlo = await employee("cmercado", "Carlo Mercado", "AC-012", "Procurement", "Procurement Staff", {
      startDate: day("2026-08-03"),
      basicPay: 24000,
    });
    // No pay yet: Sol signed up (the starting 0, "Pay needs an update"); Quin has none
    db.sol = await employee("sreyes", "Sol Reyes", "AC-014", "HR", "HR Staff", {
      startDate: day("2026-11-16"),
      basicPay: 0,
      payNotSet: true,
    });
    db.quin = await employee("qnew", "Quin New", "AC-015", "HR", "HR Staff", {
      startDate: day("2026-11-16"),
      basicPay: null,
    });
    // Rhea Cruz: an Admin with the Employees tick; Carlo is not on her pay list
    rhea = await account({
      username: "hr.rhea",
      role: "Admin",
      firstName: "Rhea",
      lastName: "Cruz",
      pageAccess: ["employees"],
      payAccess: [db.angelica.id, db.liza.id, db.sol.id, db.quin.id],
    });
    await Dropdown.create({
      designations: ["Head Office", "Site"],
      departments: ["HR", "Procurement", "Board"],
      employmentTypes: ["Regular", "Probationary"],
      departmentHeads: { HR: db.maricel.id },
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

  describe("SW1: a different basic pay is refused", () => {
    it("SW1: Angelica Ramos, 24,000 sent to Edit: refused; her pay, her history and her 13th month stay (worked example)", async () => {
      const before = await recordOf(db.angelica);
      expect(await total2026(db.angelica)).toBe(22000);

      const res = await edit(db.angelica, { basicPay: 24000 });

      expect(refused(res)).toEqual([400, CHANGE_HERE]);
      expect(res.body).toEqual({ message: CHANGE_HERE });
      expect(await recordOf(db.angelica)).toEqual(before);
      expect((await jobOf(db.angelica)).basicPay).toBe(22000);
      await expectNothingWritten();
      // Saved the old way it would have become 22,090.91
      expect(await total2026(db.angelica)).toBe(22000);
    });

    it("SW1: Liza Fernandez (resigned, last day Oct 16), 19,200: refused the same way; her 13th month stays 6,875.00", async () => {
      const before = await recordOf(db.liza);
      expect(await total2026(db.liza)).toBe(6875);

      for (const by of [boss, rhea]) {
        expect(refused(await edit(db.liza, { basicPay: 19200 }, by))).toEqual([
          400,
          CHANGE_HERE,
        ]);
      }

      expect(await recordOf(db.liza)).toEqual(before);
      expect((await jobOf(db.liza)).basicPay).toBe(18000);
      await expectNothingWritten();
      expect(await total2026(db.liza)).toBe(6875);
    });

    it.each([24000, "24000", "24000.50", 21999.99, "22000.004", 0, "0"])(
      "SW1: %p for someone on 22,000 is refused, and nothing sent with it is saved",
      async (basicPay) => {
        const before = await recordOf(db.angelica);

        for (const by of [boss, rhea]) {
          const res = await edit(
            db.angelica,
            {
              basicPay,
              firstName: "Changed",
              username: "renamed",
              email: "renamed@example.com",
              contactNumber: "09175550101",
              password: "NewSecret99",
              designation: "Site",
              position: "HR Officer",
              startDate: "2025-10-01",
              timeIn: "09:00",
            },
            by,
          );
          expect(refused(res)).toEqual([400, CHANGE_HERE]);
        }

        expect(await recordOf(db.angelica)).toEqual(before);
        await expectNothingWritten();
      },
    );

    it("SW1: someone with no pay yet gets \"can't be set here\", and nothing is saved", async () => {
      const before = [await recordOf(db.sol), await recordOf(db.quin)];

      for (const by of [boss, rhea]) {
        for (const [who, basicPay] of [
          [db.sol, 20000],
          [db.sol, "20000.00"],
          [db.quin, 20000],
          // No pay at all is not a pay of 0
          [db.quin, 0],
        ]) {
          const res = await edit(who, { basicPay, designation: "Site" }, by);
          expect(refused(res)).toEqual([400, SET_HERE]);
        }
      }

      expect([await recordOf(db.sol), await recordOf(db.quin)]).toEqual(before);
      expect(await jobOf(db.sol)).toMatchObject({ basicPay: 0, payNotSet: true });
      expect((await jobOf(db.quin)).basicPay).toBeNull();
      await expectNothingWritten();
    });
  });

  describe("SW2: the same amount is ignored", () => {
    it.each([22000, "22000", "22000.00", " 22000 "])(
      "SW2: %p for someone on 22,000 is ignored: the other fields save; the pay, the badge and the history stay",
      async (basicPay) => {
        const before = await jobOf(db.angelica);

        const res = await edit(db.angelica, { basicPay, designation: "Site" });

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ message: UPDATED });
        expect(await jobOf(db.angelica)).toEqual({ ...before, designation: "Site" });
        expect((await jobOf(db.angelica)).basicPay).toBe(22000);
        expect(await BasicPayChange.countDocuments()).toBe(0);
        expect(await PayChangeRequest.countDocuments()).toBe(0);
      },
    );

    it("SW2: the same for an Admin with the person on its pay list, a resigned employee, and a real pay of 0", async () => {
      const lizaBefore = await jobOf(db.liza);
      const byRhea = await edit(db.liza, { basicPay: "18000.00", designation: "Site" }, rhea);
      expect(byRhea.status).toBe(200);
      expect(await jobOf(db.liza)).toEqual({ ...lizaBefore, designation: "Site" });

      await setJob(db.carlo, { basicPay: 0, payNotSet: false });
      const carloBefore = await jobOf(db.carlo);
      for (const basicPay of [0, "0", "0.00"]) {
        expect((await edit(db.carlo, { basicPay, position: "Buyer" })).status).toBe(200);
      }
      expect(await jobOf(db.carlo)).toEqual({ ...carloBefore, position: "Buyer" });
      expect(await BasicPayChange.countDocuments()).toBe(0);
    });
  });

  describe("SW3: a blank basic pay", () => {
    it("SW3: for a pay on record it is FP1's refusal, and nothing of that edit is saved", async () => {
      const before = await recordOf(db.angelica);

      for (const basicPay of ["", null]) {
        for (const by of [boss, rhea]) {
          const res = await edit(db.angelica, { basicPay, designation: "Site" }, by);
          expect(refused(res)).toEqual([400, ON_RECORD]);
        }
      }

      expect(await recordOf(db.angelica)).toEqual(before);
      await expectNothingWritten();
    });

    it.each([[""], [null]])(
      "SW3: %p for someone with no pay yet is ignored, and the stored figure is not overwritten (a sign-up's 0 stays 0)",
      async (basicPay) => {
        const [solBefore, quinBefore] = [await jobOf(db.sol), await jobOf(db.quin)];

        expect((await edit(db.sol, { basicPay, designation: "Site" })).status).toBe(200);
        expect((await edit(db.quin, { basicPay, designation: "Site" }, rhea)).status).toBe(200);

        expect(await jobOf(db.sol)).toEqual({ ...solBefore, designation: "Site" });
        expect(await jobOf(db.sol)).toMatchObject({ basicPay: 0, payNotSet: true });
        expect(await jobOf(db.quin)).toEqual({ ...quinBefore, designation: "Site" });
        expect((await jobOf(db.quin)).basicPay).toBeNull();
        expect(await BasicPayChange.countDocuments()).toBe(0);
      },
    );

    it("SW3: a pay of spaces only is ignored too, and never becomes a saved 0", async () => {
      const [angelicaBefore, solBefore] = [await jobOf(db.angelica), await jobOf(db.sol)];

      expect((await edit(db.angelica, { basicPay: "   ", designation: "Site" })).status).toBe(200);
      expect((await edit(db.sol, { basicPay: "   ", designation: "Site" })).status).toBe(200);

      expect(await jobOf(db.angelica)).toEqual({ ...angelicaBefore, designation: "Site" });
      expect((await jobOf(db.angelica)).basicPay).toBe(22000);
      expect(await jobOf(db.sol)).toEqual({ ...solBefore, designation: "Site" });
      expect(await BasicPayChange.countDocuments()).toBe(0);
    });
  });

  describe("SW4: Edit Employee never clears \"Pay needs an update\"", () => {
    const shownTo = async (who, by) => {
      const res = await call("get", "/api/employee/employees", by);
      expect(res.status).toBe(200);
      return res.body.find((row) => row.employeeId === who.employeeId).jobDescription;
    };

    it("SW4: not the starting 0 sent back, a blank pay, another field, or a refused pay", async () => {
      for (const by of [boss, rhea]) {
        for (const [body, status] of [
          [{ basicPay: 0 }, 200],
          [{ basicPay: "0" }, 200],
          [{ basicPay: "" }, 200],
          [{ basicPay: null, contactNumber: "09175550101" }, 200],
          [{ designation: "Site", employmentType: "Probationary" }, 200],
          [{ basicPay: 20000 }, 400],
          [{ basicPay: -5 }, 400],
        ]) {
          const res = await edit(db.sol, body, by);
          expect([body, res.status]).toEqual([body, status]);
          expect(await jobOf(db.sol)).toMatchObject({ basicPay: 0, payNotSet: true });
        }
        // The list still shows the badge to whoever may see the pay
        expect(await shownTo(db.sol, by)).toMatchObject({ basicPay: 0, payNotSet: true });
      }
      expect(await BasicPayChange.countDocuments()).toBe(0);
      expect(await PayChangeRequest.countDocuments()).toBe(0);
    });

    it("SW4 (N10): only the final approval of a first pay clears it", async () => {
      const sent = await call("post", "/api/pay-changes", boss, {
        userId: db.sol.id,
        amount: 20000,
        reason: "Hired",
      });
      expect(sent.status).toBe(201);

      let view = sent.body.request;
      for (const approver of [db.maricel, db.celia, db.gregorio]) {
        // Still on the badge before each approval, and an edit in between changes nothing
        expect((await edit(db.sol, { basicPay: 0, designation: "Site" })).status).toBe(200);
        expect(await jobOf(db.sol)).toMatchObject({ basicPay: 0, payNotSet: true });
        const res = await call("patch", `/api/pay-changes/${view._id}/approve`, approver, {
          round: view.round,
          step: view.step,
        });
        expect(res.status).toBe(200);
        view = res.body.request;
      }

      expect(view.status).toBe("Approved");
      expect(await jobOf(db.sol)).toMatchObject({ basicPay: 20000, payNotSet: false });
      expect(await historyOf(db.sol)).toEqual([[20000, "2026-11-16", "Approved"]]);
      expect(await shownTo(db.sol, boss)).not.toHaveProperty("payNotSet");
    });
  });

  describe("SW5: Edit Employee writes no pay history record", () => {
    it("SW5: none from a refused pay, the same pay, a blank pay or another field, for anyone", async () => {
      const tries = [
        [db.angelica, { basicPay: 24000 }, 400],
        [db.angelica, { basicPay: 22000, designation: "Site" }, 200],
        [db.angelica, { basicPay: "" }, 400],
        [db.angelica, { position: "HR Officer" }, 200],
        [db.liza, { basicPay: 19200 }, 400],
        [db.sol, { basicPay: 18000 }, 400],
        [db.sol, { basicPay: 0 }, 200],
        [db.sol, { basicPay: "" }, 200],
        [db.quin, { basicPay: 18000 }, 400],
        [db.quin, { startDate: "2026-11-17" }, 200],
      ];
      for (const by of [boss, rhea]) {
        for (const [who, body, status] of tries) {
          const res = await edit(who, body, by);
          expect([who.name, body, res.status]).toEqual([who.name, body, status]);
        }
      }
      expect(await BasicPayChange.countDocuments()).toBe(0);
    });

    it("SW5: the records already there are left as they are", async () => {
      await BasicPayChange.insertMany([
        { userId: db.angelica.id, amount: 22000, effectiveFrom: day("2025-09-01"), source: "Baseline" },
        { userId: db.angelica.id, amount: 24000, effectiveFrom: day("2027-01-04"), source: "Approved" },
      ]);
      const before = await BasicPayChange.find().sort({ effectiveFrom: 1 }).lean();

      expect(refused(await edit(db.angelica, { basicPay: 24000 }))).toEqual([400, CHANGE_HERE]);
      expect((await edit(db.angelica, { basicPay: 22000, designation: "Site" })).status).toBe(200);
      expect((await edit(db.angelica, { startDate: "2025-09-02" })).status).toBe(200);

      expect(await BasicPayChange.find().sort({ effectiveFrom: 1 }).lean()).toEqual(before);
      expect((await jobOf(db.angelica)).basicPay).toBe(22000);
    });
  });

  describe("SW6: where the refusal sits among the others", () => {
    const DENIED = {
      message: "You do not have access to this page",
      code: "PAGE_ACCESS_DENIED",
    };
    const OWN_RECORD = {
      message: "You can't act on your own employee record.",
      code: "OWN_EMPLOYEE_RECORD",
    };
    const NOT_SHARED = {
      message: "This employee's pay is not shared with you.",
      code: "PAY_NOT_SHARED",
    };
    const PAY = { basicPay: 24000 };

    it("SW6: the page tick, the own-record check and \"not shared with you\" answer first", async () => {
      const before = await recordOf(db.angelica);
      const noTick = await account({
        username: "no.tick",
        role: "Admin",
        pageAccess: [],
        payAccess: [db.angelica.id],
      });
      const linked = await account({
        username: "hr.linked",
        role: "Admin",
        pageAccess: ["employees"],
        payAccess: [db.angelica.id],
        linkedEmployeeId: db.angelica.user._id,
      });

      const page = await edit(db.angelica, PAY, noTick);
      expect([page.status, page.body]).toEqual([403, DENIED]);
      const own = await edit(db.angelica, PAY, linked);
      expect([own.status, own.body]).toEqual([403, OWN_RECORD]);
      // Carlo is not on Rhea's pay list: she is not told whether the amount differs
      for (const basicPay of [30000, 24000, "24000"]) {
        const hidden = await edit(db.carlo, { basicPay, designation: "Site" }, rhea);
        expect([hidden.status, hidden.body]).toEqual([403, NOT_SHARED]);
      }

      expect(await recordOf(db.angelica)).toEqual(before);
      expect((await jobOf(db.carlo)).designation).toBe("Head Office");
      await expectNothingWritten();
    });

    it("SW6: a bad amount answers before it, with Edit's own message (planner f)", async () => {
      for (const [who, by] of [
        [db.angelica, boss],
        [db.angelica, rhea],
        [db.sol, boss],
      ]) {
        for (const basicPay of [-5, "abc"]) {
          const res = await edit(who, { basicPay, designation: "Site" }, by);
          expect(refused(res)).toEqual([400, BAD_AMOUNT]);
        }
      }
      await expectNothingWritten();
    });

    it("SW6: it answers before the password rule, a taken username, a second President and a pay change lock", async () => {
      // An open pay change locks Angelica's department (rule 21)
      const open = await call("post", "/api/pay-changes", boss, {
        userId: db.angelica.id,
        amount: 24000,
        effectiveFrom: "2026-10-12",
        reason: "Review",
      });
      expect(open.status).toBe(201);
      const before = await recordOf(db.angelica);

      // Each body alone trips its own rule
      const others = [
        [{ password: "x" }, 400, "Password must be at least 8 characters."],
        [{ username: "cmercado" }, 400, "Username is already taken."],
        [
          { position: "President" },
          409,
          "Gregorio Esguerra is already the President. Change their position first.",
        ],
        [
          { department: "Procurement" },
          409,
          "Angelica Ramos's department can't change while a pay change is open. Wait for it to be decided, or cancel it.",
        ],
      ];
      for (const [body, status, message] of others) {
        expect(refused(await edit(db.angelica, body))).toEqual([status, message]);
      }

      // With a different pay the new refusal answers first, alone and all together
      const together = Object.assign({}, ...others.map(([body]) => body));
      for (const body of [...others.map(([one]) => one), together]) {
        for (const by of [boss, rhea]) {
          const res = await edit(db.angelica, { ...body, ...PAY }, by);
          expect(refused(res)).toEqual([400, CHANGE_HERE]);
        }
      }

      expect(await recordOf(db.angelica)).toEqual(before);
      expect(await BasicPayChange.countDocuments()).toBe(0);
      expect(await ActivityLog.countDocuments({ action: "employee.edit" })).toBe(0);
    });

    it("SW6: an Employee can't call Edit at all, with or without a pay", async () => {
      const before = await recordOf(db.angelica);

      for (const who of [db.angelica, db.maricel]) {
        for (const body of [PAY, { basicPay: 22000 }, { designation: "Site" }]) {
          const res = await edit(db.angelica, body, who);
          expect(refused(res)).toEqual([403, "Admin access required"]);
        }
      }
      expect((await edit(db.angelica, PAY, null)).status).toBe(401);

      expect(await recordOf(db.angelica)).toEqual(before);
      await expectNothingWritten();
    });
  });

  describe("SW7: the activity log", () => {
    const entries = () => ActivityLog.find().sort({ at: 1, _id: 1 }).lean();

    it("SW7: a pay sent to Edit is refused and writes nothing", async () => {
      for (const [who, body] of [
        [db.angelica, { basicPay: 24000, designation: "Site" }],
        [db.angelica, { basicPay: "", designation: "Site" }],
        [db.liza, { basicPay: 19200 }],
        [db.sol, { basicPay: 20000 }],
      ]) {
        for (const by of [boss, rhea]) {
          expect((await edit(who, body, by)).status).toBe(400);
        }
      }
      expect(await entries()).toEqual([]);
    });

    it("SW7: no Edit entry lists \"basic pay\" any more, and none holds an amount", async () => {
      // The same pay with another field; a blank pay on a sign-up's 0 (it used to empty
      // the figure, which the log listed); a start date
      for (const [who, body] of [
        [db.angelica, { basicPay: "22000.00", designation: "Site" }],
        [db.sol, { basicPay: "", designation: "Site" }],
        [db.sol, { basicPay: 0, position: "HR Officer" }],
        [db.quin, { basicPay: null, startDate: "2026-11-17" }],
      ]) {
        expect((await edit(who, body)).status).toBe(200);
      }

      const written = await entries();
      expect(written.map((entry) => [entry.action, entry.targetName, entry.changed])).toEqual([
        ["employee.edit", "Angelica Ramos (AC-008)", ["designation"]],
        ["employee.edit", "Sol Reyes (AC-014)", ["designation"]],
        ["employee.edit", "Sol Reyes (AC-014)", ["position"]],
        ["employee.edit", "Quin New (AC-015)", ["start date"]],
      ]);
      for (const entry of written) {
        expect(entry.changed).not.toContain("basic pay");
        const { actorName, targetName, changed, note } = entry;
        expect(JSON.stringify({ actorName, targetName, changed, note })).not.toMatch(
          /22000|22,000/,
        );
      }
    });
  });

  describe("SW10: sign-up and approve sign-up are unchanged", () => {
    const signup = () =>
      request(app).post("/api/auth/signup").send({
        firstName: "Nina",
        lastName: "Lopez",
        email: "nlopez@example.com",
        username: "nlopez",
        password: "Password123!",
        gender: "Female",
      });
    const nina = async () => {
      const user = await User.findOne({ username: "nlopez" }).lean();
      return { id: String(user._id), status: user.status };
    };

    it("SW10: a sign-up starts on 0 with \"Pay needs an update\": no request and no history record", async () => {
      const res = await signup();

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        message: "User created successfully",
        email: "nlopez@example.com",
        signupToken: expect.any(String),
      });
      const who = await nina();
      expect(who.status).toBe("Pending");
      expect(await jobOf(who)).toMatchObject({ basicPay: 0, payNotSet: true });
      expect(await BasicPayChange.countDocuments()).toBe(0);
      expect(await PayChangeRequest.countDocuments()).toBe(0);
    });

    it("SW10: approving the sign-up changes the status only: still the starting 0, no request, no history record", async () => {
      await signup();
      const who = await nina();
      const before = await jobOf(who);

      for (const [by, status] of [
        [db.angelica, 403],
        [rhea, 200],
      ]) {
        const res = await call("put", `/api/auth/users/${who.id}/status`, by);
        expect(res.status).toBe(status);
      }

      expect((await nina()).status).toBe("Active");
      expect(await jobOf(who)).toEqual(before);
      expect(await jobOf(who)).toMatchObject({ basicPay: 0, payNotSet: true });
      expect(await BasicPayChange.countDocuments()).toBe(0);
      expect(await PayChangeRequest.countDocuments()).toBe(0);
      // The approving Admin's pay list is not touched either
      expect((await User.findById(rhea.id).lean()).payAccess.map(String)).toEqual([
        db.angelica.id,
        db.liza.id,
        db.sol.id,
        db.quin.id,
      ]);
    });
  });
});
