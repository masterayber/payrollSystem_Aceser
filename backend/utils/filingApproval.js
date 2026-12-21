// Filings on their approval chain (plan "approvers and roles refresh", F1: FC5 to FC12,
// RL1 to RL3, decision 10). utils/filingChain.js builds and walks the chain and
// utils/approvers.js says who holds and who acts for a step; this file adds:
// - the chain of a Pending filing stored without one (FC12). The chain is always on
//   (F2 removed the switch F1 kept it behind).
// - the Filing page and main account decisions (FC8), which end the chain at once
// - the reliever picker and its checks (RL1, RL2), and what the leave form shows
// - who sees the Approvals page (`approves`, decision 10; always the main account)
// - what the screens read of a filing: its step trail with names, the step it waits
//   on and who can decide it (the Approvals page, the Filing lists, the filer's own)
// - the notification bell's counts of the filings waiting (approvalCounts)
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

// FC12: a Pending filing stored without `steps` (filed before F1) gets its chain from
// step 1, built as people are now (decision 12), each time it is read or decided.
// Answers the filing as it should be read, never saved here (the decision saves it). A
// decided filing without `steps` stays without them.
const withChain = (filing, filer, context) => {
  if (!filing || Array.isArray(filing.steps)) return filing;
  if (filing.status !== FILING_STATUS.PENDING) return filing;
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
// an Admin only while nobody can act on its waiting step (or it has no chain: the
// President's own). The own linked employee check is the route's.
const filingPageRefusal = (kind, filing, filer, caller, context) => {
  if (isSuperAdmin(caller.role)) return null;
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

// The step holders a reliever can act for (RA1, RA5): lowerStepHolders, but nobody of
// the Board
const relievedHolders = (context) =>
  lowerStepHolders(context).filter(
    (holder) => !isBoardDepartment(holder.department),
  );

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
  const holders = relievedHolders(context);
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

// ---- The leave form (RL1, decided ff) ----

// What the leave form shows `filer` besides the reliever options:
// - stepHolder: they hold a filing step a reliever can act for (a department head, an
//   approver, the HR head; never a Board member, so not the Vice President or the
//   President, RA5). The form then says their reliever also approves in their place.
// - defaultRelieverId: their default reliever while that person is still one of their
//   reliever options (the form prefills it, RL1), else null
const leaveFormInfo = (filer, context) => {
  const preset = relieverOptions(filer, context.people).find((option) =>
    sameId(option.userId, filer?.relieverId),
  );
  return {
    stepHolder: relievedHolders(context).some((holder) =>
      sameId(holder.userId, filer?.userId),
    ),
    defaultRelieverId: preset ? preset.userId : null,
  };
};

// ---- What the screens read of a filing ----

// A person as these replies name them, or null
const namedPerson = (person) =>
  person ? { userId: String(person.userId), name: person.name } : null;

// An Active employee's name, or null (nobody, or someone no longer Active)
const nameOf = (userId, context) =>
  findPerson(userId, context.people)?.name ?? null;

// The last day ("YYYY-MM-DD") of the holder's Approved leave covering today, or null
const onLeaveUntil = (holder, context) =>
  (context.leaves || [])
    .filter((leave) => sameId(leave.userId, holder.userId))
    .map((leave) => toDateKey(leave.endDate))
    .sort()
    .pop() ?? null;

// The step a filing waits on (waitingFilingStep's answer) as every read shows it, or
// null: { step, stage, holder, actor, actingFor }.
// - holder: who holds the step, { userId, name }, or null (nobody, or two of one title)
// - actor: who can decide it today, or null when nobody can (FC9: it waits, and the
//   Filing page may decide it, FC8)
// - actingFor: the holder while the actor decides in their place (their reliever, RA7,
//   or the President for the Vice President), with the last day of the holder's leave
const waitingReply = (waiting, context) =>
  waiting
    ? {
        step: waiting.step,
        stage: waiting.stage,
        holder: namedPerson(waiting.holder),
        actor: namedPerson(waiting.actor),
        actingFor: waiting.actingFor
          ? {
              ...namedPerson(waiting.actingFor),
              onLeaveUntil: onLeaveUntil(waiting.actingFor, context),
            }
          : null,
      }
    : null;

// The step trail with who decided each step and for whom (a name is null for someone
// no longer Active)
const namedSteps = (steps, context) =>
  steps.map((entry) => ({
    ...entry,
    ...(entry.decidedBy
      ? { decidedByName: nameOf(entry.decidedBy, context) }
      : {}),
    ...(entry.actingFor
      ? { actingForName: nameOf(entry.actingFor, context) }
      : {}),
  }));

// What a read adds to a stored "leave" or "overtime" filing:
// - steps (with decidedByName, actingForName) and step: its chain. A Pending filing
//   stored without one reads with its chain from step 1 (FC12); a decided one stays
//   without them, and so do these two keys.
// - relieverName (leave only): the reliever's name, or null (none picked, or no longer
//   Active)
// - waiting: waitingReply, null unless it is Pending on a step
// `filer` is read only for a Pending filing, so a decided one may pass null.
const filingRead = (kind, stored, filer, context) => {
  const filing = withChain(stored, filer, context);
  return {
    ...(Array.isArray(filing.steps)
      ? { steps: namedSteps(filing.steps, context), step: filing.step }
      : {}),
    ...(kind === "leave"
      ? { relieverName: nameOf(stored.relieverId, context) }
      : {}),
    waiting: waitingReply(waitingFilingStep(filing, filer, context), context),
  };
};

// A filing as the Approvals page shows it for `caller`, or null when it isn't theirs to
// see: its waiting step is theirs to act on (as holder, or as the reliever of a holder on
// leave), or they decided one of its steps. filingRead plus `canDecide`: the caller acts
// for the waiting step now (FC5).
// The main account (Super Admin brief, decision 1b, rule 2) sees every Pending filing
// and those with a step it decided, and may decide any Pending one: its decision is the
// Filing page's (FC8), which ends the chain. No new power: the decide route is the same.
const approvalsEntry = (kind, stored, filer, caller, context) => {
  const filing = withChain(stored, filer, context);
  const decidedOne = (filing.steps || []).some((entry) =>
    sameId(entry.decidedBy, caller._id),
  );
  if (isSuperAdmin(caller.role)) {
    const pending = stored.status === FILING_STATUS.PENDING;
    if (!pending && !decidedOne) return null;
    return { ...filingRead(kind, stored, filer, context), canDecide: pending };
  }
  const waiting = waitingFilingStep(filing, filer, context);
  const actsNow = sameId(waiting?.actor?.userId, caller._id);
  if (!actsNow && !decidedOne) return null;
  return { ...filingRead(kind, stored, filer, context), canDecide: actsNow };
};

// A filing as the Admin Filing page lists it for `caller` (an admin role): filingRead
// plus `canDecide`, whether the caller may decide it there now (FC8): the main account
// any Pending filing; an Admin only one nobody can act on (filingPageRefusal). The own
// linked employee check stays the decide route's, as on the page before.
const filingPageEntry = (kind, stored, filer, caller, context) => ({
  ...filingRead(kind, stored, filer, context),
  canDecide:
    stored.status === FILING_STATUS.PENDING &&
    filingPageRefusal(
      kind,
      withChain(stored, filer, context),
      filer,
      caller,
      context,
    ) === null,
});

// How many Pending filings wait on `caller`, for the notification bell (plan N1, rules
// 4, 7, 8): { leave, overtime, nobodyCanAct }. `filings` are [{ kind, stored, filer }],
// the Pending filings the Approvals page reads (not the caller's own, no hidden account).
// - leave, overtime: the rows the caller's Approvals page shows with `canDecide`
//   (approvalsEntry). An Employee's only: an Admin approves nothing, and the main
//   account's Approvals lists every Pending filing, which is not "waiting on you"
//   (decision 3), so both stay 0.
// - nobodyCanAct: those nobody can act on now (nobodyCanAct), the ones an Admin may
//   decide on the Filing page (filingPageEntry). Who is shown this count is the bell's
//   rule (utils/notifications.js).
const approvalCounts = (filings, caller, context) => {
  const counts = { leave: 0, overtime: 0, nobodyCanAct: 0 };
  for (const { kind, stored, filer } of filings) {
    if (stored.status !== FILING_STATUS.PENDING) continue;
    if (nobodyCanAct(withChain(stored, filer, context), filer, context)) {
      counts.nobodyCanAct += 1;
    }
    if (caller.role !== "Employee") continue;
    if (approvalsEntry(kind, stored, filer, caller, context)?.canDecide) {
      counts[kind] += 1;
    }
  }
  return counts;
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

// Decision 10 for the sign-in and /me replies: always true for the main account (Super
// Admin brief, rule 1: its Approvals lists everything waiting); false for Admin accounts
// and anyone who is not an Active employee
const loadApproves = async (user) => {
  if (isSuperAdmin(user?.role)) return true;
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
  leaveFormInfo,
  waitingReply,
  filingRead,
  approvalsEntry,
  filingPageEntry,
  approvalCounts,
  loadFiler,
  loadDecisionContext,
  relieverRefusal,
  loadApproves,
};
