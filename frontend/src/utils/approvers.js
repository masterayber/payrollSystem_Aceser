// The rules behind Settings > Approvers (plan "approvers and roles refresh", R4). The rows
// and the names that may be picked come from GET /api/approvers ({ rows, candidates });
// the server works out why a row has no approver picker (`fixed`). This file only turns
// them into words and choices:
// - who may be picked as an approver or default reliever (same department, never the
//   employee), as the server's checks accept them
// - each cell's text: the approver, the default reliever, the red "Resigned: pick
//   another" note
// - the department groups, the filters, the body of a save and its green message
// The default reliever also acts for the employee on approvals while they are on leave
// (Ayber, 2026-12-03); the screen no longer shows the reply's stand-in or `chain`.
import { OWN_RECORD_NOTE } from "./pageAccess";

export const APPROVERS_TEXT = {
  title: "Approvers",
  intro:
    "Who decides each employee's leave and overtime first, and who covers their work, approvals included, while they are on leave.",
  loading: "Loading...",
  loadFailed: "Could not load the approvers.",
  saveFailed: "Could not save the approvers.",
  noEmployees: "No active employees yet.",
  noMatch: "No employees match the search.",
  none: "None",
  noColleague: "No colleague to pick.",
  resigned: "Resigned: pick another",
  unknownPerson: "An employee no longer listed",
  headApprover: "Not used: the VP decides",
  boardApprover: "Board",
  noDepartment: "No department",
  allDepartments: "All departments",
  ownRecord: OWN_RECORD_NOTE,
};

// The column headings, and the pickers' names for screen readers
export const LINK_LABELS = {
  approver: "Approver",
  reliever: "Default reliever",
};

const BOARD = "board";
const BOARD_ROWS = ["president", "vice-president", "board"];

// Department names match in any case and with spaces around them, as the server's
const departmentKey = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase();

export const sameDepartment = (a, b) => departmentKey(a) === departmentKey(b);

const byName = (a, b) =>
  String(a.name ?? "").localeCompare(String(b.name ?? ""), "en", {
    sensitivity: "base",
  });

// ---- People ----

export const personText = (person) =>
  person?.name ? person.name : APPROVERS_TEXT.unknownPerson;

// The red note under an approver or reliever who is no longer an active
// employee (decision 4: nothing is cleared for them; the Admin picks another)
export const resignedNote = (person) =>
  person && person.active === false ? APPROVERS_TEXT.resigned : "";

// "Name · Employee ID", for the pickers
export const candidateLabel = (person) =>
  [person.name, person.employeeId].filter(Boolean).join(" · ");

// Who may be picked for `row` as its approver or default reliever: the
// active employees of its own department (in any case or spacing), never the
// employee, by name. A row with no department gets nobody (the server refuses it).
export const pickOptions = (row, candidates) => {
  if (!row || !departmentKey(row.department)) return [];
  return (Array.isArray(candidates) ? candidates : [])
    .filter(
      (person) =>
        String(person.userId) !== String(row.userId) &&
        sameDepartment(person.department, row.department),
    )
    .sort(byName);
};

// The choices of an approver or default reliever picker: "None" first, then the
// colleagues; a stored person who can't be picked any more (resigned, moved) stays as
// a greyed choice so the picker still shows who is set
export const linkChoices = (row, candidates, field) => {
  const options = pickOptions(row, candidates).map((person) => ({
    value: String(person.userId),
    label: candidateLabel(person),
    disabled: false,
  }));
  const current = row?.[field];
  const listed =
    !current || options.some((option) => option.value === String(current.userId));
  const extra = listed
    ? []
    : [
        {
          value: String(current.userId),
          label:
            current.active === false
              ? `${personText(current)} (resigned)`
              : personText(current),
          disabled: true,
        },
      ];
  return [{ value: "", label: APPROVERS_TEXT.none, disabled: false }, ...extra, ...options];
};

// ---- The cells ----

// The Approver column for a row:
// - mode "own": the calling Admin's own linked employee, read-only (AP7)
// - mode "fixed": no picker (decision 5): heads "Not used: the VP decides", the Board
//   "Board"
// - mode "pick": the picker
// - mode "none": nobody set and nobody to pick, `text` "No colleague to pick."
// `person` is who is set now (or null) and `note` the red resigned note.
const linkCell = (row, candidates, field) => {
  const person = row?.[field] ?? null;
  const base = {
    person,
    text: person ? personText(person) : APPROVERS_TEXT.none,
    note: resignedNote(person),
  };
  if (row?.ownRecord) return { ...base, mode: "own" };
  const canPick = pickOptions(row, candidates).length > 0;
  return canPick || person
    ? { ...base, mode: "pick" }
    : { ...base, mode: "none", text: APPROVERS_TEXT.noColleague };
};

export const approverCell = (row, candidates) => {
  if (row?.fixed === "head") {
    return {
      mode: "fixed",
      person: null,
      text: APPROVERS_TEXT.headApprover,
      note: "",
    };
  }
  if (BOARD_ROWS.includes(row?.fixed)) {
    return {
      mode: "fixed",
      person: null,
      text: APPROVERS_TEXT.boardApprover,
      note: "",
    };
  }
  return linkCell(row, candidates, "approver");
};

// The Default reliever column: pickable on every row, heads and the Board too
// (decision 5), except the own linked employee
export const relieverCell = (row, candidates) =>
  linkCell(row, candidates, "reliever");

// ---- Groups and filters (decision 2) ----

// A row's department as a group heading
export const departmentLabel = (department) =>
  String(department ?? "").trim() || APPROVERS_TEXT.noDepartment;

// Departments in name order, the Board last (and a blank department just before it)
const groupOrder = (a, b) => {
  const rank = (group) => {
    if (departmentKey(group.department) === BOARD) return 2;
    if (!departmentKey(group.department)) return 1;
    return 0;
  };
  return (
    rank(a) - rank(b) ||
    a.label.localeCompare(b.label, "en", { sensitivity: "base" })
  );
};

// The group key of a blank department (never "", which is "All departments")
const NO_DEPARTMENT_KEY = "(none)";

// One group per department (any case or spacing is one department), in groupOrder,
// with its rows by name: [{ key, department, label, rows }]
export const groupRows = (rows) => {
  const groups = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = departmentKey(row.department) || NO_DEPARTMENT_KEY;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        department: row.department,
        label: departmentLabel(row.department),
        rows: [],
      });
    }
    groups.get(key).rows.push(row);
  }
  return [...groups.values()]
    .map((group) => ({ ...group, rows: [...group.rows].sort(byName) }))
    .sort(groupOrder);
};

// The department filter's choices: "" (All departments) and each group's key
export const departmentOptions = (rows) => [
  { value: "", label: APPROVERS_TEXT.allDepartments },
  ...groupRows(rows).map((group) => ({ value: group.key, label: group.label })),
];

// A row matches the search by its name or employee ID, in any case
export const matchesSearch = (row, search) => {
  const query = String(search ?? "")
    .trim()
    .toLowerCase();
  if (!query) return true;
  return [row.name, row.employeeId].some((value) =>
    String(value ?? "")
      .toLowerCase()
      .includes(query),
  );
};

// The groups drawn for the filters: `department` is a group key ("" for all)
export const filterGroups = (rows, { department = "", search = "" } = {}) =>
  groupRows(rows)
    .filter((group) => !department || group.key === department)
    .map((group) => ({
      ...group,
      rows: group.rows.filter((row) => matchesSearch(row, search)),
    }))
    .filter((group) => group.rows.length > 0);

// ---- Saves ----

// PUT /api/approvers/:userId with the one field changed: { approverId } or
// { relieverId }, an account id, or null for "None"
export const linkBody = (field, value) => ({
  [field === "reliever" ? "relieverId" : "approverId"]: value ? String(value) : null,
});

// The green message after a save names the field and the employee, so a save on
// another row reads differently: "Default reliever saved for Angelica Ramos." Set back
// to None (`cleared`), it says so: "Approver cleared for Angelica Ramos."
export const savedText = (row, field, { cleared = false } = {}) => {
  const label = LINK_LABELS[field] ?? LINK_LABELS.approver;
  const verb = cleared ? "cleared" : "saved";
  return row?.name ? `${label} ${verb} for ${row.name}.` : `${label} ${verb}.`;
};
