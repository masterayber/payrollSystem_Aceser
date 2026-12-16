// Department heads through the API (pay change approval, PR B1): who may read and set
// them, every refusal, the slots a move, a resignation or a delete empties, one Vice
// President and one President (Add, Edit, Reinstate, approve sign-up), the protected
// values, a department rename that carries its head and employees, the activity log
// entries, and scripts/seedDepartmentHeads.js. The pure rules are in
// departmentHeads.test.js.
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
const { pagesForRole } = require("../config/pages");
const { releaseHeadSlots } = require("../utils/departmentHeads");
const {
  HEADS,
  planDepartmentHeads,
  applyDepartmentHeads,
  seedDepartmentHeads,
} = require("../scripts/seedDepartmentHeads");

const ADMIN_PAGE_KEYS = pagesForRole("Admin").map((page) => page.key);
const DENIED = {
  message: "You do not have access to this page",
  code: "PAGE_ACCESS_DENIED",
};
const OWN_RECORD = {
  message: "You can't act on your own employee record.",
  code: "OWN_EMPLOYEE_RECORD",
};
const VP_TAKEN = {
  message:
    "Celia Navarro is already the Vice President. Change their position first.",
};
const PRESIDENT_TAKEN = {
  message:
    "Gregorio Esguerra is already the President. Change their position first.",
};

const LISTS = "/api/dropdownOption";
const HEADS_URL = `${LISTS}/department-heads`;
const headUrl = (department) =>
  `${HEADS_URL}/${encodeURIComponent(department)}`;
const EDIT = (id) => `/api/employee/edit-employee-via-admin/${id}`;
const RESIGN = (id) => `/api/employee/employees/${id}/resign`;
const REINSTATE = (id) => `/api/employee/employees/${id}/reinstate`;
const APPROVE = (id) => `/api/auth/users/${id}/status`;

let mongo;
let boss;
let rhea;
let gregorio;
let celia;
let maricel;
let angelica;
let ramon;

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

const jobRecord = (userId, department, position) =>
  Settings.create({
    userId,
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

let lastNumber = 0;
const employee = async (
  username,
  fullName,
  department,
  position,
  status = "Active",
) => {
  const [firstName, lastName] = fullName.split(" ");
  lastNumber += 1;
  const employeeId = `AC-${String(lastNumber).padStart(3, "0")}`;
  const person = await account({ username, role: "Employee", status });
  await Employee.create({
    userId: person.id,
    firstName,
    lastName,
    employeeId,
    email: person.user.email,
    role: "Employee",
  });
  await jobRecord(person.id, department, position);
  return {
    ...person,
    employeeId,
    shape: { userId: person.id, name: fullName, employeeId, position },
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

const DEPARTMENTS = [
  "HR",
  "Operations",
  "Logistics & Procurement",
  "Accounting",
  "Board",
];

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});

beforeEach(async () => {
  lastNumber = 0;
  boss = await account({ username: "admin", role: "Super Admin" });
  gregorio = await employee(
    "gesguerra",
    "Gregorio Esguerra",
    "Board",
    "President",
  );
  celia = await employee("cnavarro", "Celia Navarro", "Board", "Vice President");
  maricel = await employee("msantos", "Maricel Santos", "HR", "HR Head");
  angelica = await employee("aramos", "Angelica Ramos", "HR", "HR Staff");
  ramon = await employee(
    "rdomingo",
    "Ramon Domingo",
    "Operations",
    "Project In-Charge",
  );
  rhea = await admin("hr.rhea", ADMIN_PAGE_KEYS);
  await Dropdown.create({
    designations: ["Head Office"],
    departments: DEPARTMENTS,
    employmentTypes: ["Probationary"],
    positions: {
      HR: ["HR Head", "HR Staff"],
      Operations: ["Project In-charge", "Foreman"],
      "Logistics & Procurement": ["Logistics Head"],
      Accounting: ["Accounting Head"],
      Board: ["Vice President", "President", "Clerk"],
    },
  });
});

afterEach(async () => {
  jest.restoreAllMocks();
  // Since C7b an added employee's first pay waits for approval: cleared so it can't
  // trip a later test's pay change locks
  await Promise.all(
    [User, Employee, Settings, Dropdown, ActivityLog, PayChangeRequest].map((Model) =>
      Model.deleteMany({}),
    ),
  );
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

const call = (method, url, who, body) => {
  let req = request(app)[method](url);
  if (who) req = req.set({ Authorization: `Bearer ${who.token}` });
  return body === undefined ? req : req.send(body);
};
const expectReply = (res, status, body) =>
  expect([res.status, res.body]).toEqual([status, body]);
const quiet = () => jest.spyOn(console, "error").mockImplementation(() => {});

const setHead = (department, person) =>
  Dropdown.updateOne(
    {},
    { $set: { [`departmentHeads.${department}`]: person.user._id } },
  );
// What is stored: { department: account id }
const storedHeads = async () => {
  const { departmentHeads = {} } = await Dropdown.findOne().lean();
  return Object.fromEntries(
    Object.entries(departmentHeads).map(([key, id]) => [key, String(id)]),
  );
};
// Who heads a department, as the screen is told
const headShown = async (department) => {
  const res = await call("get", HEADS_URL, boss);
  return res.body.heads.find((row) => row.department === department).head;
};
const jobOf = async (person) =>
  (await Settings.findOne({ userId: person.id }).lean()).general.jobDescription;
const statusOf = async (person) => (await User.findById(person.id).lean()).status;
const logEntries = async () =>
  (await ActivityLog.find().sort({ at: 1, _id: 1 }).lean()).map(
    ({ action, group, targetName, note, changed }) => ({
      action,
      group,
      targetName,
      note,
      changed,
    }),
  );
const missingId = () => String(new mongoose.Types.ObjectId());

describe("GET /department-heads", () => {
  it("any Admin reads it, whatever its ticks, and so does the Super Admin; an Employee and a signed-out caller don't", async () => {
    const noTicks = await admin("hr.none", []);
    for (const who of [boss, rhea, noTicks]) {
      expect((await call("get", HEADS_URL, who)).status).toBe(200);
    }
    expectReply(await call("get", HEADS_URL, maricel), 403, {
      message: "Admin access required",
    });
    expect((await call("get", HEADS_URL)).status).toBe(401);
  });

  it("gives each department's head and who may be picked; the Board shows the President", async () => {
    await setHead("HR", maricel);
    expectReply(await call("get", HEADS_URL, rhea), 200, {
      heads: [
        {
          department: "HR",
          headedByPresident: false,
          head: maricel.shape,
          candidates: [angelica.shape, maricel.shape],
        },
        {
          department: "Operations",
          headedByPresident: false,
          head: null,
          candidates: [ramon.shape],
        },
        {
          department: "Logistics & Procurement",
          headedByPresident: false,
          head: null,
          candidates: [],
        },
        {
          department: "Accounting",
          headedByPresident: false,
          head: null,
          candidates: [],
        },
        {
          department: "Board",
          headedByPresident: true,
          head: gregorio.shape,
          candidates: [],
        },
      ],
    });
    // Reading writes nothing
    expect(await logEntries()).toEqual([]);
  });

  it("carries no pay", async () => {
    const res = await call("get", HEADS_URL, boss);
    expect(JSON.stringify(res.body)).not.toMatch(/43210|basicPay/);
  });

  it("leaves out people who aren't Active and admin accounts", async () => {
    await employee("lfer", "Liza Fernandez", "HR", "HR Staff", "Resigned");
    await employee("pnew", "Pia New", "HR", "HR Staff", "Pending");
    await jobRecord(boss.id, "HR", "President");
    await jobRecord(rhea.id, "HR", "HR Staff");

    const { heads } = (await call("get", HEADS_URL, boss)).body;
    expect(heads[0].candidates).toEqual([angelica.shape, maricel.shape]);
    expect(heads[4].head).toEqual(gregorio.shape);
  });

  it("the Board has no head while there is no President, and the list may be empty", async () => {
    await User.updateOne({ _id: gregorio.id }, { status: "Resigned" });
    expect(await headShown("Board")).toBeNull();
    await Dropdown.deleteMany({});
    expectReply(await call("get", HEADS_URL, boss), 200, { heads: [] });
  });

  it("a server error answers 500", async () => {
    quiet();
    jest.spyOn(Dropdown, "findOne").mockImplementationOnce(() => {
      throw new Error("down");
    });
    expectReply(await call("get", HEADS_URL, boss), 500, {
      message: "Failed to fetch department heads",
    });
  });
});

describe("PUT /department-heads/:department: who may set a head", () => {
  it('needs the "Settings: Manage" tick; the Super Admin always may', async () => {
    const body = { userId: maricel.id };
    const others = ADMIN_PAGE_KEYS.filter((key) => key !== "settings-manage");
    const unticked = await admin("hr.unticked", others);
    expectReply(await call("put", headUrl("HR"), unticked, body), 403, DENIED);
    expectReply(
      await call("put", headUrl("HR"), unticked, { userId: null }),
      403,
      DENIED,
    );
    expectReply(await call("put", headUrl("HR"), maricel, body), 403, {
      message: "Admin access required",
    });
    expect((await call("put", headUrl("HR"), null, body)).status).toBe(401);
    expect(await storedHeads()).toEqual({});
    expect(await logEntries()).toEqual([]);

    const ticked = await admin("hr.ticked", ["settings-manage"]);
    expect((await call("put", headUrl("HR"), ticked, body)).status).toBe(200);
    expect(
      (await call("put", headUrl("Operations"), boss, { userId: ramon.id }))
        .status,
    ).toBe(200);
    expect(await storedHeads()).toEqual({
      HR: maricel.id,
      Operations: ramon.id,
    });
  });

  it("an Admin can't make its linked employee a head, or replace or remove it as one", async () => {
    const linked = await admin("hr.linked", ADMIN_PAGE_KEYS, {
      linkedEmployeeId: maricel.user._id,
    });
    const put = (userId) => call("put", headUrl("HR"), linked, { userId });
    expectReply(await put(maricel.id), 403, OWN_RECORD);
    expect(await storedHeads()).toEqual({});

    await setHead("HR", maricel);
    expectReply(await put(angelica.id), 403, OWN_RECORD);
    expectReply(await put(null), 403, OWN_RECORD);
    expect(await storedHeads()).toEqual({ HR: maricel.id });
    expect(await logEntries()).toEqual([]);

    // Anyone else's slot is fine, and so is this one for another Admin
    const other = await call("put", headUrl("Operations"), linked, {
      userId: ramon.id,
    });
    expect(other.status).toBe(200);
    const byRhea = await call("put", headUrl("HR"), rhea, {
      userId: angelica.id,
    });
    expect(byRhea.status).toBe(200);
  });
});

describe("PUT /department-heads/:department: setting and removing", () => {
  it("sets the head, and the reply has the message and the new rows", async () => {
    const res = await call("put", headUrl("HR"), rhea, { userId: maricel.id });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(
      "Maricel Santos is now the head of the HR department.",
    );
    expect(res.body.heads).toEqual(
      (await call("get", HEADS_URL, rhea)).body.heads,
    );
    expect(res.body.heads[0].head).toEqual(maricel.shape);
    expect(await storedHeads()).toEqual({ HR: maricel.id });
  });

  it("keeps one head per department: a new one replaces the old", async () => {
    await setHead("HR", maricel);
    await setHead("Operations", ramon);
    const res = await call("put", headUrl("HR"), rhea, { userId: angelica.id });
    expect(res.status).toBe(200);
    expect(await storedHeads()).toEqual({
      HR: angelica.id,
      Operations: ramon.id,
    });
  });

  it("removes the head with userId null", async () => {
    await setHead("HR", maricel);
    await setHead("Operations", ramon);
    const res = await call("put", headUrl("HR"), rhea, { userId: null });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("The HR department now has no head.");
    expect(res.body.heads[0].head).toBeNull();
    expect(await storedHeads()).toEqual({ Operations: ramon.id });
  });

  it('takes any department name: in other capitals, with "&", or called "edit"', async () => {
    const jerome = await employee(
      "jbautista",
      "Jerome Bautista",
      "Logistics & Procurement",
      "Logistics Head",
    );
    const edna = await employee("eedit", "Edna Edit", "edit", "Editor");
    await Dropdown.updateOne({}, { $push: { departments: "edit" } });

    for (const [department, person] of [
      [" hr ", maricel],
      ["Logistics & Procurement", jerome],
      ["edit", edna],
    ]) {
      const res = await call("put", headUrl(department), rhea, {
        userId: person.id,
      });
      expect([department, res.status]).toEqual([department, 200]);
    }
    expect(await storedHeads()).toEqual({
      HR: maricel.id,
      "Logistics & Procurement": jerome.id,
      edit: edna.id,
    });
  });

  it("logs who was set or removed, with the department, under Lists", async () => {
    await call("put", headUrl("hr"), rhea, { userId: maricel.id });
    await call("put", headUrl("HR"), boss, { userId: null });
    expect(await logEntries()).toEqual([
      {
        action: "head.set",
        group: "lists",
        targetName: maricel.record,
        note: "HR",
        changed: [],
      },
      {
        action: "head.remove",
        group: "lists",
        targetName: maricel.record,
        note: "HR",
        changed: [],
      },
    ]);
    const entries = await ActivityLog.find().lean();
    expect(entries.map(({ targetId }) => String(targetId))).toEqual([
      maricel.id,
      maricel.id,
    ]);
    expect(JSON.stringify(entries)).not.toMatch(/43210|Super Admin/);
  });

  it("shows no head, and takes a new one or a removal, when the stored person no longer qualifies", async () => {
    await setHead("HR", ramon);
    expect(await headShown("HR")).toBeNull();
    const set = await call("put", headUrl("HR"), rhea, { userId: maricel.id });
    expect(set.status).toBe(200);
    await setHead("HR", ramon);
    const removed = await call("put", headUrl("HR"), rhea, { userId: null });
    expect(removed.status).toBe(200);
    expect(await storedHeads()).toEqual({});
  });
});

describe("PUT /department-heads/:department: refusals save and log nothing", () => {
  const PICK_HR = { message: "Pick an active employee of the HR department." };
  const NOT_FOUND = { message: "Employee not found." };

  beforeEach(() => setHead("HR", maricel));

  afterEach(async () => {
    expect(await logEntries()).toEqual([]);
  });

  const refused = async (department, body, status, reply) => {
    const before = await storedHeads();
    expectReply(
      await call("put", headUrl(department), rhea, body),
      status,
      reply,
    );
    expect(await storedHeads()).toEqual(before);
  };

  it("an unknown department: 404", async () => {
    const reply = { message: "Department not found." };
    await refused("Sales", { userId: maricel.id }, 404, reply);
    await refused("Sales", { userId: null }, 404, reply);
    await refused("constructor", { userId: maricel.id }, 404, reply);
  });

  it("BD1: the Board, in any capitals, to set or to remove: 400", async () => {
    const reply = {
      message: "The Board is headed by the President.",
    };
    await refused("Board", { userId: gregorio.id }, 400, reply);
    await refused("board", { userId: celia.id }, 400, reply);
    await refused("Board", { userId: null }, 400, reply);
  });

  it("no person picked: 400", async () => {
    for (const body of [
      {},
      { userId: "" },
      { userId: 5 },
      { userId: { $ne: null } },
      { userId: [angelica.id] },
    ]) {
      await refused("HR", body, 400, PICK_HR);
    }
  });

  it("a person who doesn't exist, and an admin account exactly the same: 404", async () => {
    await jobRecord(boss.id, "HR", "HR Head");
    await jobRecord(rhea.id, "HR", "HR Head");
    for (const userId of [missingId(), "not-an-id", boss.id, rhea.id]) {
      await refused("HR", { userId }, 404, NOT_FOUND);
    }
  });

  it("someone in another department, in none, or not Active: 400", async () => {
    const none = await employee("nodept", "Nora None", "", "");
    const left = await employee("left", "Liza Left", "HR", "Staff", "Resigned");
    const waiting = await employee("new", "Pia New", "HR", "Staff", "Pending");
    const off = await employee("off", "Olga Off", "HR", "Staff", "Inactive");
    for (const person of [ramon, none, left, waiting, off]) {
      await refused("HR", { userId: person.id }, 400, PICK_HR);
    }
  });

  it("the person who already heads it, and removing a head that isn't there: 409", async () => {
    await refused("HR", { userId: maricel.id }, 409, {
      message: "Maricel Santos is already the head of the HR department.",
    });
    await refused("Operations", { userId: null }, 409, {
      message: "The Operations department has no head.",
    });
  });

  it('a department whose name has a "." or starts with "$": 400', async () => {
    await Dropdown.updateOne(
      {},
      { $push: { departments: { $each: ["St. Mary", "$ales"] } } },
    );
    for (const name of ["St. Mary", "$ales"]) {
      await refused(name, { userId: maricel.id }, 400, {
        message: `The ${name} department can't have a head: its name has a "." or starts with "$".`,
      });
    }
  });

  it("a department renamed or removed while the head is being saved: 404", async () => {
    jest
      .spyOn(Dropdown, "findOneAndUpdate")
      .mockReturnValueOnce({ lean: async () => null });
    await refused("HR", { userId: angelica.id }, 404, {
      message: "Department not found.",
    });
  });

  it("a server error: 500", async () => {
    quiet();
    jest.spyOn(Dropdown, "findOneAndUpdate").mockImplementationOnce(() => {
      throw new Error("down");
    });
    await refused("HR", { userId: angelica.id }, 500, {
      message: "Failed to save the department head",
    });
  });
});

describe("a head's slot is emptied", () => {
  beforeEach(async () => {
    await setHead("HR", maricel);
    await setHead("Operations", ramon);
  });

  it.each(["Operations", "", null])(
    "by a move to department %p",
    async (department) => {
      const res = await call("put", EDIT(maricel.id), rhea, { department });
      expect(res.status).toBe(200);
      expect(await storedHeads()).toEqual({ Operations: ramon.id });
      // One entry, the edit's own
      expect(await logEntries()).toEqual([
        {
          action: "employee.edit",
          group: "employees",
          targetName: maricel.record,
          note: "",
          changed: ["department"],
        },
      ]);
      // Moving back doesn't make them the head again
      await call("put", EDIT(maricel.id), rhea, { department: "HR" });
      expect(await headShown("HR")).toBeNull();
    },
  );

  it("not by an edit that keeps the department, by someone else's move, or by a refused edit", async () => {
    for (const [person, body, status] of [
      [maricel, { department: "HR", position: "HR Manager" }, 200],
      [maricel, { department: " hr " }, 200],
      [maricel, { contactNumber: "09170000000" }, 200],
      [angelica, { department: "Operations" }, 200],
      [maricel, { department: "Operations", username: "rdomingo" }, 400],
      [maricel, { department: "Board", position: "President" }, 409],
    ]) {
      const res = await call("put", EDIT(person.id), rhea, body);
      expect([body, res.status]).toEqual([body, status]);
    }
    expect(await storedHeads()).toEqual({
      HR: maricel.id,
      Operations: ramon.id,
    });
    expect(await headShown("HR")).toMatchObject({ userId: maricel.id });
  });

  it("by a resignation, and a reinstatement doesn't give it back", async () => {
    const refused = await call("patch", RESIGN(maricel.id), rhea, {});
    expect(refused.status).toBe(400);
    expect(await storedHeads()).toHaveProperty("HR");

    const res = await call("patch", RESIGN(maricel.id), rhea, {
      resignationDate: "2026-11-30",
    });
    expect(res.status).toBe(200);
    expect(await storedHeads()).toEqual({ Operations: ramon.id });

    const back = await call("patch", REINSTATE(maricel.id), rhea);
    expect(back.status).toBe(200);
    expect(await headShown("HR")).toBeNull();
    expect((await logEntries()).map(({ action }) => action)).toEqual([
      "employee.resign",
      "employee.reinstate",
    ]);
  });

  it("by a delete", async () => {
    const url = `/api/employee/delete-employee/${maricel.employeeId}`;
    expectReply(await call("delete", url, rhea), 403, DENIED);
    expect(await storedHeads()).toHaveProperty("HR");
    expect((await call("delete", url, boss)).status).toBe(200);
    expect(await storedHeads()).toEqual({ Operations: ramon.id });
    expect((await logEntries()).map(({ action }) => action)).toEqual([
      "employee.delete",
    ]);
  });

  it("when its department is deleted, and adding the department again brings no head back", async () => {
    // HR can't be deleted from R2 on (BD2), so another department is
    const LOGISTICS = "Logistics & Procurement";
    const lena = await employee("lena", "Lena Lopez", LOGISTICS, "Logistics Head");
    await setHead(LOGISTICS, lena);
    const del = await call("delete", `${LISTS}/departments/delete`, rhea, {
      option: LOGISTICS,
    });
    expect(del.status).toBe(200);
    expect(await storedHeads()).toEqual({
      HR: maricel.id,
      Operations: ramon.id,
    });
    await call("post", `${LISTS}/departments/add`, rhea, { option: LOGISTICS });
    expect(await headShown(LOGISTICS)).toBeNull();
  });

  it("never when a new head was picked meanwhile", async () => {
    const stale = await Dropdown.findOne().lean();
    await setHead("HR", angelica);
    jest
      .spyOn(Dropdown, "findOne")
      .mockReturnValueOnce({ select: () => ({ lean: async () => stale }) });
    await releaseHeadSlots(maricel.id);
    expect(await storedHeads()).toEqual({
      HR: angelica.id,
      Operations: ramon.id,
    });
  });

  it("with no dropdown document, nothing fails", async () => {
    await Dropdown.deleteMany({});
    const res = await call("put", EDIT(maricel.id), rhea, {
      department: "Operations",
    });
    expect(res.status).toBe(200);
  });
});

describe("one Vice President and one President (rule 5)", () => {
  const newEmployee = (position) => ({
    firstName: "Nina",
    lastName: "Lopez",
    employeeId: "AC-050",
    gender: "Female",
    email: "nina@example.com",
    username: "nina",
    password: "abcdefgh",
    designation: "Head Office",
    department: "Operations",
    position,
    employmentType: "Probationary",
    startDate: "2026-02-02",
    timeIn: "08:00",
    timeOut: "17:00",
    basicPay: 20000,
  });
  const add = (position, who = rhea) =>
    call(
      "post",
      "/api/employee/add-employee-via-admin",
      who,
      newEmployee(position),
    );
  const vacate = (person) =>
    call("put", EDIT(person.id), boss, { position: "Adviser" });

  describe("Add Employee", () => {
    it.each([
      ["Vice President", VP_TAKEN],
      ["  vice PRESIDENT ", VP_TAKEN],
      ["President", PRESIDENT_TAKEN],
    ])("refuses a second %p, for anyone, and creates nothing", async (position, reply) => {
      for (const who of [rhea, boss]) {
        expectReply(await add(position, who), 409, reply);
      }
      expect(await User.exists({ username: "nina" })).toBeNull();
      expect(await Employee.exists({ employeeId: "AC-050" })).toBeNull();
      expect(await Settings.countDocuments()).toBe(5);
      expect((await User.findById(rhea.id).lean()).payAccess).toBeUndefined();
      expect(await logEntries()).toEqual([]);
    });

    it("refuses a title sent in the odd form Mongoose would save as text, here and in Edit", async () => {
      const position = { _id: "President" };
      expectReply(await add(position), 409, PRESIDENT_TAKEN);
      expect(await User.exists({ username: "nina" })).toBeNull();
      expectReply(
        await call("put", EDIT(maricel.id), rhea, { position }),
        409,
        PRESIDENT_TAKEN,
      );
      expect((await jobOf(maricel)).position).toBe("HR Head");
    });

    it("keeps its other refusals first", async () => {
      const send = (body) =>
        call("post", "/api/employee/add-employee-via-admin", rhea, {
          ...newEmployee("President"),
          ...body,
        });
      for (const body of [
        { password: "short" },
        { basicPay: "" },
        { username: "MSANTOS" },
      ]) {
        expect((await send(body)).status).toBe(400);
      }
    });

    it("takes the title when nobody Active holds it, and any other position", async () => {
      expect((await add("Assistant Vice President")).status).toBe(201);
      await User.deleteOne({ username: "nina" });
      await Employee.deleteOne({ employeeId: "AC-050" });

      // A resigned holder, a sign-up not yet approved and an admin account don't count
      await User.updateOne({ _id: celia.id }, { status: "Resigned" });
      await employee("pend", "Pia Pend", "Board", "Vice President", "Pending");
      await jobRecord(boss.id, "Board", "Vice President");
      await jobRecord(rhea.id, "Board", "Vice President");
      expect((await add("Vice President")).status).toBe(201);
    });
  });

  describe("Edit Employee", () => {
    it.each([
      ["Vice President", VP_TAKEN],
      [" PRESIDENT ", PRESIDENT_TAKEN],
    ])("refuses a second %p and saves nothing", async (position, reply) => {
      const res = await call("put", EDIT(maricel.id), rhea, {
        firstName: "Changed",
        username: "changed",
        password: "a-new-password",
        position,
      });
      expectReply(res, 409, reply);
      expect((await jobOf(maricel)).position).toBe("HR Head");
      const user = await User.findById(maricel.id).lean();
      expect(user.username).toBe("msantos");
      expect(user.password).toBe("not-used-to-sign-in");
      expect((await Employee.findOne({ userId: maricel.id })).firstName).toBe(
        "Maricel",
      );
      expect(await logEntries()).toEqual([]);
    });

    it("refuses the Vice President becoming a second President, and the other way round", async () => {
      expectReply(
        await call("put", EDIT(celia.id), rhea, { position: "President" }),
        409,
        PRESIDENT_TAKEN,
      );
      expectReply(
        await call("put", EDIT(gregorio.id), rhea, {
          position: "Vice President",
        }),
        409,
        VP_TAKEN,
      );
    });

    it("the holder keeps the title through any other edit, in any capitals", async () => {
      for (const body of [
        { position: "Vice President", department: "Board" },
        { position: "vice president" },
        { contactNumber: "09170000000" },
      ]) {
        const res = await call("put", EDIT(celia.id), rhea, body);
        expect([body, res.status]).toEqual([body, 200]);
      }
    });

    it("takes the title once its holder's position has changed", async () => {
      expect((await vacate(celia)).status).toBe(200);
      const res = await call("put", EDIT(maricel.id), rhea, {
        position: "Vice President",
      });
      expect(res.status).toBe(200);
      expect((await jobOf(maricel)).position).toBe("Vice President");
    });

    it("someone resigned can't be given a taken title, but a resigned former holder can still be edited", async () => {
      const former = await employee(
        "former",
        "Fe Former",
        "Board",
        "Vice President",
        "Resigned",
      );
      const kept = await call("put", EDIT(former.id), rhea, {
        position: "Vice President",
        contactNumber: "09170000000",
      });
      expect(kept.status).toBe(200);
      const left = await employee("left", "Lia Left", "HR", "Staff", "Resigned");
      expectReply(
        await call("put", EDIT(left.id), rhea, { position: "Vice President" }),
        409,
        VP_TAKEN,
      );
    });

    it("the hidden-account, own-record and pay-list refusals come first", async () => {
      const body = { position: "President" };
      for (const id of [boss.id, rhea.id, missingId()]) {
        expectReply(await call("put", EDIT(id), rhea, body), 404, {
          message: "User not found",
        });
      }
      const linked = await admin("hr.linked", ADMIN_PAGE_KEYS, {
        linkedEmployeeId: maricel.user._id,
      });
      expectReply(
        await call("put", EDIT(maricel.id), linked, body),
        403,
        OWN_RECORD,
      );
      const withPay = await call("put", EDIT(maricel.id), rhea, {
        ...body,
        basicPay: 1,
      });
      expect(withPay.status).toBe(403);
      expect(withPay.body.message).toBe(
        "This employee's pay is not shared with you.",
      );
    });
  });

  describe("Reinstate", () => {
    let former;
    beforeEach(async () => {
      former = await employee(
        "former",
        "Fe Former",
        "Operations",
        " vice president",
        "Resigned",
      );
    });

    it("refuses a second one, who stays resigned, until the title is free", async () => {
      await Settings.updateOne(
        { userId: former.id },
        { $set: { "general.jobDescription.resignationReason": "Moved" } },
      );
      for (const who of [rhea, boss]) {
        expectReply(
          await call("patch", REINSTATE(former.id), who),
          409,
          VP_TAKEN,
        );
      }
      expect(await statusOf(former)).toBe("Resigned");
      expect((await jobOf(former)).resignationReason).toBe("Moved");
      expect(await logEntries()).toEqual([]);

      await vacate(celia);
      const res = await call("patch", REINSTATE(former.id), rhea);
      expect(res.status).toBe(200);
      expect(await statusOf(former)).toBe("Active");
    });

    it("its other replies stay as they were", async () => {
      expectReply(await call("patch", REINSTATE(celia.id), rhea), 409, {
        message: "Only a resigned employee can be reinstated.",
      });
      const waiting = await employee(
        "new",
        "Pia New",
        "Board",
        "President",
        "Pending",
      );
      expectReply(await call("patch", REINSTATE(waiting.id), rhea), 409, {
        message: "Only a resigned employee can be reinstated.",
      });
      for (const id of [missingId(), boss.id]) {
        expectReply(await call("patch", REINSTATE(id), rhea), 404, {
          message: "User not found",
        });
      }
      const linked = await admin("hr.linked", ADMIN_PAGE_KEYS, {
        linkedEmployeeId: former.user._id,
      });
      expectReply(
        await call("patch", REINSTATE(former.id), linked),
        403,
        OWN_RECORD,
      );
      const plain = await employee("pl", "Pe Plain", "HR", "Staff", "Resigned");
      expect((await call("patch", REINSTATE(plain.id), rhea)).status).toBe(200);
    });
  });

  describe("approve sign-up", () => {
    let waiting;
    beforeEach(async () => {
      waiting = await employee(
        "new",
        "Pia New",
        "Board",
        "PRESIDENT",
        "Pending",
      );
    });

    it("refuses a second one, who stays pending, until the title is free", async () => {
      for (const who of [rhea, boss]) {
        expectReply(
          await call("put", APPROVE(waiting.id), who),
          409,
          PRESIDENT_TAKEN,
        );
      }
      expect(await statusOf(waiting)).toBe("Pending");
      expect(await logEntries()).toEqual([]);

      await vacate(gregorio);
      const res = await call("put", APPROVE(waiting.id), rhea);
      expect(res.status).toBe(200);
      expect(await statusOf(waiting)).toBe("Active");
    });

    it("its other replies stay as they were, and an ordinary sign-up is approved", async () => {
      for (const id of [celia.id, boss.id, rhea.id, missingId()]) {
        expectReply(await call("put", APPROVE(id), rhea), 404, {
          error: "No pending account with that id",
        });
      }
      const linked = await admin("hr.linked", ADMIN_PAGE_KEYS, {
        linkedEmployeeId: waiting.user._id,
      });
      expectReply(
        await call("put", APPROVE(waiting.id), linked),
        403,
        OWN_RECORD,
      );
      // A sign-up starts with a blank position
      const blank = await employee("blank", "Bea Blank", "", "", "Pending");
      expect((await call("put", APPROVE(blank.id), rhea)).status).toBe(200);
    });
  });
});

describe("protected values in Manage (decided j)", () => {
  const approvals = (value) => ({
    message: `"${value}" is used for pay change approvals and can't be removed or renamed.`,
  });
  const logistics = (value) => ({
    message: `"${value}" is used by the Logistics module and can't be removed or renamed.`,
  });
  const BOARD_POSITIONS = `${LISTS}/positions/Board`;

  it("refuses removing or renaming the Board, Vice President and President, and saves nothing", async () => {
    const before = await Dropdown.findOne().lean();
    for (const who of [rhea, boss]) {
      expectReply(
        await call("delete", `${LISTS}/departments/delete`, who, {
          option: "Board",
        }),
        409,
        approvals("Board"),
      );
      expectReply(
        await call("put", `${LISTS}/departments/edit`, who, {
          oldOption: "Board",
          newOption: "Executive",
        }),
        409,
        approvals("Board"),
      );
      for (const title of ["Vice President", "President"]) {
        expectReply(
          await call("delete", `${BOARD_POSITIONS}/delete`, who, {
            option: title,
          }),
          409,
          approvals(title),
        );
        expectReply(
          await call("put", `${BOARD_POSITIONS}/edit`, who, {
            oldOption: title,
            newOption: "Chairperson",
          }),
          409,
          approvals(title),
        );
      }
    }
    expect(await Dropdown.findOne().lean()).toEqual(before);
    expect((await jobOf(celia)).department).toBe("Board");
    expect(await logEntries()).toEqual([]);
  });

  it("refuses deleting a department that holds one of the titles", async () => {
    await Dropdown.updateOne(
      {},
      { $push: { "positions.Logistics & Procurement": "president" } },
    );
    expectReply(
      await call("delete", `${LISTS}/departments/delete`, rhea, {
        option: "Logistics & Procurement",
      }),
      409,
      approvals("president"),
    );
    expect((await Dropdown.findOne().lean()).departments).toEqual(DEPARTMENTS);
  });

  it("BD2: refuses removing or renaming HR, for anyone, and saves, moves and logs nothing", async () => {
    await setHead("HR", maricel);
    const before = await Dropdown.findOne().lean();
    for (const who of [rhea, boss]) {
      for (const option of ["HR", " hr "]) {
        expectReply(
          await call("delete", `${LISTS}/departments/delete`, who, { option }),
          409,
          approvals(option.trim()),
        );
      }
      for (const newOption of ["People", "Human Resources", "HR Office"]) {
        expectReply(
          await call("put", `${LISTS}/departments/edit`, who, {
            oldOption: "HR",
            newOption,
          }),
          409,
          approvals("HR"),
        );
      }
    }
    expect(await Dropdown.findOne().lean()).toEqual(before);
    expect((await jobOf(maricel)).department).toBe("HR");
    expect(await storedHeads()).toEqual({ HR: maricel.id });
    expect(await logEntries()).toEqual([]);
  });

  it("BD2: a rename of HR in capitals or spacing only goes through, with its people and head", async () => {
    await setHead("HR", maricel);
    const res = await call("put", `${LISTS}/departments/edit`, rhea, {
      oldOption: "HR",
      newOption: " hr ",
    });
    expect(res.status).toBe(200);
    expect(res.body.departments[0]).toBe("hr");
    expect((await jobOf(angelica)).department).toBe("hr");
    expect(await headShown("hr")).toEqual(maricel.shape);
  });

  it("lets a rename in capitals only through, and the rest of the Board changes freely", async () => {
    for (const [method, url, body] of [
      [
        "put",
        `${BOARD_POSITIONS}/edit`,
        { oldOption: "President", newOption: " PRESIDENT " },
      ],
      [
        "put",
        `${BOARD_POSITIONS}/edit`,
        { oldOption: "Clerk", newOption: "Office Clerk" },
      ],
      ["delete", `${BOARD_POSITIONS}/delete`, { option: "Office Clerk" }],
      [
        "put",
        `${LISTS}/departments/edit`,
        { oldOption: "Board", newOption: "BOARD" },
      ],
    ]) {
      const res = await call(method, url, rhea, body);
      expect([body, res.status]).toEqual([body, 200]);
    }
    expect(await headShown("BOARD")).toEqual(gregorio.shape);
    expect((await jobOf(celia)).department).toBe("BOARD");
  });

  it("protects the titles as positions and the Board as a department only", async () => {
    await Dropdown.updateOne(
      {},
      { $push: { designations: "Board", "positions.HR": "Board" } },
    );
    for (const url of [
      `${LISTS}/designations/delete`,
      `${LISTS}/positions/HR/delete`,
    ]) {
      const res = await call("delete", url, rhea, { option: "Board" });
      expect([url, res.status]).toEqual([url, 200]);
    }
  });

  it("the Logistics values keep their own message, and are named first", async () => {
    expectReply(
      await call("delete", `${LISTS}/departments/delete`, rhea, {
        option: "Accounting",
      }),
      409,
      logistics("Accounting"),
    );
    await Dropdown.updateOne(
      {},
      {
        $set: { "positions.Operations": ["President", "Project In-charge"] },
      },
    );
    expectReply(
      await call("delete", `${LISTS}/departments/delete`, rhea, {
        option: "Operations",
      }),
      409,
      logistics("Project In-charge"),
    );
  });
});

// From R2 on HR can't be renamed (BD2), so these use Operations, headed by Ramon
describe("renaming a department (decided l)", () => {
  const rename = (oldOption, newOption, who = rhea) =>
    call("put", `${LISTS}/departments/edit`, who, { oldOption, newOption });
  let rowena;

  beforeEach(async () => {
    await setHead("HR", maricel);
    await setHead("Operations", ramon);
    rowena = await employee("raquino", "Rowena Aquino", "Operations", "Foreman");
  });

  it("carries the positions, the head and every employee who holds it, whatever their status or spelling", async () => {
    const left = await employee("left", "Liza Left", "Operations", "Staff", "Resigned");
    const waiting = await employee("new", "Pia New", "Operations", "Staff", "Pending");
    const respelled = await employee("resp", "Rita Resp", " operations ", "Staff");
    const before = await jobOf(ramon);

    const res = await rename("Operations", " People ");
    expect(res.status).toBe(200);
    expect(res.body.departments[1]).toBe("People");

    for (const person of [ramon, rowena, left, waiting, respelled]) {
      expect((await jobOf(person)).department).toBe("People");
    }
    // Only the department changes on the employee's record
    expect(await jobOf(ramon)).toEqual({ ...before, department: "People" });
    expect((await jobOf(maricel)).department).toBe("HR");
    expect((await jobOf(celia)).department).toBe("Board");

    expect(await storedHeads()).toEqual({
      HR: maricel.id,
      People: ramon.id,
    });
    expect(await headShown("People")).toEqual(ramon.shape);
    const doc = await Dropdown.findOne().lean();
    expect(doc.positions.People).toEqual(["Project In-charge", "Foreman"]);
    expect(doc.positions).not.toHaveProperty("Operations");
  });

  it("logs the rename once, as before", async () => {
    await rename("Operations", "People");
    expect(await logEntries()).toEqual([
      {
        action: "list.rename",
        group: "lists",
        targetName: "Departments list",
        note: "Operations to People",
        changed: [],
      },
    ]);
  });

  it("a rename in capitals only carries them too", async () => {
    expect((await rename("Operations", "OPERATIONS")).status).toBe(200);
    expect((await jobOf(ramon)).department).toBe("OPERATIONS");
    expect(await storedHeads()).toEqual({
      HR: maricel.id,
      OPERATIONS: ramon.id,
    });
    expect(await headShown("OPERATIONS")).toEqual(ramon.shape);
  });

  it("matches the whole name as plain text", async () => {
    const jerome = await employee(
      "jb",
      "Jerome Bautista",
      "R&D (Site)+",
      "Head",
    );
    const longer = await employee("lg", "Lena Long", "Operations Support", "Staff");
    await Dropdown.updateOne({}, { $push: { departments: "R&D (Site)+" } });

    expect((await rename("R&D (Site)+", "Research")).status).toBe(200);
    expect((await rename("Operations", "People")).status).toBe(200);
    expect((await jobOf(jerome)).department).toBe("Research");
    expect((await jobOf(longer)).department).toBe("Operations Support");
  });

  it("leaves admin accounts alone", async () => {
    await jobRecord(boss.id, "Operations", "");
    await jobRecord(rhea.id, "Operations", "");
    expect((await rename("Operations", "People")).status).toBe(200);
    expect((await jobOf(boss)).department).toBe("Operations");
    expect((await jobOf(rhea)).department).toBe("Operations");
  });

  it("a department renamed to Board is headed by the President and stores no head", async () => {
    await Dropdown.updateOne(
      {},
      { $pull: { departments: "Board" }, $unset: { "positions.Board": "" } },
    );
    expect((await rename("Operations", "Board")).status).toBe(200);
    expect(await storedHeads()).toEqual({ HR: maricel.id });
    expect(await headShown("Board")).toEqual(gregorio.shape);
  });

  it("a refused rename changes no employee and no head", async () => {
    const noTick = await admin("hr.none", []);
    for (const [status, oldOption, newOption, who] of [
      [409, "Operations", " hr ", rhea],
      [404, "Sales", "Selling", rhea],
      [400, "Operations", "  ", rhea],
      [403, "Operations", "People", noTick],
      [403, "Operations", "People", ramon],
    ]) {
      const res = await rename(oldOption, newOption, who);
      expect(res.status).toBe(status);
    }
    expect((await jobOf(ramon)).department).toBe("Operations");
    expect(await storedHeads()).toEqual({
      HR: maricel.id,
      Operations: ramon.id,
    });
    expect(await logEntries()).toEqual([]);
  });

  it("renaming another list's value of the same name touches no employee", async () => {
    await Dropdown.updateOne({}, { $push: { designations: "HR" } });
    const res = await call("put", `${LISTS}/designations/edit`, rhea, {
      oldOption: "HR",
      newOption: "Branch",
    });
    expect(res.status).toBe(200);
    expect((await jobOf(maricel)).department).toBe("HR");
    expect(await storedHeads()).toHaveProperty("HR", maricel.id);
  });

  it("a name the list can't store (500) changes no employee", async () => {
    expect((await rename("Operations", "Ops.")).status).toBe(500);
    expect((await jobOf(ramon)).department).toBe("Operations");
    expect((await Dropdown.findOne().lean()).departments).toEqual(DEPARTMENTS);
    expect(await logEntries()).toEqual([]);
  });

  it("a write that fails leaves the old name on the list, so the rename can be done again", async () => {
    jest
      .spyOn(Settings, "updateMany")
      .mockRejectedValueOnce(new Error("employees not saved"));
    expect((await rename("Operations", "People")).status).toBe(500);
    expect((await Dropdown.findOne().lean()).departments[1]).toBe("Operations");
    expect((await jobOf(ramon)).department).toBe("Operations");

    jest
      .spyOn(Dropdown.prototype, "save")
      .mockRejectedValueOnce(new Error("list not saved"));
    expect((await rename("Operations", "People")).status).toBe(500);
    expect((await Dropdown.findOne().lean()).departments[1]).toBe("Operations");
    expect(await logEntries()).toEqual([]);

    expect((await rename("Operations", "People")).status).toBe(200);
    expect((await jobOf(ramon)).department).toBe("People");
    expect(await headShown("People")).toEqual(ramon.shape);
  });
});

// R1 (BD1, plan 2.7): the saved data still has the President and the Vice President in a
// department named "Admin". From R1 on that is an ordinary department, and renaming it
// to "Board" in Settings > Manage carries the two titles and the people with it.
describe("R1: the Admin department renamed to Board (BD1)", () => {
  const rename = (oldOption, newOption, who = rhea) =>
    call("put", `${LISTS}/departments/edit`, who, { oldOption, newOption });
  const approvals = (value) => ({
    message: `"${value}" is used for pay change approvals and can't be removed or renamed.`,
  });
  const rowOf = async (department) => {
    const res = await call("get", HEADS_URL, boss);
    return res.body.heads.find((row) => row.department === department);
  };
  const BEFORE = DEPARTMENTS.map((name) => (name === "Board" ? "Admin" : name));
  let clerk;

  // The data as it is before the rename
  beforeEach(async () => {
    await Dropdown.updateOne(
      {},
      {
        $set: { departments: BEFORE },
        $rename: { "positions.Board": "positions.Admin" },
      },
    );
    await Settings.updateMany(
      { "general.jobDescription.department": "Board" },
      { $set: { "general.jobDescription.department": "Admin" } },
    );
    clerk = await employee("lclerk", "Lorna Clerk", "Admin", "Clerk");
  });

  it("before the rename, Admin is ordinary: not the President's, and it may have a head", async () => {
    expect(await rowOf("Admin")).toEqual({
      department: "Admin",
      headedByPresident: false,
      head: null,
      candidates: [celia.shape, gregorio.shape, clerk.shape],
    });
    expectReply(
      await call("put", headUrl("Admin"), rhea, { userId: clerk.id }),
      200,
      expect.objectContaining({
        message: "Lorna Clerk is now the head of the Admin department.",
      }),
    );
    expect(await storedHeads()).toEqual({ Admin: clerk.id });
    // Removing it is still refused while it holds the two titles
    expectReply(
      await call("delete", `${LISTS}/departments/delete`, rhea, {
        option: "Admin",
      }),
      409,
      approvals("Vice President"),
    );
  });

  it("the rename carries the positions, the President, the Vice President and everyone else; the Board stores no head", async () => {
    await setHead("Admin", clerk);
    const before = await jobOf(gregorio);

    const res = await rename("Admin", "Board");
    expect(res.status).toBe(200);
    const doc = await Dropdown.findOne().lean();
    expect(doc.departments).toEqual(DEPARTMENTS);
    expect(doc.positions.Board).toEqual(["Vice President", "President", "Clerk"]);
    expect(doc.positions).not.toHaveProperty("Admin");

    expect(await jobOf(gregorio)).toEqual({ ...before, department: "Board" });
    expect(await jobOf(celia)).toMatchObject({
      department: "Board",
      position: "Vice President",
    });
    expect((await jobOf(clerk)).department).toBe("Board");
    expect((await jobOf(maricel)).department).toBe("HR");

    // The head picked for Admin is dropped: the President heads the Board
    expect(await storedHeads()).toEqual({});
    expect(await rowOf("Board")).toEqual({
      department: "Board",
      headedByPresident: true,
      head: gregorio.shape,
      candidates: [],
    });
    expect(await logEntries()).toEqual([
      {
        action: "list.rename",
        group: "lists",
        targetName: "Departments list",
        note: "Admin to Board",
        changed: [],
      },
    ]);
  });

  it("only someone with the Manage tick may do the rename", async () => {
    const noTick = await admin("hr.none", []);
    for (const who of [noTick, maricel]) {
      expect((await rename("Admin", "Board", who)).status).toBe(403);
    }
    expect((await Dropdown.findOne().lean()).departments).toEqual(BEFORE);
    expect((await jobOf(gregorio)).department).toBe("Admin");
  });

  it("after it, the Board can't be renamed, removed or given a head, and saves nothing", async () => {
    expect((await rename("Admin", "Board")).status).toBe(200);
    const before = await Dropdown.findOne().lean();
    await ActivityLog.deleteMany({});

    for (const newOption of ["Admin", "Executive"]) {
      expectReply(await rename("Board", newOption, boss), 409, approvals("Board"));
    }
    expectReply(
      await call("delete", `${LISTS}/departments/delete`, rhea, {
        option: "Board",
      }),
      409,
      approvals("Board"),
    );
    expectReply(
      await call("put", headUrl("Board"), boss, { userId: clerk.id }),
      400,
      { message: "The Board is headed by the President." },
    );

    expect(await Dropdown.findOne().lean()).toEqual(before);
    expect((await jobOf(gregorio)).department).toBe("Board");
    expect(await logEntries()).toEqual([]);
  });

  it("after it, a new Admin department is an ordinary one", async () => {
    expect((await rename("Admin", "Board")).status).toBe(200);
    const add = await call("post", `${LISTS}/departments/add`, rhea, {
      option: "Admin",
    });
    expect(add.status).toBe(200);
    expect((await rename("Admin", "Admin Office")).status).toBe(200);
    const removed = await call("delete", `${LISTS}/departments/delete`, rhea, {
      option: "Admin Office",
    });
    expect(removed.status).toBe(200);
    expect((await Dropdown.findOne().lean()).departments).toEqual(DEPARTMENTS);
  });
});

describe("scripts/seedDepartmentHeads.js", () => {
  let expected;

  // The rest of the sample company: maricel and ramon are already there
  beforeEach(async () => {
    const others = {};
    for (const [username, name, department] of [
      ["jbautista", "Jerome Bautista", "Logistics & Procurement"],
      ["kmendoza", "Kristine Mendoza", "Marketing"],
      ["lcastillo", "Lorna Castillo", "Accounting"],
      ["areyes", "Arnel Reyes", "Procurement"],
    ]) {
      others[username] = await employee(username, name, department, "Head");
    }
    await Dropdown.updateOne(
      {},
      { $push: { departments: { $each: ["Marketing", "Procurement"] } } },
    );
    expected = {
      HR: maricel.id,
      Operations: ramon.id,
      "Logistics & Procurement": others.jbautista.id,
      Marketing: others.kmendoza.id,
      Accounting: others.lcastillo.id,
      Procurement: others.areyes.id,
    };
  });

  it("picks the six heads by username, Ramon Domingo for Operations, and never the Board", () => {
    expect(HEADS).toEqual([
      ["HR", "msantos"],
      ["Operations", "rdomingo"],
      ["Logistics & Procurement", "jbautista"],
      ["Marketing", "kmendoza"],
      ["Accounting", "lcastillo"],
      ["Procurement", "areyes"],
    ]);
  });

  it("is a dry run by default: prints the two approvers and the six picks, and writes nothing", async () => {
    const before = await Dropdown.findOne().lean();
    for (const options of [undefined, {}, { apply: false }]) {
      const result = await seedDepartmentHeads(options);
      expect(result.refused).toBe(false);
      expect(result.saved).toBe(0);
      expect(result.lines).toHaveLength(9);
      expect(result.lines).toContain(
        `Vice President: Celia Navarro (${celia.employeeId}, cnavarro)`,
      );
      expect(result.lines).toContain(
        `President: Gregorio Esguerra (${gregorio.employeeId}, gesguerra)`,
      );
      expect(result.lines).toContain(
        `Operations: Ramon Domingo (${ramon.employeeId}, rdomingo) - to set`,
      );
      expect(result.lines[8]).toBe(
        "Dry run only: 6 head(s) would be set. Re-run with --apply to save them.",
      );
    }
    expect(await Dropdown.findOne().lean()).toEqual(before);
  });

  it("--apply sets the six heads and changes nothing else; a second run has nothing to do", async () => {
    const before = await Dropdown.findOne().lean();
    const settings = await Settings.find().sort({ _id: 1 }).lean();
    const users = await User.find().sort({ _id: 1 }).lean();

    expect((await seedDepartmentHeads({ apply: true })).saved).toBe(6);
    expect(await storedHeads()).toEqual(expected);
    const { departmentHeads, ...rest } = await Dropdown.findOne().lean();
    expect(rest).toEqual(before);
    expect(departmentHeads).not.toHaveProperty("Board");
    expect(await Settings.find().sort({ _id: 1 }).lean()).toEqual(settings);
    expect(await User.find().sort({ _id: 1 }).lean()).toEqual(users);

    const again = await seedDepartmentHeads({ apply: true });
    expect(again).toMatchObject({ refused: false, saved: 0 });
    expect(again.lines[again.lines.length - 1]).toBe("Nothing to change.");
    expect(await storedHeads()).toEqual(expected);
  });

  it("keeps a head picked in Manage, and replaces a stored person who no longer qualifies", async () => {
    await setHead("HR", angelica);
    await setHead("Marketing", ramon);
    const { lines, saved } = await seedDepartmentHeads({ apply: true });
    expect(saved).toBe(5);
    expect(lines).toContain(
      `HR: Angelica Ramos (${angelica.employeeId}, aramos) - already has this head, kept`,
    );
    expect(await storedHeads()).toEqual({ ...expected, HR: angelica.id });
  });

  it("uses the list's own spelling of a department", async () => {
    await Dropdown.updateOne(
      { departments: "Marketing" },
      { $set: { "departments.$": "MARKETING" } },
    );
    await seedDepartmentHeads({ apply: true });
    expect(await storedHeads()).toHaveProperty("MARKETING", expected.Marketing);
  });

  // Each of these must stop the whole run, --apply included
  it.each([
    [
      "no Vice President",
      () => User.updateOne({ _id: celia.id }, { status: "Resigned" }),
      /Expected one Vice President, found 0\./,
    ],
    [
      "two Presidents",
      () => employee("second", "Sam Second", "HR", " president "),
      /Expected one President, found 2: Gregorio Esguerra .*Sam Second/,
    ],
    [
      "a pick in another department",
      () =>
        Settings.updateOne(
          { userId: ramon.id },
          { $set: { "general.jobDescription.department": "HR" } },
        ),
      /rdomingo is not an active employee of the Operations department\./,
    ],
    [
      "a pick who resigned",
      () => User.updateOne({ username: "areyes" }, { status: "Resigned" }),
      /areyes is not an active employee of the Procurement department\./,
    ],
    [
      "a missing department",
      () => Dropdown.updateOne({}, { $pull: { departments: "Marketing" } }),
      /The Marketing department is not on the list\./,
    ],
    [
      "no dropdown document",
      () => Dropdown.deleteMany({}),
      /Expected one dropdown document, found 0\./,
    ],
    [
      "two dropdown documents",
      () => Dropdown.create({ departments: ["HR"] }),
      /Expected one dropdown document, found 2\./,
    ],
  ])("refuses and writes nothing with %s", async (_, breakIt, problem) => {
    await breakIt();
    const before = await Dropdown.find().sort({ _id: 1 }).lean();
    for (const apply of [false, true]) {
      const { refused, saved, lines } = await seedDepartmentHeads({ apply });
      expect([refused, saved]).toEqual([true, 0]);
      expect(lines.join("\n")).toMatch(problem);
      expect(lines[lines.length - 1]).toBe("Refused: nothing was saved.");
    }
    await expect(
      applyDepartmentHeads(await planDepartmentHeads()),
    ).rejects.toThrow("The plan has problems; nothing was saved.");
    expect(await Dropdown.find().sort({ _id: 1 }).lean()).toEqual(before);
  });
});
