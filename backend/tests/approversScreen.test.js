// The rules behind Settings > Approvers (approvers and roles plan, PR R4;
// frontend/src/utils/approvers.js): who each picker offers, what each cell shows (the
// approver, the default reliever, the red resigned note, the own linked employee), the
// department groups and filters, the body of a save and its green message. The rows are
// built by the server's own approverRow (utils/approverLinks.js), and each picker and
// body is checked against the server's own checkApprovers. The routes are proved in
// approversApi.test.js.
import {
  APPROVERS_TEXT,
  LINK_LABELS,
  approverCell,
  candidateLabel,
  departmentOptions,
  filterGroups,
  groupRows,
  linkBody,
  linkChoices,
  matchesSearch,
  pickOptions,
  relieverCell,
  resignedNote,
  sameDepartment,
  savedText,
} from "../../frontend/src/utils/approvers";
import { OWN_RECORD_NOTE } from "../../frontend/src/utils/pageAccess";

const mongoose = require("mongoose");
const {
  checkApprovers,
  approverRow,
  candidateRows,
} = require("../utils/approverLinks");

const id = () => new mongoose.Types.ObjectId();

// ---- The plan's sample company (section 2.7), as approverLinks.test.js ----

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
const sola = person("Sola Solo", "Marketing", "Designer");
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
  sola,
];
// Resigned: not among the Active people
const liza = person("Liza Fernandez", "HR", "HR Staff");

const DROPDOWN = {
  departments: ["HR", "Operations", "Procurement", "Board", "Marketing"],
  departmentHeads: {
    HR: maricel.userId,
    Operations: ramon.userId,
    Procurement: arnel.userId,
  },
};
const TODAY = "2026-12-08";
const MAIN = { _id: id(), role: "Super Admin" };

const contextFor = (extra = {}) => ({
  people: PEOPLE,
  dropdown: DROPDOWN,
  leaves: [],
  todayKey: TODAY,
  others: new Map([
    [String(liza.userId), { name: "Liza Fernandez", employeeId: "AC-013" }],
  ]),
  canManageApprovers: true,
  ...extra,
});
const replace = (people, ...changed) =>
  people.map(
    (one) => changed.find((other) => other.userId === one.userId) ?? one,
  );

// What GET /api/approvers sends, for `caller`
const reply = (context = contextFor(), caller = MAIN) => ({
  rows: context.people.map((one) => approverRow(one, context, caller)),
  candidates: candidateRows(context.people),
});
const rowOf = (who, data) =>
  data.rows.find((row) => row.userId === String(who.userId));

// The whole reply, as JSON carries it (ids as text)
const asJson = (value) => JSON.parse(JSON.stringify(value));

describe("the words on screen", () => {
  test("are the agreed words", () => {
    expect(APPROVERS_TEXT).toMatchObject({
      title: "Approvers",
      intro:
        "Who decides each employee's leave and overtime first, and who covers their work, approvals included, while they are on leave.",
      headApprover: "Not used: the VP decides",
      boardApprover: "Board",
      resigned: "Resigned: pick another",
      none: "None",
      noColleague: "No colleague to pick.",
      noEmployees: "No active employees yet.",
      noMatch: "No employees match the search.",
      loadFailed: "Could not load the approvers.",
      allDepartments: "All departments",
      noDepartment: "No department",
    });
    expect(APPROVERS_TEXT.ownRecord).toBe(OWN_RECORD_NOTE);
    expect(LINK_LABELS).toEqual({
      approver: "Approver",
      reliever: "Default reliever",
    });
  });

  test("the stand-in and filing chain words are gone (the reliever stands in now)", () => {
    for (const gone of [
      "boardStandIn",
      "headChain",
      "filingPageChain",
      "standInFailed",
    ]) {
      expect(APPROVERS_TEXT).not.toHaveProperty(gone);
    }
  });
});

describe("who each picker offers", () => {
  const data = asJson(reply());

  test("only active colleagues of the same department, never the employee, by name", () => {
    const names = (who) =>
      pickOptions(rowOf(who, data), data.candidates).map((one) => one.name);
    expect(names(angelica)).toEqual(["Maricel Santos", "Paolo Garcia"]);
    expect(names(rowena)).toEqual(["Oscar Lim", "Ramon Domingo"]);
    // " operations " is the Operations department
    expect(names(oscar)).toEqual(["Ramon Domingo", "Rowena Aquino"]);
    expect(names(clara)).toEqual(["Celia Navarro", "Gregorio Esguerra"]);
    // Alone in the department, or no department: nobody
    expect(names(sola)).toEqual([]);
    expect(names(nora)).toEqual([]);
    expect(pickOptions(null, data.candidates)).toEqual([]);
    expect(pickOptions(rowOf(rowena, data), null)).toEqual([]);
  });

  test("departments match in any case and with spaces around them", () => {
    expect(sameDepartment(" operations ", "Operations")).toBe(true);
    expect(sameDepartment("HR", "hr")).toBe(true);
    expect(sameDepartment("HR", "Operations")).toBe(false);
  });

  test("the reliever picker offers exactly whom the server accepts, on every row", () => {
    const context = contextFor();
    for (const row of data.rows) {
      const offered = new Set(
        pickOptions(row, data.candidates).map((one) => one.userId),
      );
      for (const candidate of data.candidates) {
        const checked = checkApprovers(
          row.userId,
          { relieverId: candidate.userId },
          context,
        );
        expect({ row: row.name, candidate: candidate.name, ok: !checked.error }).toEqual({
          row: row.name,
          candidate: candidate.name,
          ok: offered.has(candidate.userId),
        });
      }
    }
  });

  test("the approver picker, on every row that has one, offers exactly whom the server accepts", () => {
    const context = contextFor();
    for (const row of data.rows) {
      const cell = approverCell(row, data.candidates);
      if (cell.mode !== "pick") continue;
      const offered = new Set(
        pickOptions(row, data.candidates).map((one) => one.userId),
      );
      for (const candidate of data.candidates) {
        const checked = checkApprovers(
          row.userId,
          { approverId: candidate.userId },
          context,
        );
        expect({ row: row.name, candidate: candidate.name, ok: !checked.error }).toEqual({
          row: row.name,
          candidate: candidate.name,
          ok: offered.has(candidate.userId),
        });
      }
    }
  });

  test("the rows with no approver picker are the ones the server refuses an approver for", () => {
    const context = contextFor();
    for (const row of data.rows) {
      const cell = approverCell(row, data.candidates);
      if (cell.mode !== "fixed") continue;
      for (const candidate of pickOptions(row, data.candidates)) {
        expect(
          checkApprovers(row.userId, { approverId: candidate.userId }, context)
            .error,
        ).toBeTruthy();
      }
    }
  });

  test("the picker's choices: None first, then the colleagues as Name · ID", () => {
    const row = rowOf(rowena, data);
    expect(linkChoices(row, data.candidates, "approver")).toEqual([
      { value: "", label: "None", disabled: false },
      {
        value: String(oscar.userId),
        label: `Oscar Lim · ${oscar.employeeId}`,
        disabled: false,
      },
      {
        value: String(ramon.userId),
        label: `Ramon Domingo · ${ramon.employeeId}`,
        disabled: false,
      },
    ]);
    expect(candidateLabel({ name: "Ana", employeeId: "" })).toBe("Ana");
  });
});

describe("the Approver and Default reliever cells (decisions 4 and 5)", () => {
  test("a head row has no approver picker; its default reliever is pickable", () => {
    const data = asJson(reply());
    for (const head of [ramon, maricel, arnel]) {
      const row = rowOf(head, data);
      expect(approverCell(row, data.candidates)).toEqual({
        mode: "fixed",
        person: null,
        text: "Not used: the VP decides",
        note: "",
      });
      expect(relieverCell(row, data.candidates).mode).toBe("pick");
    }
  });

  test("a Board row (President, VP, member) shows Board; its default reliever is pickable", () => {
    const data = asJson(reply());
    for (const member of [gregorio, celia, clara]) {
      const row = rowOf(member, data);
      expect(approverCell(row, data.candidates)).toMatchObject({
        mode: "fixed",
        text: "Board",
      });
      expect(relieverCell(row, data.candidates).mode).toBe("pick");
    }
  });

  test("an employee shows the picker, with None when nobody is set", () => {
    const data = asJson(reply());
    expect(approverCell(rowOf(rowena, data), data.candidates)).toEqual({
      mode: "pick",
      person: null,
      text: "None",
      note: "",
    });
  });

  test("nobody to pick and nobody set: No colleague to pick.", () => {
    const data = asJson(reply());
    for (const who of [sola, nora]) {
      expect(approverCell(rowOf(who, data), data.candidates)).toMatchObject({
        mode: "none",
        text: "No colleague to pick.",
      });
      expect(relieverCell(rowOf(who, data), data.candidates)).toMatchObject({
        mode: "none",
        text: "No colleague to pick.",
      });
    }
  });

  test("a resigned approver or reliever stays, named, with the red note and a greyed choice", () => {
    const linked = {
      ...angelica,
      approverId: liza.userId,
      relieverId: liza.userId,
    };
    const context = contextFor({ people: replace(PEOPLE, linked) });
    const data = asJson(reply(context));
    const row = rowOf(angelica, data);
    for (const cell of [
      approverCell(row, data.candidates),
      relieverCell(row, data.candidates),
    ]) {
      expect(cell).toMatchObject({
        mode: "pick",
        text: "Liza Fernandez",
        note: "Resigned: pick another",
      });
    }
    expect(linkChoices(row, data.candidates, "approver")[1]).toEqual({
      value: String(liza.userId),
      label: "Liza Fernandez (resigned)",
      disabled: true,
    });
    expect(resignedNote(null)).toBe("");
    expect(resignedNote({ name: "Paolo Garcia", active: true })).toBe("");
  });

  test("the calling Admin's own linked employee is read-only", () => {
    const rhea = { _id: id(), role: "Admin", linkedEmployeeId: angelica.userId };
    const linked = { ...angelica, approverId: paolo.userId };
    const context = contextFor({ people: replace(PEOPLE, linked) });
    const data = asJson(reply(context, rhea));
    const row = rowOf(angelica, data);
    expect(row.ownRecord).toBe(true);
    expect(approverCell(row, data.candidates)).toMatchObject({
      mode: "own",
      text: "Paolo Garcia",
    });
    expect(relieverCell(row, data.candidates)).toMatchObject({
      mode: "own",
      text: "None",
    });
    // Everyone else's rows stay pickable for that Admin
    expect(approverCell(rowOf(paolo, data), data.candidates).mode).toBe("pick");
  });
});

describe("groups and filters (decision 2)", () => {
  const data = asJson(reply());

  test("one group per department, by name, the Board last, a blank one before it", () => {
    const groups = groupRows(data.rows);
    expect(groups.map((group) => group.label)).toEqual([
      "HR",
      "Marketing",
      "Operations",
      "Procurement",
      "No department",
      "Board",
    ]);
    const operations = groups.find((group) => group.label === "Operations");
    expect(operations.rows.map((row) => row.name)).toEqual([
      "Oscar Lim",
      "Ramon Domingo",
      "Rowena Aquino",
    ]);
  });

  test("the department filter lists All departments, then each group", () => {
    expect(departmentOptions(data.rows)).toEqual([
      { value: "", label: "All departments" },
      { value: "hr", label: "HR" },
      { value: "marketing", label: "Marketing" },
      { value: "operations", label: "Operations" },
      { value: "procurement", label: "Procurement" },
      { value: "(none)", label: "No department" },
      { value: "board", label: "Board" },
    ]);
  });

  test("a department and a name or ID search narrow the groups", () => {
    const shown = (filters) =>
      filterGroups(data.rows, filters).map((group) => [
        group.label,
        group.rows.map((row) => row.name),
      ]);
    expect(shown({ department: "hr" })).toEqual([
      ["HR", ["Angelica Ramos", "Maricel Santos", "Paolo Garcia"]],
    ]);
    expect(shown({ search: "  ramon " })).toEqual([
      ["Operations", ["Ramon Domingo"]],
    ]);
    expect(shown({ search: paolo.employeeId.toLowerCase() })).toEqual([
      ["HR", ["Paolo Garcia"]],
    ]);
    expect(shown({ department: "board", search: "ramon" })).toEqual([]);
    expect(shown({ department: "(none)" })).toEqual([
      ["No department", ["Nora Blank"]],
    ]);
    expect(filterGroups(data.rows).length).toBe(6);
    expect(matchesSearch({ name: "Ana", employeeId: null }, "")).toBe(true);
  });
});

describe("the saves", () => {
  const context = contextFor();

  test("an approver or reliever picked sends that one field; None sends null", () => {
    expect(linkBody("approver", String(paolo.userId))).toEqual({
      approverId: String(paolo.userId),
    });
    expect(linkBody("reliever", String(paolo.userId))).toEqual({
      relieverId: String(paolo.userId),
    });
    expect(linkBody("approver", "")).toEqual({ approverId: null });
    expect(linkBody("reliever", "")).toEqual({ relieverId: null });
  });

  test("the server accepts each body, and never gets an empty text", () => {
    for (const field of ["approver", "reliever"]) {
      for (const value of [String(paolo.userId), ""]) {
        const body = linkBody(field, value);
        expect(Object.values(body)).not.toContain("");
        expect(checkApprovers(angelica.userId, body, context).error).toBeUndefined();
      }
    }
  });

  test("the green message names the field and the employee", () => {
    const row = { name: "Angelica Ramos" };
    expect(savedText(row, "approver")).toBe("Approver saved for Angelica Ramos.");
    expect(savedText(row, "reliever")).toBe(
      "Default reliever saved for Angelica Ramos.",
    );
    expect(savedText({}, "reliever")).toBe("Default reliever saved.");
  });

  test("set back to None, the green message says cleared", () => {
    const row = { name: "Angelica Ramos" };
    expect(savedText(row, "approver", { cleared: true })).toBe(
      "Approver cleared for Angelica Ramos.",
    );
    expect(savedText(row, "reliever", { cleared: true })).toBe(
      "Default reliever cleared for Angelica Ramos.",
    );
    expect(savedText({}, "approver", { cleared: true })).toBe(
      "Approver cleared.",
    );
    expect(savedText(null, "reliever", { cleared: true })).toBe(
      "Default reliever cleared.",
    );
    // A person picked still says saved
    expect(savedText(row, "approver", { cleared: false })).toBe(
      "Approver saved for Angelica Ramos.",
    );
  });
});
