// The pay change switch-over (C7; brief of 2026-12-15, section 3). C7a closes Edit
// Employee: PUT /api/employee/edit-employee-via-admin/:id never saves a basic pay, never
// clears "Pay needs an update" and never writes a pay history record. The only way in is
// a pay change request (routes/payChanges.js).
// - SW1: a basic pay that differs from the saved one is refused (400), in one of two
//   wordings; nothing of that edit is saved
// - SW2: the same amount, in any spelling, is ignored; the other fields save
// - SW3: a blank pay: FP1's refusal for a pay on record; ignored otherwise, and the
//   stored figure is not overwritten. Since the Friday batch G3 (Dec 18, decision 8) a
//   pay of only spaces or tabs is blank too (it was read as 0 and ignored)
// - SW4: Edit Employee never clears "Pay needs an update"; only a final approval does
// - SW5: Edit Employee writes no pay history record; payChangesToRecord is gone
// - SW6: where the refusal sits among the others
// - SW7: a refused edit writes no activity log entry; no entry lists "basic pay"
// - SW9: isPayChanged and normalisePay are gone from the screens
// - SW10: sign-up and approve sign-up are unchanged
// (SW8, the 13th month note, is thirteenthMonthScreen.test.js.) The worked examples are
// the brief's section 4: Angelica Ramos and Liza Fernandez, on Wed Dec 16, 2026.
//
// C7b closes Add Employee: POST /api/employee/add-employee-via-admin saves no basic pay
// and sends the typed one as a first-pay request (utils/payChangeRecords.js sendFirstPay).
// - AE1: 0, a negative, text and more than 2 decimals are refused with the amount
//   message; a blank one with "Basic pay is required."; nothing is created
// - AE2: the account has no basic pay and "Pay needs an update"
// - AE3: one first-pay request: the amount, from the start date, the fixed reason, the
//   adding account, the chain as it is for that person
// - AE4: the Employees tick is enough; AE5: the adding Admin's pay list gains the person
// - AE6: when it can't be sent the account still exists, with the reason (every one)
// - AE7: the reply, with no amount; AE8: the list and the profile
// - AE9: after the third approval; AE10: the 13th month (Nina Lopez, 1,325.76)
// - AE11: the activity log; AE12: the refusal order
// And the one-time script (scripts/migratePayHistory.js, utils/basicPayHistory.js
// payHistoryMigration), MG1 to MG7, on the test database only.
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
const thirteenthModule = require("../utils/thirteenthMonth");
const {
  MESSAGES,
  editPayRefusal,
  removesPayOnRecord,
  readAmount,
  isBlank,
} = require("../utils/payChange");
const {
  BASIC_PAY_REQUIRED,
  checkJobDetails,
  checkNewEmployeeJob,
} = require("../utils/jobDetails");
const {
  FIRST_PAY_REASON,
  FIRST_PAY_NOT_SAVED,
} = require("../utils/payChangeRecords");
const { migratePayHistory } = require("../scripts/migratePayHistory");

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

// ---- Friday batch G3: one reading of a basic pay (items 7 and 9) ----

describe("the basic pay reading shared by utils/jobDetails.js and utils/payChange.js", () => {
  const angelica = { basicPay: 22000 };
  const signUp = { basicPay: 0, payNotSet: true };

  it("item 7: a pay of only spaces or tabs is blank on Edit Employee, as \"\" is (null, not 0)", () => {
    for (const basicPay of ["", null, "   ", "\t", " \t "]) {
      expect(checkJobDetails({ basicPay })).toEqual({ fields: { basicPay: null } });
    }
    // So FP1 answers it for a pay on record, and lets it through for none yet
    const sent = checkJobDetails({ basicPay: "   " }).fields.basicPay;
    expect(removesPayOnRecord(sent, angelica)).toBe(true);
    for (const savedJob of [signUp, { basicPay: null }, {}]) {
      expect(removesPayOnRecord(sent, savedJob)).toBe(false);
    }
  });

  it("item 7: only the pay changes; a date of only spaces is still not a valid date, and a pay keeps its reading", () => {
    expect(checkJobDetails({ regularizationDate: "  " })).toEqual({
      error: "Date of regularization must be a valid date.",
    });
    expect(checkJobDetails({ basicPay: " 25000 " })).toEqual({ fields: { basicPay: 25000 } });
    expect(checkJobDetails({ basicPay: "0" })).toEqual({ fields: { basicPay: 0 } });
    expect(checkJobDetails({ basicPay: "abc" }).error).toMatch(/Basic pay/);
  });

  it("item 9: Add Employee reads its pay with payChange.js's readAmount and isBlank", () => {
    for (const basicPay of [20000, "20000", " 25000 ", "25000.50", 25000.55, "0.01"]) {
      expect(checkNewEmployeeJob({ basicPay }).amount).toBe(readAmount(basicPay));
    }
    for (const basicPay of [undefined, null, "", "   ", "\t"]) {
      expect(isBlank(basicPay)).toBe(true);
      expect(checkNewEmployeeJob({ basicPay })).toEqual({ error: BASIC_PAY_REQUIRED });
    }
    for (const basicPay of ["abc", "1e4", "25,000", "25000.555", 25000.555, 0, "-1"]) {
      expect(checkNewEmployeeJob({ basicPay })).toEqual({ error: MESSAGES.amount });
    }
  });

  it("item 9: jobDetails.js keeps no copy of the reading or the blank check", () => {
    const source = fs.readFileSync(path.join(__dirname, "../utils/jobDetails.js"), "utf8");
    expect(source).not.toContain("const readPay");
    expect(source).not.toContain("const isBlankPay");
    expect(source).not.toContain("\\.\\d{1,2}");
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

    // Friday batch G3, item 7 (decision 8, overrules C7a choice 5): a pay of only spaces
    // or tabs is blank, the same as "" (it used to be read as 0 and ignored)
    it.each([["   "], ["\t"], [" \t "]])(
      "SW3: a pay of %p for a pay on record is FP1's refusal, and nothing of that edit is saved",
      async (basicPay) => {
        const before = await recordOf(db.angelica);

        for (const by of [boss, rhea]) {
          const res = await edit(db.angelica, { basicPay, designation: "Site" }, by);
          expect(refused(res)).toEqual([400, ON_RECORD]);
        }

        expect(await recordOf(db.angelica)).toEqual(before);
        expect((await jobOf(db.angelica)).designation).not.toBe("Site");
        expect((await jobOf(db.angelica)).basicPay).toBe(22000);
        await expectNothingWritten();
      },
    );

    it.each([["   "], ["\t"]])(
      "SW3: a pay of %p for someone with no pay yet is still ignored: the other fields save, the pay and the badge stay",
      async (basicPay) => {
        const [solBefore, quinBefore] = [await jobOf(db.sol), await jobOf(db.quin)];

        expect((await edit(db.sol, { basicPay, designation: "Site" })).status).toBe(200);
        expect((await edit(db.quin, { basicPay, designation: "Site" }, rhea)).status).toBe(200);

        expect(await jobOf(db.sol)).toEqual({ ...solBefore, designation: "Site" });
        expect(await jobOf(db.sol)).toMatchObject({ basicPay: 0, payNotSet: true });
        expect(await jobOf(db.quin)).toEqual({ ...quinBefore, designation: "Site" });
        expect((await jobOf(db.quin)).basicPay).toBeNull();
        expect(await BasicPayChange.countDocuments()).toBe(0);
        expect(await PayChangeRequest.countDocuments()).toBe(0);
      },
    );

    it("SW3: an Admin who can't see the pay sends spaces: dropped as not sent, the edit saves (the hidden pay is not given away)", async () => {
      // Carlo (₱24,000) is not on Rhea's pay list
      const before = await jobOf(db.carlo);

      const res = await edit(db.carlo, { basicPay: "   ", designation: "Site" }, rhea);

      expect(res.status).toBe(200);
      expect(await jobOf(db.carlo)).toEqual({ ...before, designation: "Site" });
      expect((await jobOf(db.carlo)).basicPay).toBe(24000);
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

  // ---- C7b: Add Employee sends the first pay for approval ----

  describe("C7b: Add Employee", () => {
    const ADD = "/api/employee/add-employee-via-admin";
    const SENT = "Employee account created. The basic pay was sent for approval.";
    const NOT_SENT = "Employee account created. The basic pay was not sent for approval.";
    const AMOUNT = "Enter a basic pay of more than ₱0, with no more than 2 decimals.";
    const REQUIRED = "Basic pay is required.";
    const DENIED = {
      message: "You do not have access to this page",
      code: "PAGE_ACCESS_DENIED",
    };
    // Nina Lopez, the brief's worked example (Marketing, Probationary, starts Mon Dec 14)
    const NINA = {
      firstName: "Nina",
      lastName: "Lopez",
      employeeId: "AC-020",
      gender: "Female",
      email: "nlopez@example.com",
      username: "nlopez",
      password: "abcdefgh",
      designation: "Head Office",
      department: "Marketing",
      position: "Marketing Staff",
      employmentType: "Probationary",
      startDate: "2026-12-14",
      timeIn: "08:00",
      timeOut: "17:00",
      basicPay: 25000,
    };
    // A second person, for the tests that add two
    const OMAR = { username: "oreyes", email: "oreyes@example.com", employeeId: "AC-021" };

    const add = (body = {}, by = boss) => call("post", ADD, by, { ...NINA, ...body });
    const nina = async () => {
      const user = await User.findOne({ username: "nlopez" }).lean();
      return user ? { id: String(user._id), user, employeeId: "AC-020" } : null;
    };
    const payListOf = async (who) =>
      ((await User.findById(who.id).lean()).payAccess || []).map(String);
    const requestsOf = (who) => PayChangeRequest.find({ userId: who.id }).lean();
    const chainOf = (saved) =>
      saved.rounds[saved.rounds.length - 1].chain.map(({ stage, status }) => [stage, status]);

    // Nothing of the refused add exists: no account, record, settings, request, history
    // or log entry, and Rhea's pay list is as it was
    const expectNothingCreated = async (settingsBefore) => {
      expect(await nina()).toBeNull();
      expect(await Employee.findOne({ employeeId: "AC-020" })).toBeNull();
      expect(await Settings.countDocuments()).toBe(settingsBefore);
      await expectNothingWritten();
      expect(await payListOf(rhea)).toEqual([db.angelica.id, db.liza.id, db.sol.id, db.quin.id]);
    };

    // A reply that says the account exists and the pay went out, or did not and why
    const expectSent = (res) => {
      expect(res.status).toBe(201);
      expect(res.body.message).toBe(SENT);
      expect(res.body.payRequest).toEqual({ sent: true });
    };
    const expectNotSent = (res, reason) => {
      expect(res.status).toBe(201);
      expect(res.body.message).toBe(NOT_SENT);
      expect(res.body.payRequest).toEqual({ sent: false, reason });
    };

    // The step holders approve in turn, as the Approvals page sends it; answers the
    // last reply's request
    const approveBy = async (who, approvers) => {
      const [open] = await requestsOf(who);
      let view = { _id: String(open._id), round: open.rounds.length, step: open.step };
      for (const approver of approvers) {
        const res = await call("patch", `/api/pay-changes/${view._id}/approve`, approver, {
          round: view.round,
          step: view.step,
        });
        expect(res.status).toBe(200);
        view = res.body.request;
      }
      return view;
    };
    const THREE = () => [db.maricel, db.celia, db.gregorio];

    const listRow = async (who, by = boss) => {
      const res = await call("get", "/api/employee/employees", by);
      expect(res.status).toBe(200);
      return res.body.find((row) => row.employeeId === who.employeeId).jobDescription;
    };
    const profileJob = async (who, by = boss) => {
      const res = await call("get", `/api/employee/employees/${who.id}`, by);
      expect(res.status).toBe(200);
      return res.body.jobDescription;
    };
    const report2026 = async () => {
      const res = await call("get", "/api/thirteenth-month?year=2026", boss);
      expect(res.status).toBe(200);
      return res.body;
    };

    describe("AE1 and AE12: refusals, nothing created", () => {
      it.each([0, "0", "0.00", -1, "-5", "abc", "25000.555", 25000.555, "1e4"])(
        "AE1: %p is refused with the amount message, by the main account and an Admin",
        async (basicPay) => {
          const settingsBefore = await Settings.countDocuments();
          for (const by of [boss, rhea]) {
            expect(refused(await add({ basicPay }, by))).toEqual([400, AMOUNT]);
          }
          await expectNothingCreated(settingsBefore);
        },
      );

      it.each([undefined, null, "", "   "])(
        "AE1: a blank pay (%p) is refused with \"Basic pay is required.\"",
        async (basicPay) => {
          const settingsBefore = await Settings.countDocuments();
          for (const by of [boss, rhea]) {
            expect(refused(await add({ basicPay }, by))).toEqual([400, REQUIRED]);
          }
          await expectNothingCreated(settingsBefore);
        },
      );

      it("AE12: the refusal order: password, pay required, amount, job, taken, a second President", async () => {
        const settingsBefore = await Settings.countDocuments();
        // Every fault at once, then each one fixed in turn
        const steps = [
          [{}, 400, "Password must be at least 8 characters."],
          [{ password: "abcdefgh" }, 400, REQUIRED],
          [{ basicPay: 0 }, 400, AMOUNT],
          [{ basicPay: 25000 }, 400, "A regular employee needs a date of regularization."],
          [{ regularizationDate: "2027-06-14" }, 400, "Username is already taken."],
          [
            { username: "nlopez" },
            409,
            "Gregorio Esguerra is already the President. Change their position first.",
          ],
        ];
        let body = {
          password: "x",
          basicPay: "",
          employmentType: "Regular",
          username: "aramos",
          department: "Board",
          position: "President",
        };
        for (const [fix, status, message] of steps) {
          body = { ...body, ...fix };
          for (const by of [boss, rhea]) {
            expect(refused(await add(body, by))).toEqual([status, message]);
          }
        }
        await expectNothingCreated(settingsBefore);

        // With the last one fixed it goes through
        expectSent(await add({ ...body, position: "Board Secretary" }));
      });

      it("AE4 and AE12: an Employee, and an Admin without the Employees tick, can't add at all", async () => {
        const settingsBefore = await Settings.countDocuments();
        const payOnly = await account({
          username: "pay.only",
          role: "Admin",
          pageAccess: ["pay-changes"],
          payAccess: [],
        });

        const byPayOnly = await add({}, payOnly);
        expect([byPayOnly.status, byPayOnly.body]).toEqual([403, DENIED]);
        expect(refused(await add({}, db.maricel))).toEqual([403, "Admin access required"]);
        expect((await add({}, null)).status).toBe(401);

        await expectNothingCreated(settingsBefore);
      });
    });

    describe("AE2 to AE5: the account and its first-pay request", () => {
      it("AE2: the account is created with no basic pay and \"Pay needs an update\"; no history record", async () => {
        expectSent(await add());

        const who = await nina();
        expect(who.user).toMatchObject({ role: "Employee", status: "Active" });
        const job = await jobOf(who);
        expect(job.basicPay).toBeNull();
        expect(job.payNotSet).toBe(true);
        expect(job).toMatchObject({ department: "Marketing", position: "Marketing Staff" });
        expect(await BasicPayChange.countDocuments()).toBe(0);
      });

      it("AE3: one first-pay request: 25,000 from the start date, the fixed reason, sent by the main account, HR head > VP > President", async () => {
        expectSent(await add());

        const who = await nina();
        const saved = await requestsOf(who);
        expect(saved).toHaveLength(1);
        const [one] = saved;
        expect(one).toMatchObject({
          kind: "First",
          amount: 25000,
          previousAmount: null,
          reason: FIRST_PAY_REASON,
          status: "Pending",
          open: true,
          step: 1,
        });
        expect(FIRST_PAY_REASON).toBe("New employee: starting basic pay");
        expect(one.effectiveFrom.toISOString().slice(0, 10)).toBe("2026-12-14");
        expect(String(one.requestedBy)).toBe(boss.id);
        expect(one.rounds).toHaveLength(1);
        expect(String(one.rounds[0].startedBy)).toBe(boss.id);
        expect(one.rounds[0].reason).toBe(FIRST_PAY_REASON);
        expect(chainOf(one)).toEqual([
          ["HrHead", "Pending"],
          ["VicePresident", "Waiting"],
          ["President", "Waiting"],
        ]);
      });

      it("AE3: an amount typed with decimals is kept to the centavo, never rounded", async () => {
        expectSent(await add({ basicPay: "25000.50" }));
        const [one] = await requestsOf(await nina());
        expect(one.amount).toBe(25000.5);
      });

      it("AE3 (G3, item 9): spaces around the amount are still allowed after the shared reading", async () => {
        expectSent(await add({ basicPay: " 25000 " }));
        const [one] = await requestsOf(await nina());
        expect(one.amount).toBe(25000);
      });

      it("AE3 (PC1): a new Vice President's first pay goes to the President only", async () => {
        await setJob(db.celia, { position: "Board Member" });
        expectSent(await add({ department: "Board", position: "Vice President" }));

        const [one] = await requestsOf(await nina());
        expect(chainOf(one)).toEqual([["President", "Pending"]]);
      });

      it("AE3 (PC1): a new President's first pay goes to the main account only", async () => {
        await setJob(db.gregorio, { position: "Chairman" });
        expectSent(await add({ department: "Board", position: "President" }, rhea));

        const [one] = await requestsOf(await nina());
        expect(chainOf(one)).toEqual([["SuperAdmin", "Pending"]]);
        expect(String(one.requestedBy)).toBe(rhea.id);
      });

      it("AE4 (decided c): an Admin with only the Employees tick sends it, in its own name", async () => {
        expect((await User.findById(rhea.id).lean()).pageAccess).toEqual(["employees"]);
        expectSent(await add({}, rhea));

        const [one] = await requestsOf(await nina());
        expect(String(one.requestedBy)).toBe(rhea.id);
        expect(String(one.rounds[0].startedBy)).toBe(rhea.id);
      });

      it("AE4: an Admin linked to someone who holds no pay step sends it too", async () => {
        const linked = await account({
          username: "aramos.admin",
          role: "Admin",
          pageAccess: ["employees"],
          linkedEmployeeId: db.angelica.user._id,
        });
        expectSent(await add({}, linked));
        expect(await PayChangeRequest.countDocuments()).toBe(1);
      });

      it("AE5: the adding Admin's pay list gains the person, sent or not; the main account keeps no list", async () => {
        expectSent(await add({}, rhea));
        const first = await nina();
        expect(await payListOf(rhea)).toEqual([
          db.angelica.id,
          db.liza.id,
          db.sol.id,
          db.quin.id,
          first.id,
        ]);

        // Not sent (no start date): the list still gains Omar
        const omar = await add({ ...OMAR, startDate: "" }, rhea);
        expectNotSent(omar, MESSAGES.noStartDate);
        expect(await payListOf(rhea)).toContain(omar.body.user._id);
        expect(await payListOf(rhea)).toHaveLength(6);

        // The main account adds a third: no list is kept, nobody's list changes
        const third = await add({
          username: "third",
          email: "third@example.com",
          employeeId: "AC-022",
        });
        expectSent(third);
        expect((await User.findById(boss.id).lean()).payAccess || []).toEqual([]);
        expect(await User.countDocuments({ payAccess: third.body.user._id })).toBe(0);
        expect(await payListOf(rhea)).toHaveLength(6);
      });
    });

    describe("AE6 (decision 1(a)): not sent, but the account is created", () => {
      // The account exists with no pay and the badge, no request was saved, and Rhea's
      // pay list gained it
      const expectCreatedWithoutRequest = async () => {
        const who = await nina();
        expect(who).not.toBeNull();
        expect(await Employee.findOne({ employeeId: "AC-020" })).not.toBeNull();
        expect(await jobOf(who)).toMatchObject({ basicPay: null, payNotSet: true });
        expect(await PayChangeRequest.countDocuments()).toBe(0);
        expect(await BasicPayChange.countDocuments()).toBe(0);
        expect(await payListOf(rhea)).toContain(who.id);
      };

      it("AE6: HR has no head", async () => {
        await Dropdown.updateOne({}, { $set: { departmentHeads: {} } });
        const res = await add({}, rhea);
        expectNotSent(res, "No one can approve this change: the HR department has no head.");
        await expectCreatedWithoutRequest();
      });

      it("AE6: there is no Vice President", async () => {
        await setJob(db.celia, { position: "Board Member" });
        const res = await add({}, rhea);
        expectNotSent(res, "No one can approve this change: there is no Vice President.");
        await expectCreatedWithoutRequest();
      });

      it("AE6: there is no President", async () => {
        await setJob(db.gregorio, { position: "Chairman" });
        const res = await add({}, rhea);
        expectNotSent(res, "No one can approve this change: there is no President.");
        await expectCreatedWithoutRequest();
      });

      it("AE6: two people are the President", async () => {
        await employee("pdos", "Pablo Dos", "AC-030", "Board", "President");
        const res = await add({}, rhea);
        expectNotSent(
          res,
          "This change can't go through approval: more than one person is the President (Gregorio Esguerra, Pablo Dos). Correct their positions first.",
        );
        await expectCreatedWithoutRequest();
      });

      it.each([
        ["the HR head (Maricel Santos)", "maricel"],
        ["the Vice President (Celia Navarro)", "celia"],
        ["the President (Gregorio Esguerra)", "gregorio"],
      ])("AE6 (N4): the adding Admin is linked to %s", async (_, key) => {
        const linked = await account({
          username: `${key}.admin`,
          role: "Admin",
          pageAccess: ["employees", "pay-changes"],
          linkedEmployeeId: db[key].user._id,
        });
        const res = await add({}, linked);
        expectNotSent(
          res,
          "Your linked employee approves this change. Another Admin or the main account must send it.",
        );
        const who = await nina();
        expect(await jobOf(who)).toMatchObject({ basicPay: null, payNotSet: true });
        expect(await payListOf(linked)).toEqual([who.id]);
        expect(await PayChangeRequest.countDocuments()).toBe(0);
      });

      it.each([[""], [undefined], [null]])("AE6: no start date (%p)", async (startDate) => {
        const res = await add({ startDate }, rhea);
        expectNotSent(res, "Set the employee's start date first.");
        await expectCreatedWithoutRequest();
      });

      it("AE6: a start date more than 6 months ahead (today Dec 16, 2026: the last day is June 16, 2027)", async () => {
        const res = await add({ startDate: "2027-07-05" }, rhea);
        expectNotSent(
          res,
          "The effectivity date can't be more than 6 months from today (June 16, 2027).",
        );
        await expectCreatedWithoutRequest();
      });

      it("AE6: June 16, 2027 itself is still sent", async () => {
        expectSent(await add({ startDate: "2027-06-16" }, rhea));
        const [one] = await requestsOf(await nina());
        expect(one.effectiveFrom.toISOString().slice(0, 10)).toBe("2027-06-16");
      });

      it("AE6: a database fault after the account is made: \"The request could not be saved.\"", async () => {
        const quiet = jest.spyOn(console, "error").mockImplementation(() => {});
        const create = jest
          .spyOn(PayChangeRequest, "create")
          .mockRejectedValueOnce(new Error("write failed"));
        try {
          const res = await add({}, rhea);
          expectNotSent(res, "The request could not be saved.");
          expect(FIRST_PAY_NOT_SAVED).toBe("The request could not be saved.");
          await expectCreatedWithoutRequest();
          expect(quiet).toHaveBeenCalled();
        } finally {
          create.mockRestore();
          quiet.mockRestore();
        }
      });

      it("AE6: the person can then be sent with Set basic pay, as any first pay", async () => {
        await Dropdown.updateOne({}, { $set: { departmentHeads: {} } });
        expectNotSent(
          await add({}, rhea),
          "No one can approve this change: the HR department has no head.",
        );
        await Dropdown.updateOne({}, { $set: { departmentHeads: { HR: db.maricel.id } } });

        const who = await nina();
        const sent = await call("post", "/api/pay-changes", boss, {
          userId: who.id,
          amount: 25000,
          reason: "Starting pay",
        });
        expect(sent.status).toBe(201);
        expect(sent.body.request.kind).toBe("First");
      });
    });

    describe("AE7, AE8, AE11: what the reply, the screens and the log show", () => {
      it("AE7: the reply has message, user, employee, settings and payRequest, and no amount anywhere", async () => {
        for (const [by, extra, sent] of [
          [boss, {}, true],
          [rhea, { ...OMAR, startDate: "2027-07-05" }, false],
        ]) {
          const res = await add({ ...extra, basicPay: "31234.56" }, by);
          expect(res.status).toBe(201);
          expect(Object.keys(res.body).sort()).toEqual([
            "employee",
            "message",
            "payRequest",
            "settings",
            "user",
          ]);
          expect(res.body.payRequest.sent).toBe(sent);
          const text = JSON.stringify(res.body);
          expect(text).not.toMatch(/31234|31,234/);
          expect(text).not.toContain('"amount"');
          expect(res.body.user).not.toHaveProperty("password");
          expect(res.body.settings.general.jobDescription).toMatchObject({
            basicPay: null,
            payNotSet: true,
          });
        }
      });

      it("AE8: sent: the list and the profile show \"Pay awaiting approval\" (openPayChange First) with the badge", async () => {
        expectSent(await add({}, rhea));
        const who = await nina();
        for (const by of [boss, rhea]) {
          for (const job of [await listRow(who, by), await profileJob(who, by)]) {
            expect(job).toMatchObject({
              basicPay: null,
              payNotSet: true,
              openPayChange: "First",
            });
          }
        }
      });

      it("AE8: not sent: only \"Pay needs an update\"", async () => {
        expectNotSent(
          await add({ startDate: "2027-07-05" }, rhea),
          "The effectivity date can't be more than 6 months from today (June 16, 2027).",
        );
        const who = await nina();
        for (const by of [boss, rhea]) {
          for (const job of [await listRow(who, by), await profileJob(who, by)]) {
            expect(job).toMatchObject({ basicPay: null, payNotSet: true });
            expect(job).not.toHaveProperty("openPayChange");
          }
        }
      });

      it("AE11: one \"Added employee\" entry with the note, never the amount, sent or not; no pay change entry", async () => {
        expectSent(await add({}, rhea));
        expectNotSent(
          await add({ ...OMAR, startDate: "" }, rhea),
          "Set the employee's start date first.",
        );

        const entries = await ActivityLog.find().sort({ at: 1, _id: 1 }).lean();
        expect(
          entries.map(({ action, targetName, changed, note }) => [action, targetName, changed, note]),
        ).toEqual([
          ["employee.add", "Nina Lopez (AC-020)", [], "First pay sent for approval"],
          ["employee.add", "Nina Lopez (AC-021)", [], "First pay not sent"],
        ]);
        expect(JSON.stringify(entries)).not.toMatch(/25000|25,000/);
      });
    });

    describe("AE9 and AE10: after the three approvals", () => {
      it("AE9: the saved pay is 25,000, the badge is off, and one history record sits on the start date with no starting record", async () => {
        expectSent(await add({}, rhea));
        const who = await nina();

        const view = await approveBy(who, THREE());

        expect(view.status).toBe("Approved");
        expect(await jobOf(who)).toMatchObject({ basicPay: 25000, payNotSet: false });
        expect(await historyOf(who)).toEqual([[25000, "2026-12-14", "Approved"]]);
        const row = await listRow(who, rhea);
        expect(row).toMatchObject({ basicPay: 25000 });
        expect(row).not.toHaveProperty("payNotSet");
        expect(row).not.toHaveProperty("openPayChange");
      });

      it("AE10: no 13th month figures while it waits, left out of the totals; 1,325.76 from the start date once approved (Nina Lopez)", async () => {
        expectSent(await add());
        const who = await nina();

        const waiting = await report2026();
        expect(waiting.rows.find((row) => row.employeeId === "AC-020")).toMatchObject({
          total: null,
        });
        expect(await total2026(who)).toBeNull();

        // Two of three approvals: still no figures
        await approveBy(who, [db.maricel, db.celia]);
        expect(await total2026(who)).toBeNull();
        expect((await report2026()).totals).toEqual(waiting.totals);

        const [open] = await requestsOf(who);
        const last = await call("patch", `/api/pay-changes/${open._id}/approve`, db.gregorio, {
          round: open.rounds.length,
          step: open.step,
        });
        expect(last.status).toBe(200);

        // 1,041.67 x 10/11 + 1,041.67 x 4/11 (brief, section 4)
        expect(await total2026(who)).toBe(1325.76);
        const approved = await report2026();
        expect(approved.rows.find((row) => row.employeeId === "AC-020").total).toBe(1325.76);
        expect(approved.totals.employees).toBe(waiting.totals.employees + 1);
        expect(Math.round((approved.totals.total - waiting.totals.total) * 100)).toBe(132576);
      });
    });
  });

  // ---- C7b: the one-time pay history script, on the test database ----

  describe("C7b: scripts/migratePayHistory.js", () => {
    const run = async (apply) => {
      const lines = [];
      const result = await migratePayHistory({
        apply,
        todayKey: "2026-12-16",
        log: (line) => lines.push(line),
      });
      return { ...result, lines };
    };
    const allRecords = () =>
      BasicPayChange.find().sort({ userId: 1, effectiveFrom: 1 }).lean();
    const byName = (a, b) => a.name.localeCompare(b.name);
    const planned = ({ plan }) =>
      [...plan.baselines]
        .sort(byName)
        .map(({ name, amount, effectiveFrom }) => [name, amount, effectiveFrom]);

    // Beside the people of every test: Angelica has a record saved the old way after her
    // start date (no source); Carlo's first record is on his start date; an Admin, a
    // Pending and an Inactive account with a pay; and Dina, with a pay and no start date
    beforeEach(async () => {
      await BasicPayChange.create([
        { userId: db.angelica.id, amount: 22000, effectiveFrom: day("2026-11-04") },
        {
          userId: db.carlo.id,
          amount: 24000,
          effectiveFrom: day("2026-08-03"),
          source: "Approved",
        },
      ]);
      const adminWithPay = await account({ username: "hr.pay", role: "Admin" });
      await Settings.create({
        userId: adminWithPay.id,
        general: { jobDescription: { startDate: day("2025-01-06"), basicPay: 40000 } },
      });
      await employee("ppending", "Paz Pending", "AC-040", "HR", "HR Staff", {}, "Pending");
      await employee("iinactive", "Ida Inactive", "AC-041", "HR", "HR Staff", {}, "Inactive");
      db.dina = await employee("dnostart", "Dina Nostart", "AC-042", "HR", "HR Staff", {
        startDate: null,
        basicPay: 20000,
      });
    });

    const EXPECTED = [
      ["Angelica Ramos (AC-008)", 22000, "2025-09-01"],
      ["Celia Navarro (AC-002)", 30000, "2025-01-06"],
      ["Gregorio Esguerra (AC-001)", 30000, "2025-01-06"],
      ["Liza Fernandez (AC-013)", 18000, "2026-06-01"],
      ["Maricel Santos (AC-003)", 30000, "2025-01-06"],
    ];

    it("MG1: without --apply it prints and writes nothing", async () => {
      const before = await allRecords();
      const result = await run(false);

      expect(result.written).toBe(false);
      expect(await allRecords()).toEqual(before);
      expect(planned(result)).toEqual(EXPECTED);
      expect(result.lines).toEqual(
        expect.arrayContaining([
          "Pay history tidy-up, dry run, as of 2026-12-16",
          'Records saved the old way, to mark "Direct": 1',
          "Starting records to add: 5",
          "  Angelica Ramos (AC-008): ₱22,000.00 from 2025-09-01 (starting pay)",
          "  Liza Fernandez (AC-013): ₱18,000.00 from 2026-06-01 (starting pay)",
          "With a basic pay but no start date (nothing added): 1",
          "  Dina Nostart (AC-042)",
          "Dry run: nothing written. Re-run with --apply to write them.",
        ]),
      );
      const [before2026, after2026] = ["before:", "after: "].map((when) =>
        result.lines.find((line) => line.startsWith(`2026 13th month total ${when}`)),
      );
      expect(before2026.split(":")[1].trim()).toBe(after2026.split(":")[1].trim());
    });

    it("MG2: a record with no source becomes \"Direct\"; one with a source keeps it", async () => {
      const result = await run(true);

      expect(result.marked).toBe(1);
      expect(await historyOf(db.angelica)).toEqual([
        [22000, "2025-09-01", "Baseline"],
        [22000, "2026-11-04", "Direct"],
      ]);
      expect(await historyOf(db.carlo)).toEqual([[24000, "2026-08-03", "Approved"]]);
    });

    it("MG3: one starting record on the start date for everyone with a pay and none on or before it, Active and Resigned; the 13th month stays", async () => {
      const totalsNow = async () => ({
        angelica: await total2026(db.angelica),
        liza: await total2026(db.liza),
        carlo: await total2026(db.carlo),
      });
      const before = await totalsNow();
      expect(before).toEqual({ angelica: 22000, liza: 6875, carlo: 9909.09 });

      const result = await run(true);

      expect(result.written).toBe(true);
      expect(result.added).toBe(5);
      expect(planned(result)).toEqual(EXPECTED);
      expect(await historyOf(db.liza)).toEqual([[18000, "2026-06-01", "Baseline"]]);
      expect(await historyOf(db.gregorio)).toEqual([[30000, "2025-01-06", "Baseline"]]);
      expect(result.plan.totals.before).toBe(result.plan.totals.after);
      expect(result.plan.changed).toEqual([]);
      expect(await totalsNow()).toEqual(before);
    });

    it("MG3: with records only after the start date, the starting record is the earliest record's amount", async () => {
      await BasicPayChange.create([
        { userId: db.celia.id, amount: 28000, effectiveFrom: day("2026-03-01"), source: "Approved" },
        { userId: db.celia.id, amount: 30000, effectiveFrom: day("2026-09-01"), source: "Approved" },
      ]);

      await run(true);

      expect(await historyOf(db.celia)).toEqual([
        [28000, "2025-01-06", "Baseline"],
        [28000, "2026-03-01", "Approved"],
        [30000, "2026-09-01", "Approved"],
      ]);
    });

    it("MG4: nobody else: Pay needs an update, no pay, a first record on the start date, an Admin, the main account, Pending, Inactive, an approved first pay", async () => {
      // Nina, added and approved through C7b: her first record is on her start date
      const added = await call("post", "/api/employee/add-employee-via-admin", boss, {
        firstName: "Nina",
        lastName: "Lopez",
        employeeId: "AC-020",
        gender: "Female",
        email: "nlopez@example.com",
        username: "nlopez",
        password: "abcdefgh",
        department: "Marketing",
        position: "Marketing Staff",
        employmentType: "Probationary",
        startDate: "2026-12-14",
        basicPay: 25000,
      });
      expect(added.body.payRequest).toEqual({ sent: true });
      const [open] = await PayChangeRequest.find().lean();
      let view = { _id: String(open._id), round: open.rounds.length, step: open.step };
      for (const approver of [db.maricel, db.celia, db.gregorio]) {
        view = (
          await call("patch", `/api/pay-changes/${view._id}/approve`, approver, {
            round: view.round,
            step: view.step,
          })
        ).body.request;
      }
      expect(view.status).toBe("Approved");

      const result = await run(true);

      const names = result.plan.baselines.map(({ name }) => name);
      for (const name of [
        "Sol Reyes (AC-014)",
        "Quin New (AC-015)",
        "Carlo Mercado (AC-012)",
        "Paz Pending (AC-040)",
        "Ida Inactive (AC-041)",
        "Dina Nostart (AC-042)",
        "Nina Lopez (AC-020)",
      ]) {
        expect(names).not.toContain(name);
      }
      expect(planned(result)).toEqual(EXPECTED);
      const adminIds = (await User.find({ role: { $ne: "Employee" } }).lean()).map(
        ({ _id }) => _id,
      );
      expect(await BasicPayChange.countDocuments({ userId: { $in: adminIds } })).toBe(0);
      expect(await jobOf(db.sol)).toMatchObject({ basicPay: 0, payNotSet: true });
      expect(await historyOf(db.sol)).toEqual([]);
    });

    it("MG5: someone with a pay but no start date is listed and gets nothing", async () => {
      const result = await run(true);

      expect(result.plan.noStartDate).toEqual([
        { userId: db.dina.id, name: "Dina Nostart (AC-042)" },
      ]);
      expect(await historyOf(db.dina)).toEqual([]);
    });

    it("MG6: when a 13th month total would change, nothing is written, not even with --apply", async () => {
      const real = thirteenthModule.thirteenthMonth;
      // A starting record (it has no _id yet) made to move the figure by one centavo
      const spy = jest
        .spyOn(thirteenthModule, "thirteenthMonth")
        .mockImplementation((job, options) => {
          const row = real(job, options);
          const moved = (options.history || []).some((entry) => !entry._id);
          return moved && row.total !== null ? { ...row, total: row.total + 0.01 } : row;
        });
      try {
        const before = await allRecords();
        const result = await run(true);

        expect(result.written).toBe(false);
        expect(result.plan.changed.map(({ name }) => name).sort()).toEqual(
          EXPECTED.map(([name]) => name),
        );
        expect(result.lines).toContain(
          "The totals differ, so nothing is written. People whose total would change:",
        );
        expect(await allRecords()).toEqual(before);
      } finally {
        spy.mockRestore();
      }
    });

    it("MG7: a second --apply writes nothing", async () => {
      const first = await run(true);
      expect(first.written).toBe(true);
      const after = await allRecords();

      const second = await run(true);

      expect(second).toMatchObject({ written: false, marked: 0, added: 0 });
      expect(second.plan.markDirect).toEqual([]);
      expect(second.plan.baselines).toEqual([]);
      expect(second.lines).toContain("Nothing to write.");
      expect(await allRecords()).toEqual(after);
    });
  });
});

// ---- C7b: the script's rules, without the database (utils/basicPayHistory.js) ----

describe("payHistoryMigration (utils/basicPayHistory.js)", () => {
  const { payHistoryMigration } = basicPayHistory;
  const person = (name, job, extra = {}) => ({
    userId: name.toLowerCase(),
    name,
    role: "Employee",
    status: "Active",
    job: { startDate: day("2025-09-01"), basicPay: 22000, ...job },
    history: [],
    ...extra,
  });
  const record = (id, amount, key, source) => ({
    _id: id,
    amount,
    effectiveFrom: day(key),
    ...(source ? { source } : {}),
  });

  it("MG2: only the records with no source are marked Direct", () => {
    const { markDirect } = payHistoryMigration({
      people: [
        person("Ana", {}, {
          history: [
            record("r1", 22000, "2026-11-04"),
            record("r2", 24000, "2026-12-01", "Approved"),
            { ...record("r3", 23000, "2026-11-20"), source: null },
          ],
        }),
      ],
    });
    expect(markDirect).toEqual(["r1", "r3"]);
  });

  it("MG3: the earliest record's amount, else the saved pay, on the start date; Active and Resigned; a real 0 too", () => {
    const { baselines } = payHistoryMigration({
      people: [
        person("Ana", {}, { history: [record("r1", 21000, "2026-03-01")] }),
        person("Ben", { basicPay: 18000 }, { status: "Resigned" }),
        person("Cid", { basicPay: 0 }),
      ],
    });
    expect(baselines).toEqual([
      { userId: "ana", name: "Ana", amount: 21000, effectiveFrom: "2025-09-01" },
      { userId: "ben", name: "Ben", amount: 18000, effectiveFrom: "2025-09-01" },
      { userId: "cid", name: "Cid", amount: 0, effectiveFrom: "2025-09-01" },
    ]);
  });

  it("MG4 and MG5: nobody else; a pay with no start date is only listed", () => {
    const result = payHistoryMigration({
      people: [
        person("Pns", { basicPay: 0, payNotSet: true }),
        person("Nop", { basicPay: null }),
        person("Non", { basicPay: undefined }),
        person("Onstart", {}, { history: [record("r1", 22000, "2025-09-01", "Approved")] }),
        person("Before", {}, { history: [record("r2", 20000, "2025-01-01")] }),
        person("Adm", {}, { role: "Admin" }),
        person("Main", {}, { role: "Super Admin" }),
        person("Pend", {}, { status: "Pending" }),
        person("Inac", {}, { status: "Inactive" }),
        person("Nostart", { startDate: null }),
        person("Nostart2", { startDate: null, payNotSet: true, basicPay: 0 }),
      ],
    });
    expect(result.baselines).toEqual([]);
    expect(result.noStartDate).toEqual([{ userId: "nostart", name: "Nostart" }]);
    // The record before the start date was saved the old way: it is still marked
    expect(result.markDirect).toEqual(["r2"]);
  });

  it("MG6: totals before and after from totalOf; a person whose total moves is listed", () => {
    const people = [
      person("Ana", {}),
      person("Ben", {}, { history: [record("r1", 1, "2024-01-01", "Approved")] }),
    ];
    const same = payHistoryMigration({ people, totalOf: () => 100.5 });
    expect(same.totals).toEqual({ before: 201, after: 201 });
    expect(same.changed).toEqual([]);

    // A total that counts the records: Ana's starting record moves hers
    const moved = payHistoryMigration({
      people,
      totalOf: ({ history }) => history.length * 10,
    });
    expect(moved.totals).toEqual({ before: 10, after: 20 });
    expect(moved.changed).toEqual([{ userId: "ana", name: "Ana", before: 0, after: 10 }]);
  });

  it("MG6: compared in whole centavos; a blocked row (null) counts as none", () => {
    const people = [person("Ana", {})];
    const tiny = payHistoryMigration({
      people,
      totalOf: ({ history }) => (history.length ? 0.1 + 0.2 : 0.3),
    });
    expect(tiny.changed).toEqual([]);
    const blocked = payHistoryMigration({ people, totalOf: () => null });
    expect(blocked.totals).toEqual({ before: 0, after: 0 });
    expect(blocked.changed).toEqual([]);
  });
});
