// The rules behind the Head column of Settings > Manage > Departments. The rows come
// from /api/dropdownOption/department-heads only (one per department: { department,
// headedByPresident, head, candidates }), never from the ids in the dropdown document,
// which may be out of date. `headedByPresident` is true for the Board only: the President
// heads it and no head can be picked ("Admin" is an ordinary department).
import { OWN_RECORD_NOTE, isOwnLinkedEmployee } from "./pageAccess";

export const HEAD_TEXT = {
  loading: "Loading...",
  notAvailable: "Not available",
  president: "The President",
  noHead: "No head",
  noEmployees: "No active employees to pick.",
  // The server refuses an Admin who picks its own linked employee
  onlyOwnRecord:
    "Only your own record could be picked here. Another Admin can do this.",
  loadFailed: "Could not load the department heads.",
  saved: "Department head saved.",
  saveFailed: "Could not save the department head.",
};

const BASE_URL = "/api/dropdownOption/department-heads";

export const headsUrl = (department) =>
  department === undefined
    ? BASE_URL
    : `${BASE_URL}/${encodeURIComponent(department)}`;

// The rows of a reply, or null when it has none (treated as a failed load)
export const readHeads = (data) =>
  Array.isArray(data?.heads) ? data.heads : null;

// A department's row, by its exact name; null while nothing is loaded, or when the list
// of departments and the heads don't match
export const headRowFor = (heads, department) =>
  heads?.find((row) => row.department === department) ?? null;

const joined = (...parts) => parts.filter(Boolean).join(" · ");

// "Name (Employee ID)", for the messages
export const headName = (person) =>
  person.employeeId ? `${person.name} (${person.employeeId})` : person.name;

// "Name · Employee ID · Position", for the picker
export const candidateLabel = (person) =>
  joined(person.name, person.employeeId, person.position);

// Who may be picked as the new head: the row's candidates, without the head it has now
// and the signed-in Admin's own linked employee (the server refuses both)
export const pickOptions = (row, userData) =>
  (row?.candidates || []).filter(
    (person) =>
      person.userId !== row.head?.userId &&
      !isOwnLinkedEmployee(userData, person.userId),
  );

// What the Head column shows for a row:
// - name, detail: who heads it ("" when nobody does), with a second line
// - noHead: show the "No head" flag
// - pickText: the picker button's words, or "" for no button
// - canRemove: show Remove
// - note: why there is no button, or ""
export const headView = (row, userData) => {
  const { head } = row;
  const view = {
    name: "",
    detail: "",
    noHead: false,
    pickText: "",
    canRemove: false,
    note: "",
  };

  if (row.headedByPresident) {
    return {
      ...view,
      name: HEAD_TEXT.president,
      detail: head ? joined(head.name, head.employeeId) : "",
    };
  }

  const canPick = pickOptions(row, userData).length > 0;
  if (!head) {
    let note = "";
    if (!canPick) {
      note =
        (row.candidates || []).length > 0
          ? HEAD_TEXT.onlyOwnRecord
          : HEAD_TEXT.noEmployees;
    }
    return { ...view, noHead: true, pickText: canPick ? "Set head" : "", note };
  }

  const shown = {
    ...view,
    name: head.name,
    detail: joined(head.employeeId, head.position),
  };
  return isOwnLinkedEmployee(userData, head.userId)
    ? { ...shown, note: OWN_RECORD_NOTE }
    : { ...shown, pickText: canPick ? "Change head" : "", canRemove: true };
};

// The confirm box before a save. `change`: { department, head, person }, where `head` is
// who heads it now and `person` the new head, or null to remove it.
export const headConfirm = ({ department, head, person }) => {
  if (!person) {
    return {
      title: "Confirm Remove Head",
      message: `Are you sure you want to remove ${headName(head)} as the head of the ${department} department? It will have no head.`,
    };
  }
  if (!head) {
    return {
      title: "Confirm Set Head",
      message: `Are you sure you want to make ${headName(person)} the head of the ${department} department?`,
    };
  }
  return {
    title: "Confirm Change Head",
    message: `Are you sure you want to replace ${headName(head)} with ${headName(person)} as the head of the ${department} department?`,
  };
};

// The body of the save: null removes the head
export const headBody = ({ person }) => ({ userId: person?.userId ?? null });
