// The pure rules of department heads and of the one Vice President and one President
// (config/approvals.js, utils/departmentHeads.js). The routes, the saved slots and the
// seed script are in departmentHeadsApi.test.js.
const mongoose = require("mongoose");

const Dropdown = require("../models/dropdownOption");
const {
  PRESIDENT,
  VICE_PRESIDENT,
  BOARD_DEPARTMENT,
  ONE_OF_EACH,
} = require("../config/approvals");
const { isReservedDropdownValue } = require("../utils/logisticsAccess");
const {
  MESSAGES,
  isApprovalValue,
  isBoardDepartment,
  oneOfEachTitle,
  holdersOf,
  canStoreHead,
  storedHeadId,
  candidatesFor,
  headOf,
  headRows,
  moveHeadSlot,
} = require("../utils/departmentHeads");

const person = (name, department, position, extra = {}) => ({
  userId: new mongoose.Types.ObjectId(),
  username: name.toLowerCase().replace(" ", "."),
  name,
  employeeId: "AC-001",
  department,
  position,
  ...extra,
});

const gregorio = person("Gregorio Esguerra", "Board", "President");
const celia = person("Celia Navarro", "Board", "Vice President");
const maricel = person("Maricel Santos", "HR", "HR Head");
const angelica = person("Angelica Ramos", "HR", "HR Staff");
const ramon = person("Ramon Domingo", "Operations", "Project In-Charge");
const people = [gregorio, celia, maricel, angelica, ramon];

const shape = ({ userId, name, employeeId, position }) => ({
  userId: String(userId),
  name,
  employeeId,
  position,
});

describe("the titles and the protected values (decided j)", () => {
  it("spells the two titles and the department once", () => {
    expect([VICE_PRESIDENT, PRESIDENT, BOARD_DEPARTMENT]).toEqual([
      "Vice President",
      "President",
      "Board",
    ]);
    expect(ONE_OF_EACH).toEqual(["Vice President", "President"]);
  });

  it.each([
    ["positions", "Vice President", true],
    ["positions", " vice PRESIDENT ", true],
    ["positions", "President", true],
    ["positions", "Assistant Vice President", false],
    ["positions", "Admin", false],
    ["departments", "Board", true],
    ["departments", " BOARD ", true],
    // BD2: from R2 on, HR is protected too (the HR head approves every pay change)
    ["departments", "HR", true],
    ["departments", " hr ", true],
    ["departments", "HR Support", false],
    ["departments", "Human Resources", false],
    ["positions", "HR", false],
    ["positions", "HR Head", false],
    // BD1: from R1 on, "Admin" is an ordinary department name
    ["departments", "Admin", false],
    ["departments", "Board of Directors", false],
    ["departments", "President", false],
    ["departments", "Administration", false],
    ["positions", "Board", false],
    ["designations", "Admin", false],
    ["positions", "Procurement Head", false],
    ["departments", "Accounting", false],
    ["positions", undefined, false],
  ])("%s: %p is protected: %p", (kind, value, expected) => {
    expect(isApprovalValue(kind, value)).toBe(expected);
  });

  it("leaves the Logistics list as it is: it doesn't hold the new values", () => {
    expect(isReservedDropdownValue("departments", "Board")).toBe(false);
    expect(isReservedDropdownValue("departments", "Admin")).toBe(false);
    expect(isReservedDropdownValue("positions", "President")).toBe(false);
    expect(isReservedDropdownValue("positions", "Vice President")).toBe(false);
    expect(isReservedDropdownValue("positions", "Procurement Head")).toBe(true);
    expect(isReservedDropdownValue("departments", "Accounting")).toBe(true);
  });

  it("has its own message, with the value trimmed", () => {
    expect(MESSAGES.protectedValue(" Board ")).toBe(
      '"Board" is used for pay change approvals and can\'t be removed or renamed.',
    );
    expect(MESSAGES.protectedValue("HR ")).toBe(
      '"HR" is used for pay change approvals and can\'t be removed or renamed.',
    );
  });

  it("BD1's message for a head picked for the Board", () => {
    expect(MESSAGES.boardDepartment).toBe(
      "The Board is headed by the President.",
    );
    expect(MESSAGES.adminDepartment).toBeUndefined();
  });
});

describe("one Vice President, one President (rule 5, decided i)", () => {
  it.each([
    ["Vice President", "Vice President"],
    ["  vice president ", "Vice President"],
    ["PRESIDENT", "President"],
    // Mongoose would save this one as "President"
    [{ _id: "President" }, "President"],
    [{ title: "President" }, null],
    ["Vice  President", null],
    ["VP", null],
    ["HR Head", null],
    ["", null],
    [undefined, null],
    [null, null],
  ])("the title of %p is %p", (position, title) => {
    expect(oneOfEachTitle(position)).toBe(title);
  });

  it("finds the holders by title only, whatever the department", () => {
    const elsewhere = person("Nina Lopez", "Operations", " vice president ");
    expect(holdersOf("Vice President", [...people, elsewhere])).toEqual([
      celia,
      elsewhere,
    ]);
    expect(holdersOf("President", people)).toEqual([gregorio]);
    expect(holdersOf("President", [maricel])).toEqual([]);
  });

  it('the message has no "her" or "his"', () => {
    const message = MESSAGES.titleTaken("Celia Navarro", "Vice President");
    expect(message).toBe(
      "Celia Navarro is already the Vice President. Change their position first.",
    );
    expect(message).not.toMatch(/\b(her|his)\b/i);
  });
});

describe("who heads a department", () => {
  it("is the stored person, from a lean object or a Mongoose document", () => {
    const heads = { HR: maricel.userId };
    expect(headOf({ departmentHeads: heads }, "HR", people)).toBe(maricel);
    const doc = new Dropdown({ departments: ["HR"], departmentHeads: heads });
    expect(String(storedHeadId(doc, "HR"))).toBe(String(maricel.userId));
    expect(headOf(doc, "HR", people)).toBe(maricel);
  });

  it("is nobody when nothing is stored", () => {
    for (const dropdown of [null, undefined, {}, { departmentHeads: {} }]) {
      expect(storedHeadId(dropdown, "HR")).toBeNull();
      expect(headOf(dropdown, "HR", people)).toBeNull();
    }
    // Names every object has are not departments
    expect(storedHeadId({ departmentHeads: {} }, "constructor")).toBeNull();
  });

  it("is nobody once the stored person isn't an active employee of the department", () => {
    const dropdown = { departmentHeads: { HR: maricel.userId } };
    // No longer among the active employees (resigned or deleted)
    expect(headOf(dropdown, "HR", [angelica, ramon])).toBeNull();
    // In another department, or in none
    for (const department of ["Operations", ""]) {
      expect(headOf(dropdown, "HR", [{ ...maricel, department }])).toBeNull();
    }
    // The same department in other capitals still counts
    const respelled = { ...maricel, department: " hr " };
    expect(headOf(dropdown, "HR", [respelled])).toBe(respelled);
  });

  it("BD1: the Board is headed by the President, whatever is stored", () => {
    expect(isBoardDepartment(" BOARD ")).toBe(true);
    expect(isBoardDepartment("HR")).toBe(false);
    const dropdown = { departmentHeads: { Board: celia.userId } };
    expect(headOf(dropdown, "Board", people)).toBe(gregorio);
    expect(headOf(dropdown, "board", people)).toBe(gregorio);
    expect(headOf(dropdown, "Board", [celia])).toBeNull();
    // The President is found by title only
    const moved = { ...gregorio, department: "Operations" };
    expect(headOf({}, "Board", [moved])).toBe(moved);
  });

  it("BD1: Admin is now an ordinary department, with a stored head", () => {
    expect(isBoardDepartment("Admin")).toBe(false);
    expect(isBoardDepartment(" ADMIN ")).toBe(false);
    const clerk = person("Lorna Cruz", "Admin", "Admin Assistant");
    const all = [...people, clerk];
    expect(headOf({}, "Admin", all)).toBeNull();
    const dropdown = { departmentHeads: { Admin: clerk.userId } };
    expect(headOf(dropdown, "Admin", all)).toBe(clerk);
    expect(candidatesFor("Admin", all)).toEqual([clerk]);
  });

  it("only the department's people may be picked, and nobody for the Board", () => {
    expect(candidatesFor("HR", people)).toEqual([maricel, angelica]);
    expect(candidatesFor(" hr ", people)).toEqual([maricel, angelica]);
    expect(candidatesFor("Marketing", people)).toEqual([]);
    expect(candidatesFor("Board", people)).toEqual([]);
  });

  it("a name that can't be part of the stored path can't hold a head", () => {
    expect(canStoreHead("Logistics & Procurement")).toBe(true);
    expect(canStoreHead("R$D")).toBe(true);
    expect(canStoreHead("St. Mary")).toBe(false);
    expect(canStoreHead("$ales")).toBe(false);
  });
});

describe("the rows of Settings > Manage", () => {
  it("has one row per department, in the order of the list", () => {
    const dropdown = {
      departments: ["HR", "Operations", "Marketing", "Board"],
      departmentHeads: { HR: maricel.userId },
    };
    expect(headRows(dropdown, people)).toEqual([
      {
        department: "HR",
        headedByPresident: false,
        head: shape(maricel),
        candidates: [shape(maricel), shape(angelica)],
      },
      {
        department: "Operations",
        headedByPresident: false,
        head: null,
        candidates: [shape(ramon)],
      },
      {
        department: "Marketing",
        headedByPresident: false,
        head: null,
        candidates: [],
      },
      {
        department: "Board",
        headedByPresident: true,
        head: shape(gregorio),
        candidates: [],
      },
    ]);
  });

  it("is empty without a dropdown document", () => {
    expect(headRows(null, people)).toEqual([]);
  });
});

describe("a renamed department keeps its head", () => {
  const dropdown = () =>
    new Dropdown({
      departments: ["HR", "Operations"],
      departmentHeads: { HR: maricel.userId, Operations: ramon.userId },
    });
  const stored = (doc) =>
    Object.fromEntries(
      [...doc.departmentHeads].map(([key, id]) => [key, String(id)]),
    );

  it.each(["People", "hr"])("HR renamed to %s", (newName) => {
    const doc = dropdown();
    moveHeadSlot(doc, "HR", newName);
    expect(stored(doc)).toEqual({
      Operations: String(ramon.userId),
      [newName]: String(maricel.userId),
    });
  });

  it("changes nothing for the same name or a department with no head", () => {
    const doc = dropdown();
    moveHeadSlot(doc, "HR", "HR");
    moveHeadSlot(doc, "Marketing", "Sales");
    expect(Object.keys(stored(doc))).toEqual(["HR", "Operations"]);
    const empty = new Dropdown({ departments: ["HR"] });
    moveHeadSlot(empty, "HR", "People");
    expect(empty.departmentHeads).toBeUndefined();
  });

  it("a department renamed to Board drops its head: the Board is never stored", () => {
    const doc = dropdown();
    moveHeadSlot(doc, "HR", " BOARD ");
    expect(stored(doc)).toEqual({ Operations: String(ramon.userId) });
  });

  it("a department renamed to Admin keeps its head: Admin is ordinary", () => {
    const doc = dropdown();
    moveHeadSlot(doc, "HR", "Admin");
    expect(stored(doc)).toEqual({
      Operations: String(ramon.userId),
      Admin: String(maricel.userId),
    });
  });
});
