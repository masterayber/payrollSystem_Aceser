// Each employee's approver and default reliever (approvers and roles plan, PRs R3 and
// R3b; utils/approverLinks.js): the approver and reliever checks AP2 to AP6, what
// Settings > Approvers shows (the links, the fixed rows; no stand-in or filing chain
// since revision 7), the loaders (the Approved leaves with the reliever each names, for
// RA2), and AP8: a department move clears the links both ways, through Edit Employee,
// and leaves the relievers named on leaves alone (decided ee). The people are the plan's
// sample company (section 2.7). The routes are in approversApi.test.js; who acts for a
// step (RA1 to RA7) is in approvers.test.js and filingChain.test.js.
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
const LeaveApplication = require("../models/leaveApplication");
const { STAGES } = require("../config/approvals");
const { stepActor } = require("../utils/approvers");
const {
  MESSAGES,
  checkApprovers,
  linkUpdate,
  shortPerson,
  fixedOf,
  approverRow,
  candidateRows,
  peopleWithLinks,
  loadApprovalContext,
  linkedPeople,
  releaseApproverLinks,
} = require("../utils/approverLinks");

const id = () => new mongoose.Types.ObjectId();
const day = (key) => new Date(`${key}T00:00:00Z`);
const refusal = (status, error) => ({ status, error });

// ---- The pure rules, on the sample company ----

const person = (name, department, position, extra = {}) => ({
  userId: id(),
  name,
  employeeId: `AC-${name.slice(0, 3).toUpperCase()}`,
  department,
  position,
  approverId: null,
  relieverId: null,
  ...extra,
});
const gregorio = person("Gregorio Esguerra", "Board", "President");
const celia = person("Celia Navarro", "Board", "Vice President");
const clara = person("Clara Board", "Board", "Clerk");
const maricel = person("Maricel Santos", "HR", "HR Head");
const angelica = person("Angelica Ramos", "HR", "HR Staff");
const paolo = person("Paolo Garcia", "HR", "HR Staff");
const ramon = person("Ramon Domingo", "Operations", "Project In-Charge");
const rowena = person("Rowena Aquino", "Operations", "Foreman");
const oscar = person("Oscar Lim", " operations ", "Foreman");
const arnel = person("Arnel Reyes", "Procurement", "Procurement Head");
const carlo = person("Carlo Mercado", "Procurement", "Procurement Staff");
const nora = person("Nora Blank", "", "Staff");
const PEOPLE = [
  gregorio,
  celia,
  clara,
  maricel,
  angelica,
  paolo,
  ramon,
  rowena,
  oscar,
  arnel,
  carlo,
  nora,
];
// Resigned: not among the Active people
const liza = person("Liza Fernandez", "HR", "HR Staff");

const DROPDOWN = {
  departments: ["HR", "Operations", "Procurement", "Board"],
  departmentHeads: {
    HR: maricel.userId,
    Operations: ramon.userId,
    Procurement: arnel.userId,
  },
};
const TODAY = "2026-12-08";
const contextFor = (extra = {}) => ({
  people: PEOPLE,
  dropdown: DROPDOWN,
  leaves: [],
  todayKey: TODAY,
  others: new Map(),
  ...extra,
});
const replace = (people, ...changed) =>
  people.map(
    (one) => changed.find((other) => other.userId === one.userId) ?? one,
  );
const short = (who) => ({
  userId: String(who.userId),
  name: who.name,
  employeeId: who.employeeId,
  active: true,
});

describe("AP2 to AP6: an approver and a default reliever", () => {
  const context = contextFor();
  const check = (who, body, extra) =>
    checkApprovers(who.userId, body, extra ? contextFor(extra) : context);

  it("AP2: the employee must be an Active employee", () => {
    for (const userId of [liza.userId, id(), "not-an-id", undefined]) {
      expect(checkApprovers(userId, { approverId: null }, context)).toEqual(
        refusal(404, "Employee not found."),
      );
    }
  });

  it("AP3: an Active employee of the same department, in any case or spacing", () => {
    expect(check(angelica, { approverId: String(paolo.userId) })).toEqual({
      changes: { approverId: paolo.userId },
    });
    expect(check(rowena, { approverId: String(oscar.userId) })).toEqual({
      changes: { approverId: oscar.userId },
    });
    // The HR head as an HR employee's approver is allowed (example 5)
    expect(check(angelica, { approverId: maricel.userId })).toEqual({
      changes: { approverId: maricel.userId },
    });
  });

  it("AP3: not another department, a resigned or unknown person, or the employee", () => {
    const pick = refusal(
      400,
      "Pick an active employee of the HR department as the approver.",
    );
    for (const approverId of [
      String(rowena.userId),
      String(celia.userId),
      String(liza.userId),
      String(id()),
      "nope",
      "",
      42,
      { $ne: null },
    ]) {
      expect([approverId, check(angelica, { approverId })]).toEqual([
        approverId,
        pick,
      ]);
    }
    expect(check(angelica, { approverId: String(angelica.userId) })).toEqual(
      refusal(400, "An employee can't be their own approver."),
    );
    // No department: nobody shares it
    expect(check(nora, { approverId: String(rowena.userId) })).toEqual(
      refusal(
        400,
        "Pick an active employee of the same department as the approver.",
      ),
    );
  });

  it("AP4: the default reliever passes the same checks, with 'reliever'", () => {
    expect(check(rowena, { relieverId: String(oscar.userId) })).toEqual({
      changes: { relieverId: oscar.userId },
    });
    expect(check(rowena, { relieverId: String(paolo.userId) })).toEqual(
      refusal(
        400,
        "Pick an active employee of the Operations department as the reliever.",
      ),
    );
    expect(check(rowena, { relieverId: String(liza.userId) })).toEqual(
      refusal(
        400,
        "Pick an active employee of the Operations department as the reliever.",
      ),
    );
    expect(check(rowena, { relieverId: String(rowena.userId) })).toEqual(
      refusal(400, "An employee can't be their own reliever."),
    );
  });

  it("AP4: a department head and a Board member may have a default reliever", () => {
    expect(check(ramon, { relieverId: rowena.userId })).toEqual({
      changes: { relieverId: rowena.userId },
    });
    expect(check(maricel, { relieverId: paolo.userId })).toEqual({
      changes: { relieverId: paolo.userId },
    });
    expect(check(celia, { relieverId: clara.userId })).toEqual({
      changes: { relieverId: clara.userId },
    });
  });

  it("AP5: no approver for a Board member, a department head or the HR head", () => {
    const board = refusal(
      400,
      "Board members' requests are decided by the President.",
    );
    expect(check(celia, { approverId: clara.userId })).toEqual(board);
    expect(check(gregorio, { approverId: clara.userId })).toEqual(board);
    expect(check(clara, { approverId: celia.userId })).toEqual(board);
    const head = refusal(
      400,
      "A department head's filings go to the Vice President.",
    );
    expect(check(ramon, { approverId: rowena.userId })).toEqual(head);
    expect(check(maricel, { approverId: paolo.userId })).toEqual(head);
    expect(check(arnel, { approverId: carlo.userId })).toEqual(head);
  });

  it("AP5: clearing one is always allowed (a head may still carry an old one)", () => {
    expect(check(ramon, { approverId: null })).toEqual({
      changes: { approverId: null },
    });
    expect(check(celia, { approverId: null })).toEqual({
      changes: { approverId: null },
    });
  });

  it("AP6: a field left out stays; null clears; nothing sent is refused", () => {
    expect(check(rowena, { relieverId: null })).toEqual({
      changes: { relieverId: null },
    });
    expect(
      check(rowena, { approverId: oscar.userId, relieverId: null }),
    ).toEqual({ changes: { approverId: oscar.userId, relieverId: null } });
    for (const body of [{}, undefined, null, "x", { other: 1 }]) {
      expect(check(rowena, body)).toEqual(
        refusal(400, "Pick an approver or a default reliever to save."),
      );
    }
  });

  it("refuses the whole save when either link is wrong", () => {
    expect(
      check(rowena, {
        approverId: oscar.userId,
        relieverId: paolo.userId,
      }),
    ).toEqual(
      refusal(
        400,
        "Pick an active employee of the Operations department as the reliever.",
      ),
    );
  });

  it("the update sets ids and unsets nulls, so a cleared link reads as never set", () => {
    expect(linkUpdate({ approverId: paolo.userId, relieverId: null })).toEqual({
      $set: { "general.jobDescription.approverId": paolo.userId },
      $unset: { "general.jobDescription.relieverId": "" },
    });
    expect(linkUpdate({ approverId: null })).toEqual({
      $unset: { "general.jobDescription.approverId": "" },
    });
    expect(MESSAGES.saved).toBe("Approvers saved.");
    // Revision 7: no stand-in messages are left
    expect(Object.keys(MESSAGES).join(" ")).not.toMatch(/standIn/);
  });
});

describe("what Settings > Approvers shows", () => {
  it("fixed rows: the President, the Vice President, the Board, heads and the HR head", () => {
    const context = contextFor();
    expect(
      PEOPLE.map((who) => [who.name, fixedOf(who, context)]),
    ).toEqual([
      ["Gregorio Esguerra", "president"],
      ["Celia Navarro", "vice-president"],
      ["Clara Board", "board"],
      ["Maricel Santos", "head"],
      ["Angelica Ramos", null],
      ["Paolo Garcia", null],
      ["Ramon Domingo", "head"],
      ["Rowena Aquino", null],
      ["Oscar Lim", null],
      ["Arnel Reyes", "head"],
      ["Carlo Mercado", null],
      ["Nora Blank", null],
    ]);
  });

  it("names a stored person who is no longer Active, and drops an unknown id", () => {
    const others = new Map([
      [String(liza.userId), { name: "Liza Fernandez", employeeId: "AC-013" }],
    ]);
    const context = contextFor({ others });
    expect(shortPerson(liza.userId, context)).toEqual({
      userId: String(liza.userId),
      name: "Liza Fernandez",
      employeeId: "AC-013",
      active: false,
    });
    expect(shortPerson(id(), context)).toBeNull();
    expect(shortPerson(null, context)).toBeNull();
    expect(shortPerson(paolo.userId, context)).toEqual(short(paolo));
  });

  it("a row: links, fixed, and the calling Admin's own employee; no stand-in or filing chain (decided w)", () => {
    const linked = {
      ...angelica,
      approverId: paolo.userId,
      relieverId: paolo.userId,
      // A stand-in left in an old record is not shown
      standIn: { userId: paolo.userId, from: day(TODAY), to: day(TODAY) },
    };
    const context = contextFor({ people: replace(PEOPLE, linked) });
    const rhea = { _id: id(), role: "Admin", linkedEmployeeId: angelica.userId };
    const row = approverRow(linked, context, rhea);
    expect(row).toEqual({
      userId: String(angelica.userId),
      name: "Angelica Ramos",
      employeeId: angelica.employeeId,
      department: "HR",
      position: "HR Staff",
      approver: short(paolo),
      reliever: short(paolo),
      fixed: null,
      ownRecord: true,
    });
    expect(approverRow(linked, context, { _id: id(), role: "Super Admin" }).ownRecord).toBe(
      false,
    );
    // No pay or other private field
    expect(Object.keys(row).sort()).toEqual(
      [
        "approver",
        "department",
        "employeeId",
        "fixed",
        "name",
        "ownRecord",
        "position",
        "reliever",
        "userId",
      ].sort(),
    );
  });

  it("candidates: every Active employee with their department", () => {
    expect(candidateRows([paolo, rowena])).toEqual([
      {
        userId: String(paolo.userId),
        name: "Paolo Garcia",
        employeeId: paolo.employeeId,
        department: "HR",
      },
      {
        userId: String(rowena.userId),
        name: "Rowena Aquino",
        employeeId: rowena.employeeId,
        department: "Operations",
      },
    ]);
  });
});

// ---- The database: the loaders, and AP8 through Edit Employee ----

describe("the database", () => {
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
    return { ...who, name: fullName, employeeId };
  };
  const link = (who, fields) =>
    Settings.updateOne(
      { userId: who.id },
      {
        $set: Object.fromEntries(
          Object.entries(fields).map(([field, value]) => [
            `general.jobDescription.${field}`,
            value,
          ]),
        ),
      },
    );
  // A leave stored straight in the collection, so it can name a reliever before F1 adds
  // `relieverId` to the leave model
  const storedLeave = (who, from, to, extra = {}) =>
    LeaveApplication.collection.insertOne({
      userId: new mongoose.Types.ObjectId(who.id),
      leaveType: "Vacation Leave",
      leaveDetails: "Away",
      startDate: day(from),
      endDate: day(to),
      status: "Approved",
      appliedAt: new Date("2026-12-01T01:00:00Z"),
      ...extra,
    });
  // Each person's stored links, by name: [approver, default reliever]
  const storedLinks = async () => {
    const names = new Map(
      Object.values(db).map((who) => [who.id, who.name.split(" ")[0]]),
    );
    const docs = await Settings.find({}).lean();
    const out = {};
    for (const doc of docs) {
      const job = doc.general?.jobDescription || {};
      const of = (value) => (value ? names.get(String(value)) : null);
      out[names.get(String(doc.userId))] = [
        of(job.approverId),
        of(job.relieverId),
      ];
    }
    return out;
  };
  const edit = (who, body, caller = boss) =>
    request(app)
      .put(`/api/employee/edit-employee-via-admin/${who.id}`)
      .set({ Authorization: `Bearer ${caller.token}` })
      .send(body);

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
      pageAccess: ["employees"],
    });
    db.celia = await employee("cnavarro", "Celia Navarro", "Board", "Vice President");
    db.maricel = await employee("msantos", "Maricel Santos", "HR", "HR Head");
    db.angelica = await employee("aramos", "Angelica Ramos", "HR", "HR Staff");
    db.paolo = await employee("pgarcia", "Paolo Garcia", "HR", "HR Staff");
    db.ramon = await employee("rdomingo", "Ramon Domingo", "Operations", "Project In-Charge");
    db.rowena = await employee("raquino", "Rowena Aquino", "Operations", "Foreman");
    db.oscar = await employee("olim", "Oscar Lim", "Operations", "Foreman");
    db.liza = await employee("lfernandez", "Liza Fernandez", "HR", "HR Staff", "Resigned");
    await Dropdown.create({
      departments: ["HR", "Operations", "Marketing", "Board"],
      departmentHeads: { HR: db.maricel.id, Operations: db.ramon.id },
    });
    // Rowena: approver and reliever Oscar. Oscar: approver and reliever Rowena. Ramon's
    // reliever Rowena. In HR, Angelica's approver Paolo and reliever Liza (resigned),
    // Maricel's reliever Paolo.
    await link(db.rowena, { approverId: db.oscar.id, relieverId: db.oscar.id });
    await link(db.oscar, { approverId: db.rowena.id, relieverId: db.rowena.id });
    await link(db.ramon, { relieverId: db.rowena.id });
    await link(db.angelica, { approverId: db.paolo.id, relieverId: db.liza.id });
    await link(db.maricel, { relieverId: db.paolo.id });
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

  const BEFORE = {
    Celia: [null, null],
    Maricel: [null, "Paolo"],
    Angelica: ["Paolo", "Liza"],
    Paolo: [null, null],
    Ramon: [null, "Rowena"],
    Rowena: ["Oscar", "Oscar"],
    Oscar: ["Rowena", "Rowena"],
    Liza: [null, null],
  };

  it("peopleWithLinks: the Active employees with their stored links; a stand-in left in an old record is not read", async () => {
    // A stand-in stored before R3b (the model no longer has the field)
    await Settings.collection.updateOne(
      { userId: new mongoose.Types.ObjectId(db.rowena.id) },
      {
        $set: {
          "general.jobDescription.standIn": {
            userId: new mongoose.Types.ObjectId(db.oscar.id),
            from: day("2026-12-07"),
            to: day("2026-12-09"),
          },
        },
      },
    );
    const people = await peopleWithLinks();
    const rowena = people.find((who) => who.name === "Rowena Aquino");
    expect(String(rowena.approverId)).toBe(db.oscar.id);
    expect(String(rowena.relieverId)).toBe(db.oscar.id);
    expect(rowena).not.toHaveProperty("standIn");
    const paolo = people.find((who) => who.name === "Paolo Garcia");
    expect(paolo).toMatchObject({ approverId: null, relieverId: null });
    expect(people.map((who) => who.name)).not.toContain("Liza Fernandez");
  });

  it("loadApprovalContext: only the Approved leaves covering the day", async () => {
    const leave = (who, from, to, status = "Approved") =>
      LeaveApplication.create({
        userId: who.id,
        leaveType: "Vacation Leave",
        leaveDetails: "Away",
        startDate: day(from),
        endDate: day(to),
        status,
      });
    await leave(db.maricel, "2026-12-07", "2026-12-09");
    await leave(db.paolo, "2026-12-08", "2026-12-08", "Pending");
    await leave(db.ramon, "2026-12-09", "2026-12-10");
    await leave(db.oscar, "2026-12-01", "2026-12-07");
    const context = await loadApprovalContext("2026-12-08");
    expect(context.todayKey).toBe("2026-12-08");
    expect(context.leaves.map((one) => String(one.userId))).toEqual([
      db.maricel.id,
    ]);
    // Filed before F1: no reliever named, and when it was filed
    expect(context.leaves[0].relieverId).toBeUndefined();
    expect(context.leaves[0].appliedAt).toBeInstanceOf(Date);
    expect(context.dropdown.departments).toContain("Operations");
    expect(context.people).toHaveLength(7);
  });

  it("RA2: loadApprovalContext gives each leave's reliever, and the leave's reliever acts for the HR head before her default one", async () => {
    // Maricel's default reliever is Paolo; her leave names Angelica
    await storedLeave(db.maricel, "2026-12-07", "2026-12-09", {
      relieverId: new mongoose.Types.ObjectId(db.angelica.id),
    });
    const context = await loadApprovalContext("2026-12-08");
    expect(context.leaves).toHaveLength(1);
    expect(String(context.leaves[0].relieverId)).toBe(db.angelica.id);
    expect(context.leaves[0].appliedAt).toEqual(new Date("2026-12-01T01:00:00Z"));
    const rowena = context.people.find((who) => who.name === "Rowena Aquino");
    const { holder, actor, relieving } = stepActor(STAGES.HR_HEAD, rowena, context);
    expect([holder.name, actor.name, relieving]).toEqual([
      "Maricel Santos",
      "Angelica Ramos",
      true,
    ]);
    // On Dec 10 she is back
    const back = await loadApprovalContext("2026-12-10");
    expect(stepActor(STAGES.HR_HEAD, rowena, back).actor.name).toBe("Maricel Santos");
  });

  it("RA2: a stored leave naming none falls to the default reliever read from Settings", async () => {
    await storedLeave(db.maricel, "2026-12-07", "2026-12-09", { relieverId: null });
    const context = await loadApprovalContext("2026-12-08");
    const rowena = context.people.find((who) => who.name === "Rowena Aquino");
    expect(stepActor(STAGES.HR_HEAD, rowena, context).actor.name).toBe("Paolo Garcia");
  });

  it("linkedPeople: names the stored people who are no longer Active", async () => {
    const others = await linkedPeople(await peopleWithLinks());
    expect([...others.entries()]).toEqual([
      [db.liza.id, { name: "Liza Fernandez", employeeId: db.liza.employeeId }],
    ]);
  });

  it("AP8: releaseApproverLinks clears the person's own links and every place they were someone else's", async () => {
    expect(await storedLinks()).toEqual(BEFORE);
    await releaseApproverLinks(db.rowena.id);
    expect(await storedLinks()).toEqual({
      ...BEFORE,
      Ramon: [null, null],
      Rowena: [null, null],
      Oscar: [null, null],
    });
  });

  it("AP8: Edit Employee moving Rowena to Marketing clears her links both ways", async () => {
    const res = await edit(db.rowena, { department: "Marketing" });
    expect(res.status).toBe(200);
    expect(await storedLinks()).toEqual({
      ...BEFORE,
      Ramon: [null, null],
      Rowena: [null, null],
      Oscar: [null, null],
    });
  });

  it("AP8 (decided ee, RA3): moving Paolo clears only Paolo's places; the reliever named on a leave stays, and acts for nobody", async () => {
    await storedLeave(db.maricel, "2026-12-07", "2026-12-09", {
      relieverId: new mongoose.Types.ObjectId(db.paolo.id),
    });
    const res = await edit(db.paolo, { department: "Operations" }, rhea);
    expect(res.status).toBe(200);
    expect(await storedLinks()).toEqual({
      ...BEFORE,
      Maricel: [null, null],
      Angelica: [null, "Liza"],
    });
    const [herLeave] = await LeaveApplication.collection.find({}).toArray();
    expect(String(herLeave.relieverId)).toBe(db.paolo.id);
    // Paolo is in Operations now: Maricel's step waits
    const context = await loadApprovalContext("2026-12-08");
    const rowena = context.people.find((who) => who.name === "Rowena Aquino");
    expect(stepActor(STAGES.HR_HEAD, rowena, context)).toMatchObject({
      holder: { name: "Maricel Santos" },
      actor: null,
    });
  });

  it("AP8: a move to no department clears the links too", async () => {
    const res = await edit(db.oscar, { department: "" });
    expect(res.status).toBe(200);
    expect(await storedLinks()).toEqual({
      ...BEFORE,
      Rowena: [null, null],
      Oscar: [null, null],
    });
  });

  it("AP8: not an edit that keeps the department (in any case or spacing), leaves it out, or is refused", async () => {
    for (const [who, body, status] of [
      [db.rowena, { department: "Operations" }, 200],
      [db.rowena, { department: "  operations " }, 200],
      [db.rowena, { position: "Lead Foreman" }, 200],
      [db.rowena, { department: "Marketing", position: "Vice President" }, 409],
      [db.rowena, { department: "Marketing", basicPay: -5 }, 400],
    ]) {
      const res = await edit(who, body);
      expect([body, res.status]).toEqual([body, status]);
    }
    expect(await storedLinks()).toEqual(BEFORE);
  });
});
