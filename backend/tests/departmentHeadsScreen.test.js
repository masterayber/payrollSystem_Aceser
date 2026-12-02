// The rules behind the Head column of Settings > Manage > Departments
// (frontend/src/utils/departmentHeads.js): what each row shows, who may be picked, the
// confirm boxes and the request sent. The rows are built by the server's own headRows
// (utils/departmentHeads.js); the routes are proved in departmentHeadsApi.test.js.
// Also the words of a refusal (frontend/src/utils/feedback.js), shown by this screen
// and by the approve sign-up box.
import {
  HEAD_TEXT,
  candidateLabel,
  headBody,
  headConfirm,
  headName,
  headRowFor,
  headView,
  headsUrl,
  pickOptions,
  readHeads,
} from "../../frontend/src/utils/departmentHeads";
import { refusalText } from "../../frontend/src/utils/feedback";
import { OWN_RECORD_NOTE } from "../../frontend/src/utils/pageAccess";

const { MESSAGES, headRows } = require("../utils/departmentHeads");

const person = (userId, name, employeeId, department, position) => ({
  userId,
  username: name.toLowerCase(),
  name,
  employeeId,
  department,
  position,
});

const PRESIDENT = person(
  "64b000000000000000000001",
  "Gregorio Aquino",
  "AC-001",
  "Board",
  "President",
);
const RAMON = person(
  "64b000000000000000000002",
  "Ramon Domingo",
  "AC-011",
  "Operations",
  "Project In-Charge",
);
const PEDRO = person(
  "64b000000000000000000003",
  "Pedro Cruz",
  "AC-012",
  "operations ",
  "Foreman",
);
const MARIA = person(
  "64b000000000000000000004",
  "Maria Santos",
  "AC-004",
  "HR",
  "HR Manager",
);
const PEOPLE = [PRESIDENT, RAMON, PEDRO, MARIA];

const DROPDOWN = {
  departments: ["Board", "Operations", "HR", "Finance"],
  departmentHeads: { Operations: RAMON.userId },
};

const SUPER_ADMIN = { role: "Super Admin" };
// An Admin whose linked employee is `userId`
const adminLinkedTo = ({ userId }) => ({
  role: "Admin",
  linkedEmployeeId: userId,
});

const rowOf = (department, { dropdown = DROPDOWN, people = PEOPLE } = {}) =>
  headRowFor(headRows(dropdown, people), department);

const NOTHING = {
  name: "",
  detail: "",
  noHead: false,
  pickText: "",
  canRemove: false,
  note: "",
};

describe("the Head column", () => {
  test("a head: name, Employee ID and position, with Change head and Remove", () => {
    expect(headView(rowOf("Operations"), SUPER_ADMIN)).toEqual({
      ...NOTHING,
      name: "Ramon Domingo",
      detail: "AC-011 · Project In-Charge",
      pickText: "Change head",
      canRemove: true,
    });
  });

  test("a head with nobody else to pick keeps Remove only", () => {
    const row = rowOf("HR", {
      dropdown: { ...DROPDOWN, departmentHeads: { HR: MARIA.userId } },
    });
    expect(headView(row, SUPER_ADMIN)).toEqual({
      ...NOTHING,
      name: "Maria Santos",
      detail: "AC-004 · HR Manager",
      canRemove: true,
    });
  });

  test("no head: the flag and Set head", () => {
    expect(HEAD_TEXT.noHead).toBe("No head");
    expect(headView(rowOf("HR"), SUPER_ADMIN)).toEqual({
      ...NOTHING,
      noHead: true,
      pickText: "Set head",
    });
  });

  test("no head and no employees: the flag and a note, no button", () => {
    expect(headView(rowOf("Finance"), SUPER_ADMIN)).toEqual({
      ...NOTHING,
      noHead: true,
      note: "No active employees to pick.",
    });
  });

  test("a stored head who left the department is not shown", () => {
    const people = [PRESIDENT, { ...RAMON, department: "HR" }, PEDRO, MARIA];
    const view = headView(rowOf("Operations", { people }), SUPER_ADMIN);
    expect(view).toMatchObject({ name: "", noHead: true, canRemove: false });
  });

  test("a head without an Employee ID or a position has no second line", () => {
    const row = {
      ...rowOf("HR"),
      head: { userId: MARIA.userId, name: "maria", employeeId: "", position: "" },
    };
    expect(headView(row, SUPER_ADMIN)).toMatchObject({
      name: "maria",
      detail: "",
    });
  });
});

describe("the Board (BD1)", () => {
  test("shows The President and who that is, with no buttons", () => {
    expect(headView(rowOf("Board"), SUPER_ADMIN)).toEqual({
      ...NOTHING,
      name: "The President",
      detail: "Gregorio Aquino · AC-001",
    });
  });

  test("with no Active President it is only The President: no flag, no note", () => {
    const row = rowOf("Board", { people: [RAMON, PEDRO, MARIA] });
    expect(row.head).toBeNull();
    expect(headView(row, SUPER_ADMIN)).toEqual({
      ...NOTHING,
      name: "The President",
    });
  });

  test("a department named Admin is an ordinary one: the flag and Set head", () => {
    const clerk = { ...MARIA, department: "Admin", position: "Clerk" };
    const row = rowOf("Admin", {
      dropdown: { ...DROPDOWN, departments: ["Admin", "Board"] },
      people: [PRESIDENT, clerk],
    });
    expect(row.headedByPresident).toBe(false);
    expect(headView(row, SUPER_ADMIN)).toEqual({
      ...NOTHING,
      noHead: true,
      pickText: "Set head",
    });
  });
});

describe("who may be picked", () => {
  const ids = (people) => people.map(({ userId }) => userId);

  test("the row's candidates without the head it has now", () => {
    expect(ids(rowOf("Operations").candidates)).toEqual([
      RAMON.userId,
      PEDRO.userId,
    ]);
    expect(ids(pickOptions(rowOf("Operations"), SUPER_ADMIN))).toEqual([
      PEDRO.userId,
    ]);
    expect(ids(pickOptions(rowOf("HR"), SUPER_ADMIN))).toEqual([MARIA.userId]);
  });

  test("nobody for the Board or an empty department", () => {
    expect(pickOptions(rowOf("Board"), SUPER_ADMIN)).toEqual([]);
    expect(pickOptions(rowOf("Finance"), SUPER_ADMIN)).toEqual([]);
  });

  test("an Admin can't change or remove its own linked employee as head", () => {
    expect(headView(rowOf("Operations"), adminLinkedTo(RAMON))).toEqual({
      ...NOTHING,
      name: "Ramon Domingo",
      detail: "AC-011 · Project In-Charge",
      note: OWN_RECORD_NOTE,
    });
  });

  test("an Admin can't pick its own linked employee, but can remove another head", () => {
    const admin = adminLinkedTo(PEDRO);
    expect(pickOptions(rowOf("Operations"), admin)).toEqual([]);
    expect(headView(rowOf("Operations"), admin)).toMatchObject({
      pickText: "",
      canRemove: true,
      note: "",
    });
  });

  test("with no head and only its own record to pick, the note says so", () => {
    expect(headView(rowOf("HR"), adminLinkedTo(MARIA))).toEqual({
      ...NOTHING,
      noHead: true,
      note: "Only your own record could be picked here. Another Admin can do this.",
    });
  });

  test("the picker tells people with the same name apart", () => {
    expect(candidateLabel(RAMON)).toBe(
      "Ramon Domingo · AC-011 · Project In-Charge",
    );
    expect(candidateLabel({ name: "maria", employeeId: "", position: "" })).toBe(
      "maria",
    );
  });
});

describe("rows and replies", () => {
  test("a row is found by its exact name only, never under an old one", () => {
    const heads = headRows(DROPDOWN, PEOPLE);
    expect(headRowFor(heads, "Operations").head.userId).toBe(RAMON.userId);
    expect(headRowFor(heads, "Operations 2")).toBeNull();
    expect(headRowFor(heads, "operations")).toBeNull();
    expect(headRowFor(null, "Operations")).toBeNull();
  });

  test("a reply with no rows counts as not loaded, an empty list does not", () => {
    const heads = headRows(DROPDOWN, PEOPLE);
    expect(readHeads({ heads })).toBe(heads);
    expect(readHeads({ heads: [] })).toEqual([]);
    expect(readHeads({})).toBeNull();
    expect(readHeads(undefined)).toBeNull();
    // The dropdown document's raw ids are never read as rows
    expect(readHeads(DROPDOWN)).toBeNull();
  });
});

describe("saving", () => {
  test("the addresses, with the department's name encoded", () => {
    expect(headsUrl()).toBe("/api/dropdownOption/department-heads");
    expect(headsUrl("R&D / Site 50%")).toBe(
      "/api/dropdownOption/department-heads/R%26D%20%2F%20Site%2050%25",
    );
  });

  test("the body: the new head's account id, or null to remove", () => {
    expect(headBody({ person: PEDRO })).toEqual({ userId: PEDRO.userId });
    expect(headBody({ person: null })).toEqual({ userId: null });
  });

  test("the confirm boxes for set, change and remove", () => {
    expect(
      headConfirm({ department: "HR", head: null, person: MARIA }),
    ).toEqual({
      title: "Confirm Set Head",
      message:
        "Are you sure you want to make Maria Santos (AC-004) the head of the HR department?",
    });
    expect(
      headConfirm({ department: "Operations", head: RAMON, person: PEDRO }),
    ).toEqual({
      title: "Confirm Change Head",
      message:
        "Are you sure you want to replace Ramon Domingo (AC-011) with Pedro Cruz (AC-012) as the head of the Operations department?",
    });
    expect(
      headConfirm({ department: "Operations", head: RAMON, person: null }),
    ).toEqual({
      title: "Confirm Remove Head",
      message:
        "Are you sure you want to remove Ramon Domingo (AC-011) as the head of the Operations department? It will have no head.",
    });
    expect(headName({ name: "maria", employeeId: "" })).toBe("maria");
  });
});

describe("a refusal in the red box", () => {
  const refused = (status, message) => ({
    response: { status, data: { message } },
  });

  test("the server's exact words", () => {
    [
      refused(400, MESSAGES.pick("Operations")),
      refused(400, MESSAGES.badName("Q.A.")),
      refused(403, "You do not have access to this page"),
      refused(404, MESSAGES.departmentNotFound),
      refused(409, MESSAGES.noHead("HR")),
      refused(409, MESSAGES.alreadyHead("Ramon Domingo", "Operations")),
    ].forEach((error) => {
      expect(refusalText(error, HEAD_TEXT.saveFailed)).toBe(
        error.response.data.message,
      );
    });
  });

  test("approving a second Vice President", () => {
    const error = refused(
      409,
      MESSAGES.titleTaken("Celia Navarro", "Vice President"),
    );
    expect(refusalText(error, "Could not approve the employee.")).toBe(
      "Celia Navarro is already the Vice President. Change their position first.",
    );
  });

  test("plain words when the server fails or can't be reached", () => {
    expect(refusalText(refused(500, "E11000"), HEAD_TEXT.saveFailed)).toBe(
      "Could not save the department head.",
    );
    expect(refusalText(refused(500, "E11000"), HEAD_TEXT.loadFailed)).toBe(
      "Could not load the department heads.",
    );
    expect(refusalText(new Error("Network Error"), HEAD_TEXT.saveFailed)).toBe(
      "The server could not be reached. Please try again.",
    );
  });
});
