// Who holds each approval step, and who may act for it today (plan "approvers and roles
// refresh", sections 2.2 to 2.4). Filings (utils/filingChain.js) and pay changes
// (utils/payChange.js) share these lookups; each has its own chain. Pure functions, no
// database: the caller loads what they read. Nothing here is stored: who holds a step is
// worked out each time, so a new head, HR head, approver or default reliever takes over
// at once.
//
// `context` holds:
// - people: activeEmployees() (utils/departmentHeads.js). For filings each row also
//   carries the person's `approverId` and default `relieverId` from their job
//   description.
// - dropdown: the Dropdown document (the stored heads)
// - leaves: Approved leaves that may cover todayKey, anyone's, each with its
//   `relieverId` (if it names one) and `appliedAt` (for "can act" and who relieves)
// - todayKey: manilaToday(), the day of the action
// `filer` is whose filing it is: { userId, department, position, approverId }, from
// their own record (they may have resigned since they filed).
//
// - Step 1 of a filing is the employee's approver when one is set and still qualifies
//   (an Active employee of the same department, not the employee), else the head of the
//   employee's department.
// - The HR head is the head of the department named "HR"; the Vice President and the
//   President are found by position title (two of one title: nobody is picked).
// - A holder on an Approved leave covering today is acted for by their reliever (RA1 to
//   RA7, revision 7): the one named on that leave, else their default reliever. Only at
//   filing steps below the Vice President, never for a Board member, and never at a pay
//   change step (decision 4). Nothing passes on to the reliever's own reliever.
// - The Vice President on an Approved leave: the President decides her filing steps (a
//   fixed rule, "Question 3, decided"; not a reliever).
const {
  PRESIDENT,
  VICE_PRESIDENT,
  HR_DEPARTMENT,
  STAGES,
} = require("../config/approvals");
const { headOf, holdersOf, isBoardDepartment } = require("./departmentHeads");
const { findDuplicate } = require("./dropdownValues");
const { leaveCovers, onLeaveOn } = require("./leaveCredits");
const { normalize } = require("./logisticsAccess");

const MESSAGES = {
  employeeNotFound: "Employee not found.",
  board: "Board members' requests are decided by the President.",
};

// RA5 (decided dd): no reliever acts at these stages, whatever the holder's department
const NO_RELIEVER_STAGES = [STAGES.VICE_PRESIDENT, STAGES.PRESIDENT];

const sameId = (a, b) => a != null && b != null && String(a) === String(b);
const sameText = (a, b) => normalize(a) === normalize(b);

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

// ---- Who may act today (FC1, FC2, RA1 to RA7) ----

// The account ids (as text) of the people on an Approved leave today
const awayToday = (context) => onLeaveOn(context.leaves, context.todayKey);

// When a leave was filed, as a number to compare (0 when unknown)
const filedAt = (leave) => new Date(leave.appliedAt ?? 0).getTime() || 0;

// RA1, RA2: the holder's Approved leave covering today, or null. Two of them: the one
// filed last (decided z); on a tie, the later one in the list.
const leaveCoveringToday = (holder, { leaves, todayKey }) =>
  (leaves || [])
    .filter(
      (leave) =>
        sameId(leave.userId, holder.userId) && leaveCovers(leave, todayKey),
    )
    .reduce(
      (last, leave) =>
        last === null || filedAt(leave) >= filedAt(last) ? leave : last,
      null,
    );

// The holder's reliever today (RA1 to RA3, RA5), or null. Only while the holder is on an
// Approved leave covering today (a Pending or Disapproved one doesn't count). The
// reliever named on that leave; when it names none (or was filed before leaves named
// one), the holder's default reliever as it is now (decided bb). Either must still be an
// Active employee of the holder's department and not the holder: a named reliever who no
// longer qualifies is nobody, with no fallback to the default one (RA3). Never for a
// holder in the Board (RA5). Whether the reliever can act today (RA4) is stepActor's.
const relieverOf = (holder, context) => {
  if (!holder || normalize(holder.department) === "") return null;
  if (isBoardDepartment(holder.department)) return null;
  const leave = leaveCoveringToday(holder, context);
  if (!leave) return null;
  const named = leave.relieverId ?? holder.relieverId;
  const reliever = findPerson(named, context.people);
  const qualifies =
    reliever !== null &&
    !sameId(reliever.userId, holder.userId) &&
    sameText(reliever.department, holder.department);
  return qualifies ? reliever : null;
};

// Who acts for a filing stage today: { holder, actor, relieving }.
// - holder: who holds it (null with nobody, or with two of one title)
// - actor: who may decide it today, or null when nobody can (FC9: the step waits). FC1:
//   an Active employee, not on an Approved leave covering today, not the filer. FC2:
//   the holder when they can, else their reliever (relieverOf) when the reliever can
//   (RA4: not on an Approved leave today, not the filer; nothing passes on to the
//   reliever's own reliever). No reliever at the Vice President or President stage
//   (RA5); the President acts for a Vice President on an Approved leave (fixed rule).
//   Pay changes never call this, so no reliever takes a pay step (RA6).
// - relieving: true when the actor acts in the holder's place (their reliever, or the
//   President for the Vice President; RA7: the step records the holder as `actingFor`)
const stepActor = (stage, filer, context) => {
  const holders = stageHolders(stage, filer, context);
  const holder = holders.length === 1 ? holders[0] : null;
  const nobody = { holder, actor: null, relieving: false };
  if (!holder) return nobody;

  const away = awayToday(context);
  const canAct = (person) =>
    !away.has(String(person.userId)) && !sameId(person.userId, filer.userId);
  if (canAct(holder)) return { holder, actor: holder, relieving: false };
  if (stage === STAGES.VICE_PRESIDENT) {
    // Question 3 (decided Dec 3): while the Vice President is on an Approved leave, the
    // President decides her steps. A fixed rule, not a reliever (RA5 still holds); the
    // step records the Vice President as `actingFor`.
    const presidents = holdersOf(PRESIDENT, context.people);
    const president = presidents.length === 1 ? presidents[0] : null;
    return president &&
      away.has(String(holder.userId)) &&
      !sameId(president.userId, holder.userId) &&
      canAct(president)
      ? { holder, actor: president, relieving: true }
      : nobody;
  }
  if (NO_RELIEVER_STAGES.includes(stage)) return nobody;
  const reliever = relieverOf(holder, context);
  return reliever && canAct(reliever)
    ? { holder, actor: reliever, relieving: true }
    : nobody;
};

module.exports = {
  MESSAGES,
  isHrDepartment,
  departmentHeadOf,
  hrHeadOf,
  approverOf,
  stageHolders,
  relieverOf,
  stepActor,
};
