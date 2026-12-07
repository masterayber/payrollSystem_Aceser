// The pay change locks (pay change approval, PR C3; utils/payChange.js lockRefusal,
// utils/payChangeRecords.js, routes/employee.js, routes/dropdownOption.js). Rule numbers
// are the Nov 5 plan's, on the chain HR head > Vice President > President (PC1):
// - rule 21: no department change while a pay change is open for the employee
// - rule 22: nor becoming, or no longer being, the Vice President or the President
// - rule 23: the HR head can't leave HR, or be removed as its head with nobody picked in
//   their place, while pay changes wait on the HR head step
// - decision 1: a head replaced in Manage hands the waiting requests to the new head
// - rule 24: the Vice President and the President can't change position while pay
//   changes wait on their step
// - rule 25: nor be marked resigned; a head who resigns or is deleted leaves the slot
//   empty and the HR head step waits (PC4)
// - rule 28: deleting an employee cancels their open request
// - C1 handover: the HR head step of a request whose employee becomes the HR head is
//   saved as skipped, so a later head doesn't get it back
// - FP1 (Q2-1): Edit Employee can't empty a basic pay on record
// Every refusal saves nothing. The first part is the pure rules; the rest goes through
// the routes on an in-memory database.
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
const PayChangeRequest = require("../models/payChangeRequest");
const BasicPayChange = require("../models/basicPayChange");
const { manilaToday } = require("../utils/leaveCredits");
const {
  MESSAGES,
  DELETED_REASON,
  waitingOn,
  lockRefusal,
  removesPayOnRecord,
} = require("../utils/payChange");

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
  const employeeId = `AC-${String(lastNumber).padStart(3, "0")}`;
  const who = await account({ username, role: "Employee" });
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
  const req = request(app)
    [method](url)
    .set({ Authorization: `Bearer ${who.token}` });
  return body === undefined ? req : req.send(body);
};

const CHANGE = { amount: 24000, effectiveFrom: "2026-10-12", reason: "Review" };
const sent = async (who, body = CHANGE) => {
  const res = await call("post", "/api/pay-changes", boss, { userId: who.id, ...body });
  expect(res.status).toBe(201);
  return res.body.request;
};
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
const stored = (view) => PayChangeRequest.findById(view._id).lean();
const seen = async (view) =>
  (await call("get", `/api/pay-changes/${view._id}`, boss)).body.request;
const waitingFor = async (view) => {
  const { waiting } = await seen(view);
  return [waiting.stage, waiting.holders.map((holder) => holder.name)];
};
const steps = (view) =>
  view.rounds[view.rounds.length - 1].chain.map(
    (entry) => `${entry.stage} ${entry.status}${entry.skipReason ? ` (${entry.skipReason})` : ""}`,
  );
const pendingFor = async (who) =>
  (await call("get", "/api/pay-changes/approvals", who)).body.requests.map((one) => one._id);

const edit = (who, body, by = boss) =>
  call("put", `/api/employee/edit-employee-via-admin/${who.id}`, by, body);
const resign = (who, by = boss) =>
  call("patch", `/api/employee/employees/${who.id}/resign`, by, {
    resignationDate: manilaToday(),
    resignationReason: "Moving on",
  });
const remove = (who) =>
  call("delete", `/api/employee/delete-employee/${who.employeeId}`, boss);
const setHead = (department, who, by = boss) =>
  call("put", `/api/dropdownOption/department-heads/${department}`, by, {
    userId: who ? who.id : null,
  });
const jobOf = async (who) =>
  (await Settings.findOne({ userId: who.id }).lean()).general.jobDescription;
const statusOf = async (who) => (await User.findById(who.id).lean()).status;
const hrHeadId = async () => {
  const dropdown = await Dropdown.findOne().lean();
  return dropdown.departmentHeads?.HR ? String(dropdown.departmentHeads.HR) : null;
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
const refused = (res) => [res.status, res.body.message];

const OPEN = (name, what) =>
  `${name}'s ${what} can't change while a pay change is open. Wait for it to be decided, or cancel it.`;

// ---- The pure rules ----

describe("lockRefusal (rules 21 to 25)", () => {
  const facts = (extra = {}) => ({
    name: "Angelica Ramos",
    hasOpenRequest: false,
    waiting: {},
    ...extra,
  });
  const open = facts({ hasOpenRequest: true });
  const refusal = (error) => ({ status: 409, error });

  it("rules 21 and 22: an open request locks the department and the two titles, in both directions", () => {
    expect(lockRefusal(open, { movedFrom: "HR" })).toEqual(
      refusal(OPEN("Angelica Ramos", "department")),
    );
    expect(lockRefusal(open, { movedFrom: "" })).toEqual(
      refusal(OPEN("Angelica Ramos", "department")),
    );
    for (const [titleFrom, titleTo] of [
      [null, "Vice President"],
      [null, "President"],
      ["Vice President", null],
      ["President", null],
      ["Vice President", "President"],
    ]) {
      expect(lockRefusal(open, { titleFrom, titleTo })).toEqual(
        refusal(OPEN("Angelica Ramos", "position")),
      );
    }
    // The department is named first when both change
    expect(
      lockRefusal(open, { movedFrom: "HR", titleFrom: null, titleTo: "President" }),
    ).toEqual(refusal(OPEN("Angelica Ramos", "department")));
  });

  it("an open request locks nothing else: a position that is neither title, a resignation, a head's removal", () => {
    expect(lockRefusal(open)).toBeNull();
    expect(lockRefusal(open, {})).toBeNull();
    expect(lockRefusal(open, { titleFrom: null, titleTo: null })).toBeNull();
    expect(
      lockRefusal(open, { titleFrom: "President", titleTo: "President" }),
    ).toBeNull();
    expect(lockRefusal(open, { resignsAs: null })).toBeNull();
    expect(lockRefusal(open, { removedFrom: "HR" })).toBeNull();
  });

  it("with nothing open and nothing waiting, nothing is locked", () => {
    for (const change of [
      { movedFrom: "HR" },
      { titleFrom: null, titleTo: "Vice President" },
      { titleFrom: "President", titleTo: null },
      { resignsAs: "President" },
      { removedFrom: "HR" },
    ]) {
      expect(lockRefusal(facts(), change)).toBeNull();
    }
  });

  it("rule 23: the HR head with waiting steps can't leave HR or be removed as its head, with the count", () => {
    const head = (count) => facts({ name: "Maricel Santos", waiting: { HrHead: count } });
    expect(lockRefusal(head(1), { movedFrom: "HR" })).toEqual(
      refusal(
        "Maricel Santos can't leave the HR department while 1 pay change waits for their approval. It must be decided, cancelled, or a new head picked first.",
      ),
    );
    expect(lockRefusal(head(2), { movedFrom: "HR" })).toEqual(
      refusal(
        "Maricel Santos can't leave the HR department while 2 pay changes wait for their approval. They must be decided, cancelled, or a new head picked first.",
      ),
    );
    expect(lockRefusal(head(3), { removedFrom: "HR" })).toEqual(
      refusal(
        "Maricel Santos can't be removed as head of the HR department while 3 pay changes wait for their approval. They must be decided, cancelled, or a new head picked first.",
      ),
    );
    // Her position, or her resignation, is not locked (rule 25: the slot just empties)
    expect(lockRefusal(head(2), { titleFrom: null, titleTo: null })).toBeNull();
    expect(lockRefusal(head(2), { resignsAs: null })).toBeNull();
    expect(lockRefusal(head(0), { movedFrom: "HR" })).toBeNull();
  });

  it("rules 24 and 25: the Vice President and the President can't change position or resign while steps wait on them", () => {
    const celia = facts({ name: "Celia Navarro", waiting: { VicePresident: 3 } });
    const message =
      "Celia Navarro can't stop being Vice President while 3 pay changes wait for their approval.";
    expect(lockRefusal(celia, { titleFrom: "Vice President", titleTo: null })).toEqual(
      refusal(message),
    );
    expect(
      lockRefusal(celia, { titleFrom: "Vice President", titleTo: "President" }),
    ).toEqual(refusal(message));
    expect(lockRefusal(celia, { resignsAs: "Vice President" })).toEqual(refusal(message));
    // Her department is free, and so is a position that keeps the title
    expect(lockRefusal(celia, { movedFrom: "Board" })).toBeNull();
    expect(
      lockRefusal(celia, { titleFrom: "Vice President", titleTo: "Vice President" }),
    ).toBeNull();

    const gregorio = facts({ name: "Gregorio Esguerra", waiting: { President: 1 } });
    expect(lockRefusal(gregorio, { resignsAs: "President" })).toEqual(
      refusal(
        "Gregorio Esguerra can't stop being President while 1 pay change waits for their approval.",
      ),
    );
    // Steps of the other title don't count
    expect(
      lockRefusal(facts({ waiting: { President: 2 } }), { resignsAs: "Vice President" }),
    ).toBeNull();
  });

  it("no lock message carries an amount", () => {
    for (const text of [
      MESSAGES.departmentLocked("A"),
      MESSAGES.positionLocked("A"),
      MESSAGES.headLeaving("A", "HR", 2),
      MESSAGES.headRemoved("A", "HR", 2),
      MESSAGES.titleLocked("A", "President", 2),
      MESSAGES.payOnRecord,
    ]) {
      expect(text).not.toMatch(/₱|\d{3}/);
    }
  });
});

describe("waitingOn: the steps that wait on one person", () => {
  const id = () => new mongoose.Types.ObjectId();
  const person = (name, department, position) => ({
    userId: id(),
    name,
    department,
    position,
  });
  const gregorio = person("Gregorio Esguerra", "Board", "President");
  const celia = person("Celia Navarro", "Board", "Vice President");
  const maricel = person("Maricel Santos", "HR", "HR Head");
  const angelica = person("Angelica Ramos", "HR", "HR Staff");
  const people = [gregorio, celia, maricel, angelica];
  const context = {
    people,
    dropdown: { departments: ["HR", "Board"], departmentHeads: { HR: maricel.userId } },
  };
  const STAGES = ["HrHead", "VicePresident", "President"];
  // A request for `userId`, waiting at `step` (1 to 3)
  const pending = (step, userId = id(), status = "Pending") => ({
    userId,
    status,
    step,
    rounds: [
      {
        chain: STAGES.map((stage, index) => ({
          stage,
          status: index + 1 === step ? "Pending" : index + 1 < step ? "Approved" : "Waiting",
        })),
      },
    ],
  });

  it("counts Pending requests by the stage they wait on, for the one holder only", () => {
    const requests = [pending(1), pending(1), pending(2), pending(3), pending(3), pending(3)];
    expect(waitingOn(requests, maricel.userId, context)).toEqual({ HrHead: 2 });
    expect(waitingOn(requests, celia.userId, context)).toEqual({ VicePresident: 1 });
    expect(waitingOn(requests, gregorio.userId, context)).toEqual({ President: 3 });
    expect(waitingOn(requests, angelica.userId, context)).toEqual({});
    expect(waitingOn([], maricel.userId, context)).toEqual({});
    expect(waitingOn(undefined, maricel.userId, context)).toEqual({});
  });

  it("leaves out Returned and closed requests", () => {
    const requests = ["Returned", "Approved", "Rejected", "Cancelled"].map((status) =>
      pending(1, id(), status),
    );
    expect(waitingOn(requests, maricel.userId, context)).toEqual({});
  });

  it("the HR head's own request waits on the Vice President (own pay), not on herself", () => {
    const own = [pending(1, maricel.userId)];
    expect(waitingOn(own, maricel.userId, context)).toEqual({});
    expect(waitingOn(own, celia.userId, context)).toEqual({ VicePresident: 1 });
  });

  it("with no HR head, or two people on one title, nobody is counted (so a correction is never locked)", () => {
    const noHead = { ...context, dropdown: { ...context.dropdown, departmentHeads: {} } };
    expect(waitingOn([pending(1)], maricel.userId, noHead)).toEqual({});
    const vera = person("Vera Vice", "Board", "Vice President");
    const twoVps = { ...context, people: [...people, vera] };
    expect(waitingOn([pending(2)], celia.userId, twoVps)).toEqual({});
    expect(waitingOn([pending(2)], vera.userId, twoVps)).toEqual({});
  });
});

describe("removesPayOnRecord (FP1)", () => {
  it("is true only when a real stored pay is sent blank", () => {
    expect(removesPayOnRecord(null, { basicPay: 22000 })).toBe(true);
    expect(removesPayOnRecord(null, { basicPay: 22000, payNotSet: false })).toBe(true);
    // 0 is a pay once it is no longer marked "Pay needs an update"
    expect(removesPayOnRecord(null, { basicPay: 0, payNotSet: false })).toBe(true);
  });

  it("is false for a pay not yet set, a pay that is sent, or no pay sent at all", () => {
    for (const savedJob of [{}, undefined, { basicPay: null }, { basicPay: 0, payNotSet: true }]) {
      expect(removesPayOnRecord(null, savedJob)).toBe(false);
    }
    for (const newPay of [undefined, 0, 22000, 25000]) {
      expect(removesPayOnRecord(newPay, { basicPay: 22000 })).toBe(false);
    }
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
    lastNumber = 0;
    boss = await account({ username: "admin", role: "Super Admin" });
    db.gregorio = await employee("gesguerra", "Gregorio Esguerra", "Board", "President");
    db.celia = await employee("cnavarro", "Celia Navarro", "Board", "Vice President");
    db.maricel = await employee("msantos", "Maricel Santos", "HR", "HR Head");
    db.angelica = await employee("aramos", "Angelica Ramos", "HR", "HR Staff", {
      basicPay: 22000,
    });
    db.paolo = await employee("pgarcia", "Paolo Garcia", "HR", "HR Staff");
    db.arnel = await employee("areyes", "Arnel Reyes", "Procurement", "Procurement Head");
    db.carlo = await employee("cmercado", "Carlo Mercado", "Procurement", "Procurement Staff", {
      basicPay: 23000,
    });
    rhea = await account({
      username: "hr.rhea",
      role: "Admin",
      firstName: "Rhea",
      lastName: "Cruz",
      pageAccess: ["employees", "settings-manage"],
      payAccess: [db.angelica.id],
    });
    await Dropdown.create({
      designations: ["Head Office", "Site"],
      departments: ["HR", "Procurement", "Board"],
      employmentTypes: ["Regular", "Probationary"],
      departmentHeads: { HR: db.maricel.id, Procurement: db.arnel.id },
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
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

  describe("rule 21: the department while a pay change is open", () => {
    it("refuses a move to another department, and saves nothing of that edit", async () => {
      await sent(db.angelica);
      const res = await edit(db.angelica, { department: "Procurement", designation: "Site" });
      expect(refused(res)).toEqual([409, OPEN("Angelica Ramos", "department")]);
      expect(await jobOf(db.angelica)).toMatchObject({
        department: "HR",
        designation: "Head Office",
      });
      expect(await ActivityLog.countDocuments({ action: "employee.edit" })).toBe(0);
      // To no department at all is a move too
      expect((await edit(db.angelica, { department: "" })).status).toBe(409);
    });

    it("an Admin with the Employees tick is refused the same way; an employee can't call the route", async () => {
      await sent(db.angelica);
      expect(refused(await edit(db.angelica, { department: "Procurement" }, rhea))).toEqual([
        409,
        OPEN("Angelica Ramos", "department"),
      ]);
      expect((await edit(db.angelica, { department: "Procurement" }, db.maricel)).status).toBe(403);
      expect((await jobOf(db.angelica)).department).toBe("HR");
    });

    it("locks while it is Returned too, and no longer once it is cancelled or decided", async () => {
      const view = await sent(db.angelica);
      const back = await act(db.maricel, "return", view, { amount: 23500, note: "Lower" });
      expect(back.status).toBe(200);
      expect((await edit(db.angelica, { department: "Procurement" })).status).toBe(409);

      await call("post", `/api/pay-changes/${view._id}/cancel`, boss, {});
      expect((await edit(db.angelica, { department: "Procurement" })).status).toBe(200);
      expect((await jobOf(db.angelica)).department).toBe("Procurement");

      // Carlo's is rejected: closed, so he can move
      const carlos = await sent(db.carlo);
      await act(db.maricel, "reject", carlos, { reason: "Not now" });
      expect((await edit(db.carlo, { department: "HR" })).status).toBe(200);
    });

    it("everything else on the form still saves, a change of case or spacing included", async () => {
      await sent(db.angelica);
      const res = await edit(db.angelica, {
        department: " hr ",
        position: "HR Officer",
        designation: "Site",
      });
      expect(res.status).toBe(200);
      expect(await jobOf(db.angelica)).toMatchObject({
        department: " hr ",
        position: "HR Officer",
        designation: "Site",
      });
      // Someone else's open request locks nobody else
      expect((await edit(db.paolo, { department: "Procurement" })).status).toBe(200);
    });
  });

  describe("rule 22: the two titles while a pay change is open", () => {
    it("the employee can't be made the Vice President or the President", async () => {
      await sent(db.angelica);
      // The titles are free: their holders moved to other positions
      await setJob(db.celia, { position: "Board Member" });
      await setJob(db.gregorio, { position: "Board Member" });
      for (const position of ["Vice President", " president "]) {
        expect(refused(await edit(db.angelica, { position }))).toEqual([
          409,
          OPEN("Angelica Ramos", "position"),
        ]);
      }
      expect((await jobOf(db.angelica)).position).toBe("HR Staff");
      // A title someone else still holds keeps B1's refusal, which comes first
      await setJob(db.celia, { position: "Vice President" });
      expect(refused(await edit(db.angelica, { position: "Vice President" }))).toEqual([
        409,
        "Celia Navarro is already the Vice President. Change their position first.",
      ]);
    });

    it("the Vice President with an open request of her own can't stop being it", async () => {
      const view = await sent(db.celia, { amount: 60000, effectiveFrom: "2026-11-02", reason: "Review" });
      expect(steps(view)).toEqual(["President Pending"]);
      expect(refused(await edit(db.celia, { position: "Board Member" }))).toEqual([
        409,
        OPEN("Celia Navarro", "position"),
      ]);
      // The form sends the position with every save: the same one passes
      expect((await edit(db.celia, { position: "Vice President", designation: "Site" })).status).toBe(200);
      expect(await jobOf(db.celia)).toMatchObject({
        position: "Vice President",
        designation: "Site",
      });
    });
  });

  describe("rule 23 and decision 1: the HR head while pay changes wait on her", () => {
    it("can't be moved out of HR; the message counts the waiting pay changes", async () => {
      await sent(db.carlo);
      let res = await edit(db.maricel, { department: "Procurement" });
      expect(refused(res)).toEqual([
        409,
        "Maricel Santos can't leave the HR department while 1 pay change waits for their approval. It must be decided, cancelled, or a new head picked first.",
      ]);
      await sent(db.angelica);
      res = await edit(db.maricel, { department: "Procurement" }, rhea);
      expect(refused(res)).toEqual([
        409,
        "Maricel Santos can't leave the HR department while 2 pay changes wait for their approval. They must be decided, cancelled, or a new head picked first.",
      ]);
      expect((await jobOf(db.maricel)).department).toBe("HR");
      expect(await hrHeadId()).toBe(db.maricel.id);
      // Her position and the rest of her record are free
      expect((await edit(db.maricel, { position: "HR Manager" })).status).toBe(200);
    });

    it("can't be removed as head in Manage with nobody picked in her place", async () => {
      await sent(db.carlo);
      await sent(db.angelica);
      for (const by of [boss, rhea]) {
        expect(refused(await setHead("HR", null, by))).toEqual([
          409,
          "Maricel Santos can't be removed as head of the HR department while 2 pay changes wait for their approval. They must be decided, cancelled, or a new head picked first.",
        ]);
      }
      expect(await hrHeadId()).toBe(db.maricel.id);
      expect(await ActivityLog.countDocuments({ action: "head.remove" })).toBe(0);
      // An employee can't call it at all
      expect((await setHead("HR", null, db.maricel)).status).toBe(403);
    });

    it("decision 1: a new head picked in her place takes over the waiting requests", async () => {
      const carlos = await sent(db.carlo);
      expect(await waitingFor(carlos)).toEqual(["HrHead", ["Maricel Santos"]]);
      expect(await pendingFor(db.maricel)).toEqual([carlos._id]);

      const res = await setHead("HR", db.paolo);
      expect(refused(res)).toEqual([200, "Paolo Garcia is now the head of the HR department."]);
      expect(await waitingFor(carlos)).toEqual(["HrHead", ["Paolo Garcia"]]);
      expect(await pendingFor(db.paolo)).toEqual([carlos._id]);
      expect(await pendingFor(db.maricel)).toEqual([]);
      // The request itself did not change: who holds the step is worked out each time
      expect(await stored(carlos)).toMatchObject({ step: 1, status: "Pending" });

      // The old head can no longer decide it; the new one can
      expect((await act(db.maricel, "approve", carlos)).status).toBe(404);
      const byPaolo = await act(db.paolo, "approve", carlos);
      expect(refused(byPaolo)).toEqual([200, "Approved. Sent to the Vice President."]);
      // And the old head is free to move
      expect((await edit(db.maricel, { department: "Procurement" })).status).toBe(200);
    });

    it("is free again once her steps are decided or cancelled", async () => {
      const carlos = await sent(db.carlo);
      const angelicas = await sent(db.angelica);
      await approved(db.maricel, carlos);
      expect((await setHead("HR", null)).status).toBe(409);
      await call("post", `/api/pay-changes/${angelicas._id}/cancel`, boss, {});

      const res = await setHead("HR", null);
      expect(refused(res)).toEqual([200, "The HR department now has no head."]);
      expect(await hrHeadId()).toBeNull();
      // Carlo's waits on the Vice President: untouched
      expect(await waitingFor(carlos)).toEqual(["VicePresident", ["Celia Navarro"]]);
    });

    it("another department's head holds no pay step, so is never locked", async () => {
      await sent(db.carlo);
      await sent(db.angelica);
      expect((await setHead("Procurement", null)).status).toBe(200);
      expect((await edit(db.arnel, { department: "HR" })).status).toBe(200);
    });
  });

  describe("rule 24: the Vice President and the President while pay changes wait on them", () => {
    it("the Vice President can't change position, and can once her step is decided", async () => {
      const atVp = await approved(db.maricel, await sent(db.carlo));
      const res = await edit(db.celia, { position: "Board Member", designation: "Site" });
      expect(refused(res)).toEqual([
        409,
        "Celia Navarro can't stop being Vice President while 1 pay change waits for their approval.",
      ]);
      expect(await jobOf(db.celia)).toMatchObject({
        position: "Vice President",
        designation: "Head Office",
      });
      // Her department, and a save that keeps the position, are free
      expect((await edit(db.celia, { department: "HR", position: "vice president" })).status).toBe(200);

      await approved(db.celia, atVp);
      expect((await edit(db.celia, { position: "Board Member" })).status).toBe(200);
    });

    it("a request still at an earlier step doesn't lock her", async () => {
      await sent(db.carlo);
      expect((await edit(db.celia, { position: "Board Member" })).status).toBe(200);
    });

    it("the President can't change position while a request waits at the last step", async () => {
      const atVp = await approved(db.maricel, await sent(db.carlo));
      await approved(db.celia, atVp);
      expect(refused(await edit(db.gregorio, { position: "Chairman" }, rhea))).toEqual([
        409,
        "Gregorio Esguerra can't stop being President while 1 pay change waits for their approval.",
      ]);
      expect((await jobOf(db.gregorio)).position).toBe("President");
    });

    it("with two Vice Presidents neither is locked: correcting a position is the way out", async () => {
      await approved(db.maricel, await sent(db.carlo));
      const vera = await employee("vvice", "Vera Vice", "Board", "Vice President");
      expect((await edit(vera, { position: "Board Member" })).status).toBe(200);
      // Celia is the one Vice President again, and locked again
      expect((await edit(db.celia, { position: "Board Member" })).status).toBe(409);
    });
  });

  describe("rule 25: resigning", () => {
    it("the Vice President can't be marked resigned while pay changes wait on her step", async () => {
      const atVp = await approved(db.maricel, await sent(db.carlo));
      await approved(db.maricel, await sent(db.angelica));
      for (const by of [boss, rhea]) {
        expect(refused(await resign(db.celia, by))).toEqual([
          409,
          "Celia Navarro can't stop being Vice President while 2 pay changes wait for their approval.",
        ]);
      }
      expect(await statusOf(db.celia)).toBe("Active");
      expect((await jobOf(db.celia)).resignationDate ?? null).toBeNull();
      expect(await ActivityLog.countDocuments({ action: "employee.resign" })).toBe(0);
      expect(await waitingFor(atVp)).toEqual(["VicePresident", ["Celia Navarro"]]);
    });

    it("the President can't either; both can once nothing waits on them", async () => {
      const atVp = await approved(db.maricel, await sent(db.carlo));
      const atPresident = await approved(db.celia, atVp);
      expect(refused(await resign(db.gregorio))).toEqual([
        409,
        "Gregorio Esguerra can't stop being President while 1 pay change waits for their approval.",
      ]);
      // Nothing waits on the Vice President now
      expect((await resign(db.celia)).status).toBe(200);
      await approved(db.gregorio, atPresident);
      expect((await resign(db.gregorio)).status).toBe(200);
      expect(await statusOf(db.gregorio)).toBe("Resigned");
    });

    it("the HR head may resign: the slot empties and the HR head step waits for the next head (PC4)", async () => {
      const carlos = await sent(db.carlo);
      expect((await resign(db.maricel)).status).toBe(200);
      expect(await statusOf(db.maricel)).toBe("Resigned");
      expect(await hrHeadId()).toBeNull();
      // Not skipped to the Vice President: it waits, with nobody
      expect(await stored(carlos)).toMatchObject({ step: 1, status: "Pending" });
      expect(await waitingFor(carlos)).toEqual(["HrHead", []]);
      expect(await pendingFor(db.celia)).toEqual([]);
      // No new request can be sent meanwhile
      const res = await call("post", "/api/pay-changes", boss, { userId: db.angelica.id, ...CHANGE });
      expect(refused(res)).toEqual([409, MESSAGES.noHrHead]);

      expect((await setHead("HR", db.paolo)).status).toBe(200);
      expect(await waitingFor(carlos)).toEqual(["HrHead", ["Paolo Garcia"]]);
    });

    it("an employee with an open request may resign; the request stays open", async () => {
      const view = await sent(db.angelica);
      expect((await resign(db.angelica)).status).toBe(200);
      expect(await stored(view)).toMatchObject({ status: "Pending", open: true });
    });
  });

  describe("rule 28: deleting an employee", () => {
    it("cancels their open request, in the main account's name", async () => {
      const view = await sent(db.angelica);
      const others = await sent(db.carlo);
      const res = await remove(db.angelica);
      expect(res.status).toBe(200);
      expect(await User.findById(db.angelica.id)).toBeNull();

      const cancelled = await stored(view);
      expect(cancelled).toMatchObject({
        status: "Cancelled",
        open: false,
        cancelReason: "The employee was deleted",
      });
      expect(DELETED_REASON).toBe("The employee was deleted");
      expect(String(cancelled.cancelledBy)).toBe(boss.id);
      expect(cancelled.cancelledAt).toBeInstanceOf(Date);
      expect(cancelled.rounds[0].outcome).toBe("Cancelled");
      // Nobody else's request is touched, and nothing waits on the HR head for her
      expect(await stored(others)).toMatchObject({ status: "Pending", open: true });
      expect(await pendingFor(db.maricel)).toEqual([others._id]);
      expect(await BasicPayChange.countDocuments()).toBe(0);
    });

    it("cancels a Returned one too, and leaves a decided one as it was", async () => {
      const angelicas = await sent(db.angelica);
      await act(db.maricel, "return", angelicas, { amount: 23500, note: "Lower" });
      const carlos = await sent(db.carlo);
      await act(db.maricel, "reject", carlos, { reason: "Not now" });

      expect((await remove(db.angelica)).status).toBe(200);
      expect((await remove(db.carlo)).status).toBe(200);
      const cancelled = await stored(angelicas);
      expect(cancelled).toMatchObject({ status: "Cancelled", open: false });
      // The round keeps how it ended
      expect(cancelled.rounds[0].outcome).toBe("Returned");
      const rejected = await stored(carlos);
      expect(rejected.status).toBe("Rejected");
      expect(rejected.cancelledAt).toBeUndefined();
    });

    it("deleting someone with no request, or the HR head, still works; her waiting steps wait (rule 25)", async () => {
      const carlos = await sent(db.carlo);
      expect((await remove(db.paolo)).status).toBe(200);
      expect((await remove(db.maricel)).status).toBe(200);
      expect(await hrHeadId()).toBeNull();
      expect(await stored(carlos)).toMatchObject({ step: 1, status: "Pending", open: true });
      expect(await waitingFor(carlos)).toEqual(["HrHead", []]);
    });

    it("only the main account deletes", async () => {
      const view = await sent(db.angelica);
      const res = await call(
        "delete",
        `/api/employee/delete-employee/${db.angelica.employeeId}`,
        rhea,
      );
      expect(res.status).toBe(403);
      expect(await stored(view)).toMatchObject({ status: "Pending", open: true });
    });
  });

  describe("C1 handover: the employee becomes the HR head while their request waits", () => {
    it("the HR head step is saved as skipped (own pay), so a later head doesn't get it back", async () => {
      const angelicas = await sent(db.angelica);
      const carlos = await sent(db.carlo);
      expect(steps(angelicas)).toEqual([
        "HrHead Pending",
        "VicePresident Waiting",
        "President Waiting",
      ]);

      expect((await setHead("HR", db.angelica)).status).toBe(200);
      const saved = await stored(angelicas);
      expect(saved.step).toBe(2);
      expect(saved.rounds[0].chain.map((entry) => [entry.stage, entry.status, entry.skipReason])).toEqual([
        ["HrHead", "Skipped", "own pay"],
        ["VicePresident", "Pending", undefined],
        ["President", "Waiting", undefined],
      ]);
      expect(await waitingFor(angelicas)).toEqual(["VicePresident", ["Celia Navarro"]]);
      // Carlo's moved to her as the new head (decision 1), unchanged in the database
      expect(await stored(carlos)).toMatchObject({ step: 1 });
      expect(await waitingFor(carlos)).toEqual(["HrHead", ["Angelica Ramos"]]);

      // Another head is picked: her own request stays with the Vice President
      expect((await setHead("HR", db.paolo)).status).toBe(200);
      expect(await waitingFor(angelicas)).toEqual(["VicePresident", ["Celia Navarro"]]);
      expect(await pendingFor(db.paolo)).toEqual([carlos._id]);
      expect(await pendingFor(db.celia)).toEqual([angelicas._id]);
    });

    it("a head set while nothing of theirs waits changes no request", async () => {
      const carlos = await sent(db.carlo);
      const before = await stored(carlos);
      expect((await setHead("HR", db.paolo)).status).toBe(200);
      expect(await stored(carlos)).toEqual(before);
    });
  });

  describe("FP1 (Q2-1): Edit Employee can't empty a basic pay on record", () => {
    const REFUSAL = [400, "A basic pay on record can't be removed. Send a pay change instead."];

    it("refuses a blank or null pay for someone with a pay, and saves nothing of that edit", async () => {
      for (const basicPay of ["", null]) {
        const res = await edit(db.angelica, { basicPay, designation: "Site" });
        expect(refused(res)).toEqual(REFUSAL);
      }
      expect(refused(await edit(db.angelica, { basicPay: "" }, rhea))).toEqual(REFUSAL);
      expect(await jobOf(db.angelica)).toMatchObject({
        basicPay: 22000,
        designation: "Head Office",
      });
      expect(await BasicPayChange.countDocuments()).toBe(0);
      expect(await ActivityLog.countDocuments({ action: "employee.edit" })).toBe(0);
    });

    it("a real pay of 0 is a pay on record too", async () => {
      await setJob(db.paolo, { basicPay: 0, payNotSet: false });
      expect(refused(await edit(db.paolo, { basicPay: "" }))).toEqual(REFUSAL);
    });

    it("a pay that is sent, or not sent at all, still saves", async () => {
      expect((await edit(db.angelica, { basicPay: 22000, designation: "Site" })).status).toBe(200);
      expect((await edit(db.angelica, { designation: "Head Office" })).status).toBe(200);
      expect((await jobOf(db.angelica)).basicPay).toBe(22000);
    });

    it("a blank pay stays allowed while no pay was ever set", async () => {
      const signUp = await employee("pnew", "Pia New", "", "", { basicPay: 0, payNotSet: true });
      const none = await employee("qnew", "Quin New", "", "", { basicPay: null });
      expect((await edit(signUp, { basicPay: "" })).status).toBe(200);
      expect((await edit(none, { basicPay: "" })).status).toBe(200);
      expect((await jobOf(signUp)).payNotSet).toBe(true);
    });

    it("an Admin who can't see the pay is not told there is one: its blank pay is dropped, as before", async () => {
      const res = await edit(db.paolo, { basicPay: "", designation: "Site" }, rhea);
      expect(res.status).toBe(200);
      expect(await jobOf(db.paolo)).toMatchObject({ basicPay: 30000, designation: "Site" });
    });
  });
});
