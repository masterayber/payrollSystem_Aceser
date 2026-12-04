// Filings on their approval chain (plan "approvers and roles refresh", F1: FC5 to FC12,
// RL1 to RL3, decision 10). utils/filingChain.js builds and walks the chain and
// utils/approvers.js says who holds and who acts for a step; this file adds:
// - the switch (FC12): off until F2, so the Filing page decides every filing as today
// - the Filing page and main account decisions (FC8), which end the chain at once
// - the reliever picker and its checks (RL1, RL2)
// - who sees the Approvals page (`approves`, decision 10)
// - the reads under "Database": the filer as they are now, the reliever's leaves, and
//   everything a decision reads (loadApprovalContext from utils/approverLinks.js)
// Every check answers { status, error } when it refuses (status is the reply's).
const mongoose = require("mongoose");
const LeaveApplication = require("../models/leaveApplication");
const Settings = require("../models/settings");
const Employee = require("../models/employees");
const {
  PRESIDENT,
  VICE_PRESIDENT,
  FILING_STEP_STATUS,
  FILING_SKIP_REASONS,
  FILING_VIA,
} = require("../config/approvals");
const { isSuperAdmin } = require("../config/roles");
const { holdersOf, isBoardDepartment } = require("./departmentHeads");
const { approverOf, departmentHeadOf, hrHeadOf } = require("./approvers");
const {
  FILING_STATUS,
  buildFilingChain,
  waitingFilingStep,
} = require("./filingChain");
const { loadApprovalContext } = require("./approverLinks");
const { toDateKey } = require("./leaveCredits");
const { normalize } = require("./logisticsAccess");

// FC12: the chain is off until F2 turns it on. While off, the Filing page decides every
// filing (FC8 without the "nobody can act" limit) and the Approvals page decides none.
// Tests turn it on with setChainOn(true).
const SWITCH = { on: false };
const isChainOn = () => SWITCH.on;
const setChainOn = (on) => {
  SWITCH.on = Boolean(on);
};

const KIND_LABELS = { leave: "leave", overtime: "overtime request" };

const MESSAGES = {
  waitingFor: (kind, name) =>
    `This ${KIND_LABELS[kind]} is waiting for ${name}.`,
  filingPage: "the Filing page",
  notOnApprovals: (kind) =>
    `This ${KIND_LABELS[kind]} is decided on the Filing page.`,
  pickReliever:
    "Pick an active colleague from your department as your reliever.",
  ownReliever: "You can't be your own reliever.",
  relieverOnLeave: (name) =>
    `${name} is on leave on some of these days. Pick another reliever.`,
  editAfterApproval: (kind, step) =>
    `This ${KIND_LABELS[kind]} was already approved at step ${step}, so it can't be edited. Delete it and file again.`,
};

const refuse = (status, error) => ({ status, error });
const sameId = (a, b) => a != null && b != null && String(a) === String(b);
const sameText = (a, b) => normalize(a) === normalize(b);
const findPerson = (userId, people) =>
  userId == null
    ? null
    : (people.find((person) => sameId(person.userId, userId)) ?? null);

// ---- The chain on a filing ----

// FC12: a Pending filing from before F1 has no `steps`; with the switch on it gets its
// chain from step 1, built as people are now (decision 12). Answers the filing as it
// should be read, never saved here (the decision saves it).
const withChain = (filing, filer, context) => {
  if (!filing || Array.isArray(filing.steps)) return filing;
  if (!isChainOn() || filing.status !== FILING_STATUS.PENDING) return filing;
  return { ...filing, ...buildFilingChain(filer, context) };
};

// The first approved step's place, or 0 (FC10: a leave can't be edited after it)
const firstApprovedStep = (filing) => {
  const at = (filing?.steps || []).findIndex(
    (entry) => entry.status === FILING_STEP_STATUS.APPROVED,
  );
  return at + 1;
};

// Who the refusal names for a waiting step (FC5, FC8): who acts for it, else its holder,
// else the Filing page
const waitingName = (waiting) =>
  waiting?.actor?.name ?? waiting?.holder?.name ?? MESSAGES.filingPage;

// Whether nobody can act on the filing's waiting step (FC8, FC9): no step waits (no
// chain), or the step has nobody who can act today
const nobodyCanAct = (filing, filer, context) => {
  const waiting = waitingFilingStep(filing, filer, context);
  return !waiting || waiting.actor === null;
};

// FC8: who may decide a filing on the Filing page, before anything is saved: null when
// the caller may, else a refusal. The main account may decide any filing at any step;
// an Admin only while nobody can act on its waiting step. With the switch off, any
// Admin with the Filing tick (as today). The own linked employee check is the route's.
const filingPageRefusal = (kind, filing, filer, caller, context) => {
  if (!isChainOn() || isSuperAdmin(caller.role)) return null;
  const waiting = waitingFilingStep(filing, filer, context);
  if (!waiting || waiting.actor === null) return null;
  return refuse(403, MESSAGES.waitingFor(kind, waitingName(waiting)));
};

// FC8: a decision on the Filing page or by the main account ends the chain at once: the
// waiting step gets the decision, who, when and `via`; the later steps are Skipped
// "decided on the Filing page". A filing with no chain only gets its status. Answers
// { status, steps?, step? } to save.
const filingPageDecision = (filing, decider, decision, now) => {
  if (!Array.isArray(filing.steps) || filing.steps.length === 0) {
    return { status: decision };
  }
  const via = isSuperAdmin(decider.role)
    ? FILING_VIA.MAIN_ACCOUNT
    : FILING_VIA.FILING_PAGE;
  const at = Math.max(0, (filing.step || 1) - 1);
  const steps = filing.steps.map((entry, index) => {
    if (index < at) return { ...entry };
    if (index === at) {
      return {
        ...entry,
        status: decision,
        decidedBy: decider._id,
        decidedAt: now,
        via,
      };
    }
    return {
      ...entry,
      status: FILING_STEP_STATUS.SKIPPED,
      skipReason: FILING_SKIP_REASONS.FILING_PAGE,
    };
  });
  return { status: decision, steps, step: at + 1 };
};

// ---- The reliever (RL1, RL2) ----

// RL1: who the filer may pick: their default reliever (when they still qualify) first,
// then every other Active colleague of the same department, by name. Never the filer;
// nobody without a department. Answers [{ userId, name }].
const relieverOptions = (filer, people) => {
  const department = normalize(filer?.department);
  if (!filer || department === "") return [];
  const colleagues = people
    .filter(
      (person) =>
        !sameId(person.userId, filer.userId) &&
        sameText(person.department, filer.department),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const preset = colleagues.find((person) =>
    sameId(person.userId, filer.relieverId),
  );
  const ordered = preset
    ? [preset, ...colleagues.filter((person) => person !== preset)]
    : colleagues;
  return ordered.map((person) => ({
    userId: String(person.userId),
    name: person.name,
  }));
};

// RL2, the part with no database: the reliever sent must be one of relieverOptions and
// not the filer. Answers a refusal, or { reliever } (the person picked).
const checkRelieverPick = (filer, relieverId, people) => {
  if (sameId(relieverId, filer.userId)) {
    return refuse(400, MESSAGES.ownReliever);
  }
  const picked = relieverOptions(filer, people).find((option) =>
    sameId(option.userId, relieverId),
  );
  if (!picked) return refuse(400, MESSAGES.pickReliever);
  return { reliever: picked };
};

// RL2, the leave part: a refusal when one of the reliever's Approved or Pending leaves
// shares a day with the leave being filed ({ startKey, endKey }), else null
const relieverLeaveRefusal = (reliever, theirLeaves, dates) => {
  const overlaps = (theirLeaves || []).some(
    (leave) =>
      ["Approved", "Pending"].includes(leave.status) &&
      toDateKey(leave.startDate) <= dates.endKey &&
      toDateKey(leave.endDate) >= dates.startKey,
  );
  return overlaps ? refuse(400, MESSAGES.relieverOnLeave(reliever.name)) : null;
};

// ---- Who sees the Approvals page (decision 10) ----

// The people who hold a filing step below the Vice President now: every department's
// head (not the Board), the HR head, and every approver who qualifies
const lowerStepHolders = (context) => {
  const holders = new Map();
  const add = (person) => {
    if (person) holders.set(String(person.userId), person);
  };
  for (const department of context.dropdown?.departments || []) {
    if (!isBoardDepartment(department)) {
      add(departmentHeadOf(department, context));
    }
  }
  add(hrHeadOf(context));
  for (const person of context.people) add(approverOf(person, context));
  return [...holders.values()];
};

// Decision 10: whether `userId` holds or may hold a filing or pay step: a department
// head, an approver, the HR head, the Vice President or the President, or a reliever who
// may act: the default reliever of a step holder below the VP (not in the Board, RA5),
// or the reliever named on a current or future Approved leave of one. `holderLeaves`:
// the Approved leaves ending today or later, with their relieverId.
const approvesFor = (userId, context, holderLeaves) => {
  const { people } = context;
  const me = findPerson(userId, people);
  if (!me) return false;
  const isMe = (person) => sameId(person?.userId, userId);
  if (holdersOf(PRESIDENT, people).some(isMe)) return true;
  if (holdersOf(VICE_PRESIDENT, people).some(isMe)) return true;
  const holders = lowerStepHolders(context).filter(
    (holder) => !isBoardDepartment(holder.department),
  );
  if (holders.some(isMe)) return true;
  const sameDepartment = (holder) => sameText(holder.department, me.department);
  if (holders.some((h) => sameId(h.relieverId, userId) && sameDepartment(h))) {
    return true;
  }
  return (holderLeaves || []).some((leave) => {
    if (!sameId(leave.relieverId, userId)) return false;
    const holder = holders.find((h) => sameId(h.userId, leave.userId));
    return Boolean(holder) && sameDepartment(holder);
  });
};

// ---- The Approvals page list ----

// A filing as the Approvals page shows it for `caller`, or null when it isn't theirs to
// see: its waiting step is theirs to act on (as holder, or as the reliever of a holder on
// leave), or they decided one of its steps. `holderLeaveEnd`: the last day of the
// holder's leave while the caller relieves them ("on leave until ...").
const approvalsEntry = (filing, filer, caller, context) => {
  const waiting = waitingFilingStep(filing, filer, context);
  const actsNow = sameId(waiting?.actor?.userId, caller._id);
  const decidedOne = (filing.steps || []).some((entry) =>
    sameId(entry.decidedBy, caller._id),
  );
  if (!actsNow && !decidedOne) return null;
  const holderLeave =
    actsNow && waiting.actingFor
      ? (context.leaves || [])
          .filter((leave) => sameId(leave.userId, waiting.actingFor.userId))
          .map((leave) => toDateKey(leave.endDate))
          .sort()
          .pop()
      : null;
  return {
    canDecide: actsNow,
    waiting: waiting
      ? {
          step: waiting.step,
          stage: waiting.stage,
          holder: waiting.holder
            ? {
                userId: String(waiting.holder.userId),
                name: waiting.holder.name,
              }
            : null,
          actingFor: waiting.actingFor
            ? {
                userId: String(waiting.actingFor.userId),
                name: waiting.actingFor.name,
                onLeaveUntil: holderLeave ?? null,
              }
            : null,
        }
      : null,
  };
};

// ---- Database ----

// The filer as the chain reads them: from the Active people when they are one, else
// their own stored job description (they may have resigned since they filed)
const loadFiler = async (userId, people) => {
  const active = findPerson(userId, people);
  if (active) return active;
  const settings = await Settings.findOne({ userId })
    .select(
      "general.jobDescription.department general.jobDescription.position general.jobDescription.approverId general.jobDescription.relieverId",
    )
    .lean();
  const job = settings?.general?.jobDescription || {};
  const employee = await Employee.findOne({ userId })
    .select("firstName lastName")
    .lean();
  return {
    userId,
    name: employee
      ? `${employee.firstName ?? ""} ${employee.lastName ?? ""}`.trim()
      : null,
    department: job.department ?? "",
    position: job.position ?? "",
    approverId: job.approverId ?? null,
    relieverId: job.relieverId ?? null,
  };
};

// Everything a decision reads, as of now: loadApprovalContext plus `now`
const loadDecisionContext = async (now = new Date()) => ({
  ...(await loadApprovalContext()),
  now,
});

// RL2 in full for `filer` and the leave's days: null, or a refusal
const relieverRefusal = async (filer, relieverId, people, dates, excludeId) => {
  if (!mongoose.isValidObjectId(relieverId)) {
    return refuse(400, MESSAGES.pickReliever);
  }
  const pick = checkRelieverPick(filer, relieverId, people);
  if (pick.error) return pick;
  const theirLeaves = await LeaveApplication.find({
    userId: relieverId,
    status: { $in: ["Approved", "Pending"] },
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  })
    .select("status startDate endDate")
    .lean();
  return relieverLeaveRefusal(pick.reliever, theirLeaves, dates);
};

// Decision 10 for the sign-in and /me replies: false for Admin accounts and anyone who
// is not an Active employee
const loadApproves = async (user) => {
  if (!user || user.role !== "Employee") return false;
  const context = await loadApprovalContext();
  const holderLeaves = await LeaveApplication.find({
    status: "Approved",
    relieverId: user._id,
    endDate: { $gte: new Date(`${context.todayKey}T00:00:00.000Z`) },
  })
    .select("userId relieverId endDate")
    .lean();
  return approvesFor(user._id, context, holderLeaves);
};

module.exports = {
  MESSAGES,
  isChainOn,
  setChainOn,
  withChain,
  firstApprovedStep,
  waitingName,
  nobodyCanAct,
  filingPageRefusal,
  filingPageDecision,
  relieverOptions,
  checkRelieverPick,
  relieverLeaveRefusal,
  approvesFor,
  approvalsEntry,
  loadFiler,
  loadDecisionContext,
  relieverRefusal,
  loadApproves,
};
