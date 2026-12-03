// Each employee's approver, default reliever and stand-in (approvers and roles plan,
// PR R3; utils/approverLinks.js): the approver and reliever checks AP2 to AP6, what
// Settings > Approvers and the Stand-ins list show (the filing chain today, the fixed
// rows, stand-in days), and AP8: a department move clears the links both ways, through
// Edit Employee. The people are the plan's sample company (section 2.7). The routes are
// in approversApi.test.js; R2's stand-in rules are in approvers.test.js.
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
const {
  MESSAGES,
  checkApprovers,
  linkUpdate,
  shortPerson,
  standInView,
  fixedOf,
  chainView,
  approverRow,
  candidateRows,
  standInRows,
  standInCandidates,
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
  standIn: null,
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
    expect(linkUpdate({ standIn: null })).toEqual({
      $unset: { "general.jobDescription.standIn": "" },
    });
    expect(MESSAGES.saved).toBe("Approvers saved.");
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

  const steps = (who, context) =>
    chainView(who, context).map((step) => [
      step.stage,
      step.holder?.name ?? null,
      step.actor?.name ?? null,
      step.standingIn,
      step.samePerson,
    ]);

  it("example 1: a regular employee, head, HR head, VP", () => {
    expect(steps(rowena, contextFor())).toEqual([
      ["Head", "Ramon Domingo", "Ramon Domingo", false, false],
      ["HrHead", "Maricel Santos", "Maricel Santos", false, false],
      ["VicePresident", "Celia Navarro", "Celia Navarro", false, false],
    ]);
    expect(chainView(rowena, contextFor())[0]).toEqual({
      stage: "Head",
      label: "Department head",
      holder: short(ramon),
      actor: short(ramon),
      standingIn: false,
      samePerson: false,
    });
  });

  it("examples 3 to 5: HR staff, with no approver, Paolo, or Maricel (asked once)", () => {
    expect(steps(angelica, contextFor())).toEqual([
      ["HrHead", "Maricel Santos", "Maricel Santos", false, false],
      ["VicePresident", "Celia Navarro", "Celia Navarro", false, false],
    ]);
    const withPaolo = { ...angelica, approverId: paolo.userId };
    expect(steps(withPaolo, contextFor())).toEqual([
      ["Approver", "Paolo Garcia", "Paolo Garcia", false, false],
      ["HrHead", "Maricel Santos", "Maricel Santos", false, false],
      ["VicePresident", "Celia Navarro", "Celia Navarro", false, false],
    ]);
    const withMaricel = { ...angelica, approverId: maricel.userId };
    expect(steps(withMaricel, contextFor())).toEqual([
      ["Approver", "Maricel Santos", "Maricel Santos", false, false],
      ["HrHead", "Maricel Santos", "Maricel Santos", false, true],
      ["VicePresident", "Celia Navarro", "Celia Navarro", false, false],
    ]);
  });

  it("examples 6 and 7: the HR head away, with and without a stand-in", () => {
    const away = [
      {
        userId: maricel.userId,
        status: "Approved",
        startDate: day("2026-12-07"),
        endDate: day("2026-12-09"),
      },
    ];
    const covered = {
      ...maricel,
      standIn: {
        userId: paolo.userId,
        from: day("2026-12-07"),
        to: day("2026-12-09"),
      },
    };
    expect(
      steps(
        rowena,
        contextFor({ leaves: away, people: replace(PEOPLE, covered) }),
      )[1],
    ).toEqual(["HrHead", "Maricel Santos", "Paolo Garcia", true, false]);
    expect(steps(rowena, contextFor({ leaves: away }))[1]).toEqual([
      "HrHead",
      "Maricel Santos",
      null,
      false,
      false,
    ]);
  });

  it("examples 9, 10 and 14: a head and the HR head go to the VP; the VP and President have none", () => {
    expect(steps(ramon, contextFor())).toEqual([
      ["VicePresident", "Celia Navarro", "Celia Navarro", false, false],
    ]);
    expect(steps(maricel, contextFor())).toEqual([
      ["VicePresident", "Celia Navarro", "Celia Navarro", false, false],
    ]);
    expect(chainView(celia, contextFor())).toEqual([]);
    expect(chainView(gregorio, contextFor())).toEqual([]);
    expect(steps(clara, contextFor())).toEqual([
      ["President", "Gregorio Esguerra", "Gregorio Esguerra", false, false],
    ]);
  });

  it("a new head shows in the chain at once (decided g)", () => {
    const dropdown = {
      ...DROPDOWN,
      departmentHeads: { ...DROPDOWN.departmentHeads, Operations: oscar.userId },
    };
    expect(steps(rowena, contextFor({ dropdown }))[0]).toEqual([
      "Head",
      "Oscar Lim",
      "Oscar Lim",
      false,
      false,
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

  it("a stand-in by its days: current, still to come, or ended", () => {
    const context = contextFor();
    const view = (from, to) =>
      standInView({ userId: paolo.userId, from: day(from), to: day(to) }, context);
    expect(view("2026-12-07", "2026-12-09")).toEqual({
      ...short(paolo),
      from: "2026-12-07",
      to: "2026-12-09",
      current: true,
      ended: false,
    });
    expect(view("2026-12-08", "2026-12-08")).toMatchObject({
      current: true,
      ended: false,
    });
    expect(view("2026-12-09", "2026-12-11")).toMatchObject({
      current: false,
      ended: false,
    });
    expect(view("2026-12-01", "2026-12-07")).toMatchObject({
      current: false,
      ended: true,
    });
    expect(standInView(null, context)).toBeNull();
    // A stand-in who has since resigned and isn't known
    expect(
      standInView(
        { userId: liza.userId, from: day(TODAY), to: day(TODAY) },
        context,
      ),
    ).toMatchObject({ userId: String(liza.userId), name: "", active: false });
  });

  it("a row: links, stand-in, fixed, chain, and the calling Admin's own employee", () => {
    const linked = {
      ...angelica,
      approverId: paolo.userId,
      relieverId: paolo.userId,
      standIn: { userId: paolo.userId, from: day(TODAY), to: day(TODAY) },
    };
    const context = contextFor({ people: replace(PEOPLE, linked) });
    const rhea = { _id: id(), role: "Admin", linkedEmployeeId: angelica.userId };
    const row = approverRow(linked, context, rhea);
    expect(row).toMatchObject({
      userId: String(angelica.userId),
      name: "Angelica Ramos",
      department: "HR",
      position: "HR Staff",
      approver: short(paolo),
      reliever: short(paolo),
      standIn: { ...short(paolo), from: TODAY, to: TODAY, current: true },
      fixed: null,
      ownRecord: true,
    });
    expect(row.chain.map((step) => step.stage)).toEqual([
      "Approver",
      "HrHead",
      "VicePresident",
    ]);
    expect(approverRow(linked, context, { _id: id(), role: "Super Admin" }).ownRecord).toBe(
      false,
    );
    // No pay or other private field
    expect(Object.keys(row).sort()).toEqual(
      [
        "approver",
        "chain",
        "department",
        "employeeId",
        "fixed",
        "name",
        "ownRecord",
        "position",
        "reliever",
        "standIn",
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

describe("the Stand-ins list (SI1, SI4, AP7)", () => {
  const names = (rows) => rows.map((row) => row.name);
  const main = { _id: id(), role: "Super Admin" };
  const rhea = { _id: id(), role: "Admin" };
  const asCaller = (who) => ({ _id: who.userId, role: "Employee" });

  it("the main account and an Admin with the tick: everyone but the Board", () => {
    const all = names(
      PEOPLE.filter((who) => who.department !== "Board"),
    );
    expect(names(standInRows(main, contextFor()))).toEqual(all);
    expect(
      names(standInRows(rhea, contextFor({ canManageApprovers: true }))),
    ).toEqual(all);
  });

  it("not an Admin's own linked employee, and nobody for an Admin without the tick", () => {
    const linked = { ...rhea, linkedEmployeeId: rowena.userId };
    expect(
      names(standInRows(linked, contextFor({ canManageApprovers: true }))),
    ).not.toContain("Rowena Aquino");
    expect(standInRows(rhea, contextFor())).toEqual([]);
  });

  it("a head: their own department's people, themselves included; anyone else: nobody", () => {
    expect(names(standInRows(asCaller(ramon), contextFor()))).toEqual([
      "Ramon Domingo",
      "Rowena Aquino",
      "Oscar Lim",
    ]);
    expect(names(standInRows(asCaller(maricel), contextFor()))).toEqual([
      "Maricel Santos",
      "Angelica Ramos",
      "Paolo Garcia",
    ]);
    for (const who of [rowena, paolo, celia, gregorio, nora]) {
      expect(standInRows(asCaller(who), contextFor())).toEqual([]);
    }
  });

  it("the colleagues who may be picked: the departments listed, nobody else", () => {
    const rows = standInRows(asCaller(ramon), contextFor());
    expect(standInCandidates(rows, PEOPLE).map((row) => row.name)).toEqual([
      "Ramon Domingo",
      "Rowena Aquino",
      "Oscar Lim",
    ]);
    expect(standInCandidates([], PEOPLE)).toEqual([]);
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
  const standIn = (who, from = "2026-12-07", to = "2099-12-31") => ({
    userId: who.id,
    from: day(from),
    to: day(to),
  });
  // Each person's stored links, by name: [approver, reliever, stand-in]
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
        of(job.standIn?.userId),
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
    // Rowena: approver, reliever and stand-in Oscar. Oscar: approver and reliever
    // Rowena. Ramon's stand-in Rowena. In HR, Angelica's approver Paolo and reliever
    // Liza (resigned), Maricel's stand-in Paolo.
    await link(db.rowena, {
      approverId: db.oscar.id,
      relieverId: db.oscar.id,
      standIn: standIn(db.oscar),
    });
    await link(db.oscar, { approverId: db.rowena.id, relieverId: db.rowena.id });
    await link(db.ramon, { standIn: standIn(db.rowena) });
    await link(db.angelica, { approverId: db.paolo.id, relieverId: db.liza.id });
    await link(db.maricel, { standIn: standIn(db.paolo) });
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
    Celia: [null, null, null],
    Maricel: [null, null, "Paolo"],
    Angelica: ["Paolo", "Liza", null],
    Paolo: [null, null, null],
    Ramon: [null, null, "Rowena"],
    Rowena: ["Oscar", "Oscar", "Oscar"],
    Oscar: ["Rowena", "Rowena", null],
    Liza: [null, null, null],
  };

  it("peopleWithLinks: the Active employees with their stored links", async () => {
    const people = await peopleWithLinks();
    const rowena = people.find((who) => who.name === "Rowena Aquino");
    expect(String(rowena.approverId)).toBe(db.oscar.id);
    expect(String(rowena.relieverId)).toBe(db.oscar.id);
    expect(String(rowena.standIn.userId)).toBe(db.oscar.id);
    const paolo = people.find((who) => who.name === "Paolo Garcia");
    expect(paolo).toMatchObject({ approverId: null, relieverId: null, standIn: null });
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
    expect(context.dropdown.departments).toContain("Operations");
    expect(context.people).toHaveLength(7);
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
      Ramon: [null, null, null],
      Rowena: [null, null, null],
      Oscar: [null, null, null],
    });
  });

  it("AP8: Edit Employee moving Rowena to Marketing clears her links both ways", async () => {
    const res = await edit(db.rowena, { department: "Marketing" });
    expect(res.status).toBe(200);
    expect(await storedLinks()).toEqual({
      ...BEFORE,
      Ramon: [null, null, null],
      Rowena: [null, null, null],
      Oscar: [null, null, null],
    });
  });

  it("AP8: an Admin with the Employees tick moving Paolo clears only Paolo's places", async () => {
    const res = await edit(db.paolo, { department: "Operations" }, rhea);
    expect(res.status).toBe(200);
    expect(await storedLinks()).toEqual({
      ...BEFORE,
      Maricel: [null, null, null],
      Angelica: [null, "Liza", null],
    });
  });

  it("AP8: a move to no department clears the links too", async () => {
    const res = await edit(db.oscar, { department: "" });
    expect(res.status).toBe(200);
    expect(await storedLinks()).toEqual({
      ...BEFORE,
      Rowena: [null, null, null],
      Oscar: [null, null, null],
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
