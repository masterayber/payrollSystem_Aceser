// Settings > Manage: the locked values and the delete route's reply key
// (routes/dropdownOption.js).
// - GET /api/dropdownOption adds `locked: { departments, positions }`: the values the
//   server always refuses to remove or rename (the pay change approvals' own, then the
//   Logistics module's). Every other key of the reply is the Dropdown document as
//   stored, unchanged. No document still answers null. Any Admin may read it.
// - DELETE /api/dropdownOption/:field/delete answers its refusals and faults with
//   `message`, the key the screen reads, and never `error`.
// - isLocked (frontend/src/utils/manageLocks.js), which the screen uses to draw the lock,
//   ignores capitals and outer spaces, like the server's normalize.
import { isLocked } from "../../frontend/src/utils/manageLocks";

jest.mock("../utils/nodemailer", () => jest.fn().mockResolvedValue());

const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const { MongoMemoryServer } = require("mongodb-memory-server");

const app = require("../app");
const User = require("../models/authUsers");
const Dropdown = require("../models/dropdownOption");
const ActivityLog = require("../models/activityLog");
const { pagesForRole } = require("../config/pages");
const { isApprovalValue } = require("../utils/departmentHeads");
const { isReservedDropdownValue } = require("../utils/logisticsAccess");

const LISTS = "/api/dropdownOption";
const DELETE = (field) => `${LISTS}/${field}/delete`;
const ADMIN_PAGE_KEYS = pagesForRole("Admin").map((page) => page.key);

const LOCKED_DEPARTMENTS = ["Board", "HR", "Accounting"];
const LOCKED_POSITIONS = [
  "Vice President",
  "President",
  "Document Controller",
  "Project In-charge",
  "Procurement Staff",
  "Procurement Head",
];

let mongo;
let admin;
let narrowAdmin;
let superAdmin;
let employee;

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
  return { user, token: tokenFor(user) };
};

const seedLists = () =>
  Dropdown.create({
    designations: ["Head Office"],
    departments: [
      "Board",
      "HR",
      "Accounting",
      "Operations",
      "Logistics & Procurement",
    ],
    employmentTypes: ["Probationary", "Regular"],
    itemCategories: ["Tools"],
    unitsOfMeasure: ["pcs"],
    positions: {
      Board: ["Vice President", "President"],
      HR: ["HR Head"],
      Accounting: ["Accountant"],
      Operations: ["Clerk"],
      "Logistics & Procurement": ["Procurement Staff", "Procurement Head"],
    },
  });

const getLists = (who) =>
  request(app).get(LISTS).set("Authorization", `Bearer ${who.token}`);

const deleteOption = (who, field, body) =>
  request(app)
    .delete(DELETE(field))
    .set("Authorization", `Bearer ${who.token}`)
    .send(body);

const quiet = () => jest.spyOn(console, "error").mockImplementation(() => {});

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());

  admin = await account({
    username: "manage.admin",
    role: "Admin",
    pageAccess: ADMIN_PAGE_KEYS,
  });
  narrowAdmin = await account({
    username: "narrow.admin",
    role: "Admin",
    pageAccess: ADMIN_PAGE_KEYS.filter((key) => key !== "settings-manage"),
  });
  superAdmin = await account({ username: "super.admin", role: "Super Admin" });
  employee = await account({ username: "ana", role: "Employee" });
});

beforeEach(seedLists);

afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all([Dropdown.deleteMany({}), ActivityLog.deleteMany({})]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

describe("GET /api/dropdownOption: the locked values", () => {
  it("lists Board, HR and Accounting, and Vice President, President and the Logistics positions", async () => {
    const res = await getLists(admin);

    expect(res.status).toBe(200);
    expect(res.body.locked).toEqual({
      departments: LOCKED_DEPARTMENTS,
      positions: LOCKED_POSITIONS,
    });
  });

  it("leaves an ordinary value out of both lists", async () => {
    const { locked } = (await getLists(admin)).body;

    for (const value of ["Operations", "Logistics & Procurement", "Clerk"]) {
      expect(locked.departments).not.toContain(value);
      expect(locked.positions).not.toContain(value);
    }
  });

  it("locks exactly the values the server refuses to remove or rename", async () => {
    const { locked } = (await getLists(admin)).body;

    for (const department of locked.departments) {
      expect(
        isApprovalValue("departments", department) ||
          isReservedDropdownValue("departments", department),
      ).toBe(true);
    }
    for (const position of locked.positions) {
      expect(
        isApprovalValue("positions", position) ||
          isReservedDropdownValue("positions", position),
      ).toBe(true);
    }
    // And the delete route refuses each locked department, saving nothing
    for (const department of locked.departments) {
      const res = await deleteOption(admin, "departments", {
        option: department,
      });
      expect(res.status).toBe(409);
    }
    expect((await Dropdown.findOne().lean()).departments).toHaveLength(5);
  });

  it("keeps every other key of the reply as the stored document", async () => {
    const res = await getLists(admin);
    const stored = JSON.parse(JSON.stringify(await Dropdown.findOne()));

    const { locked, ...rest } = res.body;
    expect(locked).toBeDefined();
    expect(rest).toEqual(stored);
    expect(rest.positions.Board).toEqual(["Vice President", "President"]);
    expect(rest.itemCategories).toEqual(["Tools"]);
  });

  it("still answers null when there is no Dropdown document", async () => {
    await Dropdown.deleteMany({});

    const res = await getLists(admin);

    expect(res.status).toBe(200);
    expect(res.body).toBeNull();
  });

  it("may be read by any Admin and the Super Admin, not by an Employee or without a sign-in", async () => {
    for (const who of [narrowAdmin, superAdmin]) {
      const res = await getLists(who);
      expect(res.status).toBe(200);
      expect(res.body.locked.departments).toEqual(LOCKED_DEPARTMENTS);
    }

    const asEmployee = await getLists(employee);
    expect(asEmployee.status).toBe(403);
    expect(asEmployee.body).toEqual({ message: "Admin access required" });
    expect(asEmployee.body).not.toHaveProperty("locked");

    const signedOut = await request(app).get(LISTS);
    expect(signedOut.status).toBe(401);
    expect(signedOut.body).not.toHaveProperty("locked");
  });
});

describe("DELETE /api/dropdownOption/:field/delete: replies use message", () => {
  it("no option: 400 with message and no error key, and nothing removed", async () => {
    const res = await deleteOption(admin, "designations", {});

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: "Option is required for deletion." });
    expect(res.body).not.toHaveProperty("error");
    expect((await Dropdown.findOne().lean()).designations).toEqual([
      "Head Office",
    ]);
  });

  it("no Dropdown document: 404 with message and no error key", async () => {
    await Dropdown.deleteMany({});

    const res = await deleteOption(admin, "designations", {
      option: "Head Office",
    });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: "Dropdown option not found" });
    expect(res.body).not.toHaveProperty("error");
  });

  it("a database fault: 500 with only message", async () => {
    quiet();
    jest.spyOn(Dropdown, "findOneAndUpdate").mockImplementationOnce(() => {
      throw new Error("down");
    });

    const res = await deleteOption(admin, "designations", {
      option: "Head Office",
    });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: "Internal Server Error" });
  });

  it("a removal that works still answers 200 with message and the new list", async () => {
    const res = await deleteOption(admin, "designations", {
      option: "Head Office",
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      message: "Head Office has been deleted successfully.",
      updatedList: [],
    });
  });

  it('needs the "Settings: Manage" tick, and an Employee is refused', async () => {
    const narrow = await deleteOption(narrowAdmin, "designations", {
      option: "Head Office",
    });
    expect(narrow.status).toBe(403);
    expect(narrow.body).toEqual({
      message: "You do not have access to this page",
      code: "PAGE_ACCESS_DENIED",
    });

    const asEmployee = await deleteOption(employee, "designations", {
      option: "Head Office",
    });
    expect(asEmployee.status).toBe(403);
    expect(asEmployee.body).toEqual({ message: "Admin access required" });

    expect((await Dropdown.findOne().lean()).designations).toEqual([
      "Head Office",
    ]);
  });
});

describe("isLocked (the screen's check)", () => {
  const locked = {
    departments: LOCKED_DEPARTMENTS,
    positions: LOCKED_POSITIONS,
  };

  it('is true for " board " in departments, ignoring capitals and outer spaces', () => {
    expect(isLocked(locked, "departments", " board ")).toBe(true);
    expect(isLocked(locked, "positions", "  VICE PRESIDENT ")).toBe(true);
  });

  it("is false for an ordinary value, or a value of the other kind", () => {
    expect(isLocked(locked, "departments", "Operations")).toBe(false);
    expect(isLocked(locked, "departments", "Logistics & Procurement")).toBe(
      false,
    );
    expect(isLocked(locked, "positions", "Board")).toBe(false);
  });

  it("is false when locked, or the kind's list, is missing", () => {
    expect(isLocked(undefined, "departments", "Board")).toBe(false);
    expect(isLocked(null, "departments", "Board")).toBe(false);
    expect(isLocked({}, "departments", "Board")).toBe(false);
    expect(isLocked({ positions: LOCKED_POSITIONS }, "departments", "Board")).toBe(
      false,
    );
  });

  it("matches the locked lists the server sends", async () => {
    const { locked: sent } = (await getLists(admin)).body;

    expect(isLocked(sent, "departments", "hr")).toBe(true);
    expect(isLocked(sent, "positions", "procurement head ")).toBe(true);
    expect(isLocked(sent, "departments", "Operations")).toBe(false);
  });
});
