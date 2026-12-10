// Each employee's approver and default reliever (plan "approvers and roles refresh", R3:
// AP1 to AP8; revision 7 removed the stand-in), for routes/approvers.js and the
// department move in routes/employee.js. The people lookups and who acts for a step
// (the holder, or their reliever while on leave) are utils/approvers.js and the chain is
// utils/filingChain.js; this file adds:
// - the approver and default reliever checks (AP2 to AP6), pure
// - what Settings > Approvers shows for a person, pure
// - the reads and writes under "Database": the people with their links, everything the
//   approvals read for today (the Approved leaves with their reliever), and AP8's
//   clearing after a department move
// Every check answers { status, error } when it refuses (status is the reply's).
const LeaveApplication = require("../models/leaveApplication");
const Dropdown = require("../models/dropdownOption");
const User = require("../models/authUsers");
const Employee = require("../models/employees");
const Settings = require("../models/settings");
const { MESSAGES: APPROVER_MESSAGES } = require("./approvers");
const { CHAIN_KINDS, chainKind } = require("./filingChain");
const { activeEmployees, isBoardDepartment } = require("./departmentHeads");
const { VISIBLE_ROLE } = require("./hiddenAccounts");
const { personName } = require("./activityLog");
const { manilaToday } = require("./leaveCredits");
const { isOwnLinkedEmployee } = require("./linkedEmployee");
const { normalize } = require("./logisticsAccess");

const MESSAGES = {
  employeeNotFound: APPROVER_MESSAGES.employeeNotFound,
  board: APPROVER_MESSAGES.board,
  headApprover: "A department head's filings go to the Vice President.",
  pickApprover: (department) =>
    `Pick an active employee of the ${department} department as the approver.`,
  ownApprover: "An employee can't be their own approver.",
  pickReliever: (department) =>
    `Pick an active employee of the ${department} department as the reliever.`,
  ownReliever: "An employee can't be their own reliever.",
  nothingToSave: "Pick an approver or a default reliever to save.",
  saved: "Approvers saved.",
};

// The two links PUT /api/approvers/:userId sets, by the field the request sends
const LINK_FIELDS = ["approverId", "relieverId"];

const refuse = (status, error) => ({ status, error });
const sameId = (a, b) => a != null && b != null && String(a) === String(b);
const sameText = (a, b) => normalize(a) === normalize(b);
const findPerson = (userId, people) =>
  userId == null
    ? null
    : (people.find((person) => sameId(person.userId, userId)) ?? null);

// ---- Approver and default reliever (AP2 to AP6) ----

// One link sent for `person`: null when it clears, else the colleague picked, or a
// refusal. AP3 and AP4: an Active employee of the person's own (filled) department, not
// the person.
const checkColleague = (person, value, people, { pick, own }) => {
  if (value === null) return { userId: null };
  if (sameId(value, person.userId)) return refuse(400, own);
  const department = String(person.department ?? "").trim();
  const colleague = findPerson(value, people);
  const sameDepartment =
    colleague !== null && sameText(colleague.department, department);
  if (!department || !sameDepartment) {
    return refuse(400, pick(department || "same"));
  }
  return { userId: colleague.userId };
};

// AP2 to AP6: checks { approverId?, relieverId? } for the employee `userId`. A field left
// out stays as it is; null clears it. Answers a refusal, or { changes } with only the
// sent fields: { approverId: id or null, relieverId: id or null }.
// - AP2: the employee must be Active (404)
// - AP5: no approver for a Board member or a department head (the HR head included);
//   clearing one is always allowed
// - AP3, AP4: see checkColleague
// The AP7 check (an Admin's own linked employee) is the route's guard.
const checkApprovers = (userId, body, context) => {
  const { people } = context;
  const person = findPerson(userId, people);
  if (!person) return refuse(404, MESSAGES.employeeNotFound);
  const input = body && typeof body === "object" ? body : {};
  const sent = LINK_FIELDS.filter((field) => input[field] !== undefined);
  if (sent.length === 0) return refuse(400, MESSAGES.nothingToSave);

  const changes = {};
  if (input.approverId !== undefined) {
    if (input.approverId !== null) {
      if (isBoardDepartment(person.department)) {
        return refuse(400, MESSAGES.board);
      }
      const kind = chainKind(person, context);
      if (kind === CHAIN_KINDS.HEAD || kind === CHAIN_KINDS.HR_HEAD) {
        return refuse(400, MESSAGES.headApprover);
      }
    }
    const approver = checkColleague(person, input.approverId, people, {
      pick: MESSAGES.pickApprover,
      own: MESSAGES.ownApprover,
    });
    if (approver.error) return approver;
    changes.approverId = approver.userId;
  }
  if (input.relieverId !== undefined) {
    const reliever = checkColleague(person, input.relieverId, people, {
      pick: MESSAGES.pickReliever,
      own: MESSAGES.ownReliever,
    });
    if (reliever.error) return reliever;
    changes.relieverId = reliever.userId;
  }
  return { changes };
};

// The update that saves checked `changes` on the job description: a set for an id, an
// unset for null, so a cleared link reads as never set
const linkUpdate = (changes) => {
  const $set = {};
  const $unset = {};
  for (const [field, value] of Object.entries(changes)) {
    const path = `general.jobDescription.${field}`;
    if (value === null) $unset[path] = "";
    else $set[path] = value;
  }
  return {
    ...(Object.keys($set).length > 0 ? { $set } : {}),
    ...(Object.keys($unset).length > 0 ? { $unset } : {}),
  };
};

// ---- What the screens show ----

// A person as a reply names them. `others` (from linkedPeople) holds the stored ids
// that are no longer Active employees: shown with `active: false` (the tab says
// "(resigned)"). An id with no account at all reads as null.
const shortPerson = (userId, context) => {
  if (userId == null) return null;
  const person = findPerson(userId, context.people);
  if (person) {
    return {
      userId: String(person.userId),
      name: person.name,
      employeeId: person.employeeId,
      active: true,
    };
  }
  const other = context.others?.get(String(userId));
  return other
    ? {
        userId: String(userId),
        name: other.name,
        employeeId: other.employeeId,
        active: false,
      }
    : null;
};

// Why a row has no approver picker, or null: "president" (their own filings stay on
// the Filing page, decision 14), "vice-president" (decided by the President, since F1),
// "board" (decided by the President), "head" (a department head or the HR head: the
// VP decides)
const FIXED = {
  [CHAIN_KINDS.PRESIDENT]: "president",
  [CHAIN_KINDS.VICE_PRESIDENT]: "vice-president",
  [CHAIN_KINDS.BOARD]: "board",
  [CHAIN_KINDS.HEAD]: "head",
  [CHAIN_KINDS.HR_HEAD]: "head",
};
const fixedOf = (person, context) =>
  FIXED[chainKind(person, context)] ?? null;

// One row of Settings > Approvers. `ownRecord` marks the calling Admin's own linked
// employee, whose links it can't set (AP7). No stand-in and no filing chain since
// revision 7 (decided w).
const approverRow = (person, context, caller) => ({
  userId: String(person.userId),
  name: person.name,
  employeeId: person.employeeId,
  department: person.department,
  position: person.position,
  approver: shortPerson(person.approverId, context),
  reliever: shortPerson(person.relieverId, context),
  fixed: fixedOf(person, context),
  ownRecord: isOwnLinkedEmployee(caller, person.userId),
});

// Who may be picked, for any row: every Active employee with their department (the
// screen offers only those of the row's department, in any case or spacing)
const candidateRows = (people) =>
  people.map((person) => ({
    userId: String(person.userId),
    name: person.name,
    employeeId: person.employeeId,
    department: person.department,
  }));

// ---- Database ----

// Every Active employee (activeEmployees) with their stored approverId and (default)
// relieverId, as utils/approvers.js reads them
const peopleWithLinks = async () => {
  const people = await activeEmployees();
  const jobs = await Settings.find({
    userId: { $in: people.map((person) => person.userId) },
  })
    .select(
      "userId general.jobDescription.approverId general.jobDescription.relieverId",
    )
    .lean();
  const jobOf = new Map(
    jobs.map((doc) => [String(doc.userId), doc.general?.jobDescription || {}]),
  );
  return people.map((person) => {
    const job = jobOf.get(String(person.userId)) || {};
    return {
      ...person,
      approverId: job.approverId ?? null,
      relieverId: job.relieverId ?? null,
    };
  });
};

// The Approved leaves that may cover `todayKey` (stored as days at 00:00 UTC), with the
// reliever each names (RA2; leaves filed before F1 name none) and when it was filed
// (decided z: of two covering one day, the one filed last names the reliever)
const leavesCovering = (todayKey) =>
  LeaveApplication.find({
    status: "Approved",
    startDate: { $lte: new Date(`${todayKey}T23:59:59.999Z`) },
    endDate: { $gte: new Date(`${todayKey}T00:00:00.000Z`) },
  })
    .select("userId status startDate endDate relieverId appliedAt")
    .lean();

// Everything utils/approvers.js and utils/filingChain.js read, as of today in Manila:
// { people, dropdown, leaves, todayKey }
const loadApprovalContext = async (todayKey = manilaToday()) => {
  const [people, dropdown, leaves] = await Promise.all([
    peopleWithLinks(),
    Dropdown.findOne().select("departments departmentHeads").lean(),
    leavesCovering(todayKey),
  ]);
  return { people, dropdown, leaves, todayKey };
};

// The stored approvers and default relievers that are not Active employees now
// (resigned, inactive): account id (text) -> { name, employeeId }. Super Admin and Admin
// accounts are never read.
const linkedPeople = async (people) => {
  const active = new Set(people.map((person) => String(person.userId)));
  const ids = new Set();
  for (const person of people) {
    for (const id of [person.approverId, person.relieverId]) {
      if (id != null && !active.has(String(id))) ids.add(String(id));
    }
  }
  if (ids.size === 0) return new Map();
  const accounts = await User.find({
    _id: { $in: [...ids] },
    role: VISIBLE_ROLE,
  })
    .select("username firstName lastName")
    .lean();
  const employees = await Employee.find({
    userId: { $in: accounts.map((account) => account._id) },
  })
    .select("userId firstName lastName employeeId")
    .lean();
  const employeeOf = new Map(employees.map((doc) => [String(doc.userId), doc]));
  return new Map(
    accounts.map((account) => {
      const employee = employeeOf.get(String(account._id));
      return [
        String(account._id),
        {
          name: personName(employee, account, { withId: false }),
          employeeId: employee?.employeeId ?? "",
        },
      ];
    }),
  );
};

// AP8 (decision 6): after a department move, the person's own approver and default
// reliever are cleared, and so is every place they were someone else's. A reliever
// named on a leave stays on that leave (decided ee); relieverOf stops them acting (RA3).
const releaseApproverLinks = async (userId) => {
  const job = "general.jobDescription";
  await Settings.updateOne(
    { userId },
    {
      $unset: {
        [`${job}.approverId`]: "",
        [`${job}.relieverId`]: "",
      },
    },
  );
  for (const field of LINK_FIELDS) {
    await Settings.updateMany(
      { [`${job}.${field}`]: userId },
      { $unset: { [`${job}.${field}`]: "" } },
    );
  }
};

module.exports = {
  MESSAGES,
  LINK_FIELDS,
  checkApprovers,
  linkUpdate,
  shortPerson,
  fixedOf,
  approverRow,
  candidateRows,
  peopleWithLinks,
  loadApprovalContext,
  linkedPeople,
  releaseApproverLinks,
};
