// Who holds each approval step, and who may act for it today (plan "approvers and roles
// refresh", sections 2.2 to 2.4). Filings (utils/filingChain.js) and pay changes
// (utils/payChange.js) share these lookups; each has its own chain. Pure functions, no
// database: the caller loads what they read. Nothing here is stored: who holds a step is
// worked out each time, so a new head, HR head, approver or stand-in takes over at once.
//
// `context` holds:
// - people: activeEmployees() (utils/departmentHeads.js). For filings each row also
//   carries the person's `approverId` and `standIn` from their job description.
// - dropdown: the Dropdown document (the stored heads)
// - leaves: Approved leaves that may cover todayKey, anyone's (only for "can act")
// - todayKey: manilaToday(), the day of the action
// `filer` is whose filing it is: { userId, department, position, approverId }, from
// their own record (they may have resigned since they filed).
//
// - Step 1 of a filing is the employee's approver when one is set and still qualifies
//   (an Active employee of the same department, not the employee), else the head of the
//   employee's department.
// - The HR head is the head of the department named "HR"; the Vice President and the
//   President are found by position title (two of one title: nobody is picked).
// - A stand-in acts for a holder who can't act today, only on the days picked, and only
//   at filing steps: pay change steps never use one (decision 4).
// Every rule answers { error, status } when it refuses (status is the reply's).
const {
  PRESIDENT,
  VICE_PRESIDENT,
  HR_DEPARTMENT,
  STAGES,
} = require("../config/approvals");
const { isSuperAdmin } = require("../config/roles");
const { headOf, holdersOf, isBoardDepartment } = require("./departmentHeads");
const { findDuplicate } = require("./dropdownValues");
const { toDateKey, onLeaveOn } = require("./leaveCredits");
const { isOwnLinkedEmployee } = require("./linkedEmployee");
const { normalize } = require("./logisticsAccess");

const MESSAGES = {
  employeeNotFound: "Employee not found.",
  board: "Board members' requests are decided by the President.",
  pickStandIn: (department) =>
    `Pick an active employee of the ${department} department as the stand-in.`,
  ownStandIn: "An employee can't be their own stand-in.",
  standInDays:
    "Enter the stand-in's first and last day, ending today or later.",
  notYourStandIn: "You can't pick a stand-in for this employee.",
  ownRecord: "You can't act on your own employee record.",
};

const refuse = (status, error) => ({ status, error });

const sameId = (a, b) => a != null && b != null && String(a) === String(b);
const sameText = (a, b) => normalize(a) === normalize(b);

// A real calendar day: "2026-02-30" would roll over to March 2
const isDayKey = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  toDateKey(`${value}T00:00:00Z`) === value;

const isHrDepartment = (department) => sameText(department, HR_DEPARTMENT);

// The Active employee with this account id, or null
const findPerson = (userId, people) =>
  userId == null
    ? null
    : (people.find((person) => sameId(person.userId, userId)) ?? null);

// ---- Who holds a step ----

// The head of a department now, or null. Heads are kept under the list's spelling,
// which may not be the employee's. The Board has none here: its people's requests go to
// the President, found by title.
const departmentHeadOf = (department, { dropdown, people }) => {
  if (isBoardDepartment(department)) return null;
  const listed = findDuplicate(dropdown?.departments, department);
  return listed === null ? null : headOf(dropdown, listed, people);
};

// The head of "HR", or null
const hrHeadOf = (context) => departmentHeadOf(HR_DEPARTMENT, context);

// The filer's approver while they still qualify: an Active employee of the filer's own
// department (not blank, not the Board), and not the filer. Otherwise null, and the
// department head takes step 1 (the stored id stays).
const approverOf = (filer, { people }) => {
  const approver = findPerson(filer?.approverId, people);
  const qualifies =
    approver !== null &&
    !sameId(approver.userId, filer.userId) &&
    normalize(filer.department) !== "" &&
    !isBoardDepartment(filer.department) &&
    sameText(approver.department, filer.department);
  return qualifies ? approver : null;
};

// Everyone who holds a stage for this filer now: one person when all is well, none, or
// more than one (a title two people hold). Approver and Head are both step 1: the
// approver if one qualifies, else the department head. The HR head, Vice President and
// President stages don't read the filer, so a pay change passes null.
const stageHolders = (stage, filer, context) => {
  const { people } = context;
  if (stage === STAGES.VICE_PRESIDENT) return holdersOf(VICE_PRESIDENT, people);
  if (stage === STAGES.PRESIDENT) return holdersOf(PRESIDENT, people);
  let holder = null;
  if (stage === STAGES.HR_HEAD) holder = hrHeadOf(context);
  if (stage === STAGES.APPROVER || stage === STAGES.HEAD) {
    holder =
      approverOf(filer, context) ??
      departmentHeadOf(filer.department, context);
  }
  return holder ? [holder] : [];
};

// ---- Who may act today (FC1, FC2) ----

// The account ids (as text) of the people on an Approved leave today
const awayToday = (context) => onLeaveOn(context.leaves, context.todayKey);

// The holder's stand-in when one may act today: picked for a range that includes today,
// still an Active employee of the holder's department, and not the holder. Else null.
const standInOf = (holder, context) => {
  const standIn = holder?.standIn;
  if (!standIn?.userId || isBoardDepartment(holder.department)) return null;
  const from = toDateKey(standIn.from);
  const to = toDateKey(standIn.to);
  const { todayKey, people } = context;
  if (!from || !to || todayKey < from || todayKey > to) return null;
  const person = findPerson(standIn.userId, people);
  const qualifies =
    person !== null &&
    !sameId(person.userId, holder.userId) &&
    sameText(person.department, holder.department);
  return qualifies ? person : null;
};

// Who acts for a filing stage today: { holder, actor, standingIn }.
// - holder: who holds it (null with nobody, or with two of one title)
// - actor: who may decide it today, or null when nobody can (FC9: the step waits). FC1:
//   an Active employee, not on an Approved leave covering today, not the filer. FC2: the
//   holder when they can, else their stand-in when the stand-in can.
// - standingIn: true when the actor is the holder's stand-in
const stepActor = (stage, filer, context) => {
  const holders = stageHolders(stage, filer, context);
  const holder = holders.length === 1 ? holders[0] : null;
  const nobody = { holder, actor: null, standingIn: false };
  if (!holder) return nobody;

  const away = awayToday(context);
  const canAct = (person) =>
    !away.has(String(person.userId)) && !sameId(person.userId, filer.userId);
  if (canAct(holder)) return { holder, actor: holder, standingIn: false };
  const standIn = standInOf(holder, context);
  return standIn && canAct(standIn)
    ? { holder, actor: standIn, standingIn: true }
    : nobody;
};

// ---- Picking a stand-in (SI) ----

// SI1 and AP7: why the caller can't set or clear `person`'s stand-in, or null. The main
// account may; so may an Admin with the Approvers tick (`context.canManageApprovers`),
// except for its own linked employee; so may the head of the person's department,
// for anyone in it, the head's own record included (decision 5).
const standInPickerRefusal = (caller, person, context) => {
  if (isSuperAdmin(caller?.role)) return null;
  if (isOwnLinkedEmployee(caller, person.userId)) {
    return refuse(403, MESSAGES.ownRecord);
  }
  if (context.canManageApprovers) return null;
  const head = departmentHeadOf(person.department, context);
  return head && sameId(head.userId, caller?._id)
    ? null
    : refuse(403, MESSAGES.notYourStandIn);
};

// SI2 to SI5: checks a stand-in sent for the employee `userId` ({ userId, from, to },
// days as "YYYY-MM-DD", or { userId: null } to clear it). A refusal, or { standIn } to
// save in place of the old one: null, or { userId, from, to, setBy } with the days as
// Dates at 00:00 UTC. AP2: the employee must be Active.
const checkStandIn = (userId, body, caller, context) => {
  const { people, todayKey } = context;
  const person = findPerson(userId, people);
  if (!person) return refuse(404, MESSAGES.employeeNotFound);
  if (isBoardDepartment(person.department)) return refuse(400, MESSAGES.board);
  if (body?.userId === null) return { standIn: null };
  if (sameId(body?.userId, person.userId)) {
    return refuse(400, MESSAGES.ownStandIn);
  }

  const department = String(person.department ?? "").trim();
  const standIn = findPerson(body?.userId, people);
  if (!department || !standIn || !sameText(standIn.department, department)) {
    return refuse(400, MESSAGES.pickStandIn(department || "same"));
  }

  const { from, to } = body;
  if (!isDayKey(from) || !isDayKey(to) || from > to || to < todayKey) {
    return refuse(400, MESSAGES.standInDays);
  }
  return {
    standIn: {
      userId: standIn.userId,
      from: new Date(`${from}T00:00:00Z`),
      to: new Date(`${to}T00:00:00Z`),
      setBy: caller._id,
    },
  };
};

module.exports = {
  MESSAGES,
  isHrDepartment,
  departmentHeadOf,
  hrHeadOf,
  approverOf,
  stageHolders,
  standInOf,
  stepActor,
  standInPickerRefusal,
  checkStandIn,
};
