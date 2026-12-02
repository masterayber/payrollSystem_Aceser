// Department heads, and the one Vice President and one President, for the pay change
// approvals (config/approvals.js):
// - Every department has at most one head: an Active employee of that department, stored
//   in `departmentHeads` on the Dropdown document (department -> account id).
// - The Board is headed by the President. It is never stored. ("Admin" is an ordinary
//   department name.)
// - A stored head counts only while that person still qualifies, so everything reads the
//   head through headOf(), never from the stored id.
// - The Vice President and the President are found by position title only, among Active
//   employees. Titles and department names ignore capitals and outer spaces.
// Super Admin and Admin accounts are hidden: never a head, the Vice President or the
// President. The first part is pure; the functions under "Database" read or write.
const Dropdown = require("../models/dropdownOption");
const User = require("../models/authUsers");
const Employee = require("../models/employees");
const Settings = require("../models/settings");
const {
  PRESIDENT,
  BOARD_DEPARTMENT,
  ONE_OF_EACH,
  PROTECTED_POSITIONS,
  PROTECTED_DEPARTMENTS,
} = require("../config/approvals");
const { personName } = require("./activityLog");
const { VISIBLE_ROLE, hiddenUserIds } = require("./hiddenAccounts");
const { escapeRegex } = require("./ignoreCase");
const { normalize } = require("./logisticsAccess");

const MESSAGES = {
  departmentNotFound: "Department not found.",
  employeeNotFound: "Employee not found.",
  boardDepartment: "The Board is headed by the President.",
  pick: (department) =>
    `Pick an active employee of the ${department} department.`,
  alreadyHead: (name, department) =>
    `${name} is already the head of the ${department} department.`,
  noHead: (department) => `The ${department} department has no head.`,
  badName: (department) =>
    `The ${department} department can't have a head: its name has a "." or starts with "$".`,
  set: (name, department) =>
    `${name} is now the head of the ${department} department.`,
  removed: (department) => `The ${department} department now has no head.`,
  titleTaken: (name, title) =>
    `${name} is already the ${title}. Change their position first.`,
  protectedValue: (value) =>
    `"${String(value).trim()}" is used for pay change approvals and can't be removed or renamed.`,
};

const sameText = (a, b) => normalize(a) === normalize(b);
const sameId = (a, b) => a != null && b != null && String(a) === String(b);

// ---- Protected dropdown values ----

// True when a dropdown value is one the approvals depend on (and so cannot be removed or
// renamed). kind: "positions" | "departments".
const isApprovalValue = (kind, value) => {
  const lists = {
    positions: PROTECTED_POSITIONS,
    departments: PROTECTED_DEPARTMENTS,
  };
  return (lists[kind] || []).some((entry) => sameText(entry, value));
};

const isBoardDepartment = (department) =>
  sameText(department, BOARD_DEPARTMENT);

// ---- One Vice President, one President ----

// "Vice President" or "President" when the position is that title, else null. Mongoose
// saves { _id: "President" } as "President", so a position sent that way is read the same.
const oneOfEachTitle = (position) => {
  const saved = typeof position?._id === "string" ? position._id : position;
  return ONE_OF_EACH.find((title) => sameText(title, saved)) ?? null;
};

// Everyone in `people` (activeEmployees) whose position is `title`
const holdersOf = (title, people) =>
  people.filter((person) => sameText(person.position, title));

// ---- Heads ----

// A department becomes part of the path its head is stored under, so a name with a "."
// or a leading "$" can't hold one
const canStoreHead = (department) => !/\.|^\$/.test(department);

// The stored account id for a department, or null; `dropdown` is a Mongoose document
// (Map) or a lean plain object
const storedHeadId = (dropdown, department) => {
  const heads = dropdown?.departmentHeads;
  if (!heads) return null;
  if (heads instanceof Map) return heads.get(department) ?? null;
  return Object.hasOwn(heads, department) ? heads[department] : null;
};

// The people who may head a department: its employees, or nobody for the Board
const candidatesFor = (department, people) =>
  isBoardDepartment(department)
    ? []
    : people.filter((person) => sameText(person.department, department));

// Who heads a department now, or null: the President for the Board, otherwise the stored
// person while they are still one of its Active employees. `people`: activeEmployees().
const headOf = (dropdown, department, people) => {
  if (isBoardDepartment(department)) {
    return holdersOf(PRESIDENT, people)[0] ?? null;
  }
  const id = storedHeadId(dropdown, department);
  return (
    candidatesFor(department, people).find((person) =>
      sameId(person.userId, id),
    ) ?? null
  );
};

const toReplyPerson = ({ userId, name, employeeId, position }) => ({
  userId: String(userId),
  name,
  employeeId,
  position,
});

// One row per department, in the order of the list, for Settings > Manage
const headRows = (dropdown, people) =>
  (dropdown?.departments || []).map((department) => {
    const head = headOf(dropdown, department, people);
    return {
      department,
      headedByPresident: isBoardDepartment(department),
      head: head && toReplyPerson(head),
      candidates: candidatesFor(department, people).map(toReplyPerson),
    };
  });

// A renamed department keeps its head. `dropdown` is a Mongoose document, not yet saved.
// Nothing is carried to a department renamed to "Board" (the President heads it).
const moveHeadSlot = (dropdown, oldName, newName) => {
  const id = storedHeadId(dropdown, oldName);
  if (id === null || oldName === newName) return;
  dropdown.departmentHeads.delete(oldName);
  if (!isBoardDepartment(newName)) dropdown.departmentHeads.set(newName, id);
};

// ---- Database ----

// Every Active employee, by name: { userId, username, name, employeeId, department,
// position }. `filter` narrows the accounts looked at.
const activeEmployees = async (filter = {}) => {
  const accounts = await User.find({
    ...filter,
    status: "Active",
    role: VISIBLE_ROLE,
  })
    .select("username")
    .lean();
  const byUser = { userId: { $in: accounts.map((account) => account._id) } };
  const [employees, settings] = await Promise.all([
    Employee.find(byUser).select("userId firstName lastName employeeId").lean(),
    Settings.find(byUser)
      .select(
        "userId general.jobDescription.department general.jobDescription.position",
      )
      .lean(),
  ]);
  const employeeOf = new Map(employees.map((doc) => [String(doc.userId), doc]));
  const jobOf = new Map(
    settings.map((doc) => [String(doc.userId), doc.general?.jobDescription]),
  );

  return accounts
    .map((account) => {
      const employee = employeeOf.get(String(account._id));
      const job = jobOf.get(String(account._id));
      return {
        userId: account._id,
        username: account.username,
        name: personName(employee, account, { withId: false }),
        employeeId: employee?.employeeId ?? "",
        department: job?.department ?? "",
        position: job?.position ?? "",
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
};

// Rule 5: the refusal when `position` is Vice President or President and an Active
// employee other than `exceptUserId` already holds it, else null
const titleRefusal = async (position, exceptUserId) => {
  const title = oneOfEachTitle(position);
  if (!title) return null;
  const others = await activeEmployees(
    exceptUserId ? { _id: { $ne: exceptUserId } } : {},
  );
  const [holder] = holdersOf(title, others);
  return holder ? MESSAGES.titleTaken(holder.name, title) : null;
};

// titleRefusal for the position a person already has, before their account becomes
// Active (Reinstate, approve sign-up)
const savedTitleRefusal = async (userId) => {
  const settings = await Settings.findOne({ userId })
    .select("general.jobDescription.position")
    .lean();
  return titleRefusal(settings?.general?.jobDescription?.position, userId);
};

// Empties every head slot the person holds: after a resignation or a delete, or, with
// `unlessIn`, after a move (a slot of the department they are in now is kept). The id is
// part of the update, so a new head picked meanwhile is never removed.
const releaseHeadSlots = async (userId, { unlessIn } = {}) => {
  const dropdown = await Dropdown.findOne().select("departmentHeads").lean();
  for (const [department, id] of Object.entries(
    dropdown?.departmentHeads || {},
  )) {
    const kept = unlessIn !== undefined && sameText(department, unlessIn);
    if (!sameId(id, userId) || kept) continue;
    const slot = `departmentHeads.${department}`;
    await Dropdown.updateOne(
      { _id: dropdown._id, [slot]: id },
      { $unset: { [slot]: "" } },
    );
  }
};

// A renamed department is renamed on every employee who holds it, whatever their status
// and however they spell it. Super Admin and Admin accounts are left alone. Answers with
// the account ids changed.
const renameEmployeesDepartment = async (oldName, newName) => {
  const holders = {
    "general.jobDescription.department": {
      $regex: `^\\s*${escapeRegex(oldName.trim())}\\s*$`,
      $options: "i",
    },
    userId: { $nin: await hiddenUserIds() },
  };
  const userIds = await Settings.distinct("userId", holders);
  await Settings.updateMany(holders, {
    $set: { "general.jobDescription.department": newName },
  });
  return userIds;
};

module.exports = {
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
  activeEmployees,
  titleRefusal,
  savedTitleRefusal,
  releaseHeadSlots,
  renameEmployeesDepartment,
};
