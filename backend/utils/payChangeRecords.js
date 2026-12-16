// Pay change requests in the database (pay change approval, PR C2): what each action
// reads, fresh every time (C1 handover), and what the final approval saves. The rules
// are utils/payChange.js (pure); the routes are routes/payChanges.js.
// - The context a rule reads: the employee as they are now, their whole pay history,
//   every Active employee with the stored heads (loadApprovalContext), and the accounts
//   that sent the request. Who holds a step is always worked out from these, never
//   stored.
// - The final approval keeps the request open while it writes the pay history, so no
//   other request can open for the employee before a failed write is put back.
// - The sign-in and /me badge counts (decided o: read on page load, no live push), and
//   the decidesPay flag that shows the Approvals page's Pay changes tab (C4).
// - What the locks read and save (C3): the facts for lockRefusal (loadLockFacts), the
//   cancel of a deleted employee's open request (rule 28), and the HR head step of a
//   request whose employee has just become the HR head (saveOwnPaySkips).
// - Add Employee's first pay (C7b, sendFirstPay): the typed pay goes out as a first-pay
//   request, or the reason it can't.
const mongoose = require("mongoose");

const PayChangeRequest = require("../models/payChangeRequest");
const BasicPayChange = require("../models/basicPayChange");
const User = require("../models/authUsers");
const Employee = require("../models/employees");
const Settings = require("../models/settings");
const {
  STAGES,
  REQUEST_STATUS,
  PAY_SOURCES,
} = require("../config/approvals");
const { isAdminRole, isSuperAdmin } = require("../config/roles");
const { loadApprovalContext } = require("./approverLinks");
const { personName } = require("./activityLog");
const { VISIBLE_ROLE } = require("./hiddenAccounts");
const { canUseAdminPage } = require("./pageAccess");
const { payScope } = require("./payVisibility");
const {
  DELETED_REASON,
  senderIds,
  stateFilter,
  waitingStep,
  actRefusal,
  cancelRequest,
  currentPayUpdates,
  waitingOn,
  stepHolders,
  sendRequest,
} = require("./payChange");

// The Admin tick for the requester's side (decided a)
const PAY_CHANGES_KEY = "pay-changes";

const toDay = (dayKey) => new Date(`${dayKey}T00:00:00Z`);

// ---- Reads ----

// The person whose pay it is, as the rules read them: { userId, name, employeeId, role,
// status, job }, or null when the id is not valid, there is no such account, or it is an
// Admin or the main account (hidden: answered as "Employee not found.")
const loadEmployee = async (userId) => {
  if (!mongoose.isValidObjectId(userId)) return null;
  const account = await User.findOne({ _id: userId, role: VISIBLE_ROLE })
    .select("username firstName lastName role status")
    .lean();
  if (!account) return null;
  const [employee, settings] = await Promise.all([
    Employee.findOne({ userId }).select("firstName lastName employeeId").lean(),
    Settings.findOne({ userId }).select("general.jobDescription").lean(),
  ]);
  return {
    userId: account._id,
    name: personName(employee, account, { withId: false }),
    employeeId: employee?.employeeId ?? "",
    role: account.role,
    status: account.status,
    job: settings?.general?.jobDescription || {},
  };
};

// The employee's whole pay history
const loadHistory = (userId) =>
  BasicPayChange.find({ userId })
    .select("amount effectiveFrom changedAt source")
    .lean();

// The accounts that sent the request, or accepted or resent it, as the rules read them
const loadSenders = (request) =>
  User.find({ _id: { $in: senderIds(request) } })
    .select("role linkedEmployeeId")
    .lean();

// What every request of one reply shares: the people, the heads, the leaves, today and
// now
const loadShared = async () => ({
  ...(await loadApprovalContext()),
  now: new Date(),
});

// Everything the rules read for one employee: `shared` plus the employee and their
// history (and, for a stored request, its senders)
const loadContext = async (userId, shared, request = null) => {
  const [employee, history, senders] = await Promise.all([
    loadEmployee(userId),
    loadHistory(userId),
    request ? loadSenders(request) : [],
  ]);
  return { ...shared, employee, history, senders };
};

// A stored request by id, lean, or null
const findRequest = (id) =>
  mongoose.isValidObjectId(id) ? PayChangeRequest.findById(id).lean() : null;

// Account id -> name, for the names in a reply. With `employeesOnly` an Admin account or
// the main account has no name (an approver never sees one, decided h).
const loadNames = async (ids, { employeesOnly = false } = {}) => {
  const unique = [
    ...new Set(
      ids.filter((id) => id != null).map(String).filter(mongoose.isValidObjectId),
    ),
  ];
  const accounts = await User.find({
    _id: { $in: unique },
    ...(employeesOnly ? { role: VISIBLE_ROLE } : {}),
  })
    .select("username firstName lastName")
    .lean();
  const employees = await Employee.find({
    userId: { $in: accounts.map((one) => one._id) },
  })
    .select("userId firstName lastName employeeId")
    .lean();
  const employeeOf = new Map(employees.map((doc) => [String(doc.userId), doc]));
  const names = new Map(
    accounts.map((one) => [
      String(one._id),
      personName(employeeOf.get(String(one._id)), one, { withId: false }),
    ]),
  );
  return (id) => (id == null ? null : (names.get(String(id)) ?? null));
};

// ---- Saves ----

// Saves an action's `fields` on the request as it was loaded (stateFilter): the saved
// request, or null when it changed meanwhile (409)
const saveFields = (loaded, fields) =>
  PayChangeRequest.findOneAndUpdate(
    stateFilter(loaded),
    { $set: fields },
    { new: true, runValidators: true },
  ).lean();

// What a failed final approval puts back: the request as it was loaded
const restoreUpdate = (loaded) => {
  const unset = {};
  if (!("replacedAmount" in loaded)) unset.replacedAmount = "";
  if (!("sentAndApprovedBySameAccount" in loaded)) {
    unset.sentAndApprovedBySameAccount = "";
  }
  return {
    $set: {
      status: loaded.status,
      open: true,
      step: loaded.step,
      rounds: loaded.rounds,
      ...("replacedAmount" in loaded
        ? { replacedAmount: loaded.replacedAmount }
        : {}),
    },
    ...(Object.keys(unset).length ? { $unset: unset } : {}),
  };
};

// Writes the pay history records of a final approval (rule 18, N9), in order: the
// Baseline only when that day has no record yet, then the approved pay over any record
// on its day. Days are saved at 00:00 UTC. Answers the approved record. A Baseline left
// behind by a later failure changes no day's pay (it is the pay those days already had).
const writeRecords = async (request, records, approver, now) => {
  let approved = null;
  const sender = request.rounds[request.rounds.length - 1].startedBy;
  for (const { amount, effectiveFrom, source } of records) {
    const day = { userId: request.userId, effectiveFrom: toDay(effectiveFrom) };
    if (source === PAY_SOURCES.BASELINE) {
      await BasicPayChange.updateOne(
        day,
        {
          $setOnInsert: {
            amount,
            source,
            requestId: request._id,
            changedBy: sender,
            changedAt: now,
          },
        },
        { upsert: true },
      );
    } else {
      approved = await BasicPayChange.findOneAndUpdate(
        day,
        {
          $set: {
            amount,
            source,
            requestId: request._id,
            approvedBy: approver._id,
            changedBy: sender,
            changedAt: now,
          },
        },
        { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
      ).lean();
    }
  }
  return approved;
};

// The saved pay is a copy of the pay in force today (rule 27, N10): brought in line with
// the history after a final approval. A failed copy is reported in the server console
// only: the history is what counts (the 13th month reads it), and the daily job (C3)
// brings the copy in line.
const syncSavedPay = async (userId, job, todayKey) => {
  try {
    const history = await loadHistory(userId);
    const [update] = currentPayUpdates([{ userId, job, history }], todayKey);
    if (!update) return;
    await Settings.updateOne(
      { userId },
      {
        $set: {
          "general.jobDescription.basicPay": update.basicPay,
          "general.jobDescription.payNotSet": false,
        },
      },
    );
  } catch (err) {
    console.error("Pay change approved, but the saved pay was not updated:", err);
  }
};

// The final approval (rules 14, 17, 18; C1 handover). `result` is approveRequest's.
// 1. Claims the step with the approval's fields, keeping the request open, so the
//    employee's one open request slot stays taken while the history is written.
// 2. Writes the history (the Baseline first, insert only, then the approved pay).
// 3. Closes the request and links its history record; then the saved pay is synced.
// A failed write in 2 puts the request back as it was loaded and throws (the route
// answers 500, nothing approved). Answers the saved request, or null when the request
// changed before the claim (409).
const saveFinalApproval = async (loaded, result, approver, context) => {
  const claimed = await saveFields(loaded, { ...result.fields, open: true });
  if (!claimed) return null;

  let approved;
  try {
    approved = await writeRecords(loaded, result.records, approver, context.now);
  } catch (err) {
    await PayChangeRequest.updateOne(
      { _id: loaded._id, status: REQUEST_STATUS.APPROVED, open: true },
      restoreUpdate(loaded),
    ).catch((restoreError) =>
      console.error("Pay change could not be put back:", restoreError),
    );
    throw err;
  }

  const saved = await PayChangeRequest.findOneAndUpdate(
    { _id: loaded._id, status: REQUEST_STATUS.APPROVED, open: true },
    { $set: { open: false, payChangeId: approved._id } },
    { new: true, runValidators: true },
  ).lean();
  await syncSavedPay(loaded.userId, context.employee.job, context.todayKey);
  return saved ?? claimed;
};

// ---- The locks (rules 21 to 25, 28; C3) ----

// What lockRefusal reads about a person, as things are now: { name, hasOpenRequest,
// waiting }. `name` is "" for no such employee. `waiting` are waitingOn's counts over
// every Pending request.
const loadLockFacts = async (userId) => {
  const [employee, open, pending, shared] = await Promise.all([
    loadEmployee(userId),
    PayChangeRequest.exists({ userId, open: true }),
    PayChangeRequest.find({ status: REQUEST_STATUS.PENDING }).lean(),
    loadShared(),
  ]);
  return {
    name: employee?.name ?? "",
    hasOpenRequest: Boolean(open),
    waiting: waitingOn(pending, userId, shared),
  };
};

// Rule 28: cancels the open request (Pending or Returned) of an employee who is being
// deleted, in `caller`'s name. Answers the cancelled request, or null when there was
// none to cancel.
const cancelOpenRequest = async (userId, caller) => {
  const open = await PayChangeRequest.findOne({ userId, open: true }).lean();
  if (!open) return null;
  const result = cancelRequest(
    open,
    caller,
    { reason: DELETED_REASON },
    { now: new Date() },
  );
  return result.error ? null : saveFields(open, result.fields);
};

// C1 handover: who holds a step is worked out each time, so the HR head step of a
// request whose employee has become the HR head is passed over ("own pay", PC4) only
// while they stay the head. Saving the skip when the head is picked keeps it: a later HR
// head doesn't get the step back. Answers how many requests were saved.
const saveOwnPaySkips = async () => {
  const pending = await PayChangeRequest.find({
    status: REQUEST_STATUS.PENDING,
  }).lean();
  if (pending.length === 0) return 0;
  const shared = await loadShared();
  let saved = 0;
  for (const request of pending) {
    const fields = waitingStep(request, shared)?.fields;
    if (fields && (await saveFields(request, fields))) saved += 1;
  }
  return saved;
};

// ---- Add Employee's first pay (C7b) ----

// The reason saved on the first-pay request Add Employee sends (planner j)
const FIRST_PAY_REASON = "New employee: starting basic pay";
// The "not sent" reason when the request could not be written (a database fault)
const FIRST_PAY_NOT_SAVED = "The request could not be saved.";

// Sends the first basic pay of a person Add Employee has just created (AE3, AE6): a
// first-pay request of `amount`, from the start date (FP-A, planner k), with the fixed
// reason, sent by `sender` (req.currentUser), through the same rules as a pay change
// sent by hand (sendRequest): the start date, the 6 months, the chain as it is for that
// person (PC1: a new Vice President's goes to the President, a new President's to the
// main account) and N4. It needs no Pay Changes tick (decided c). Answers
// { sent: true, request } or { sent: false, reason }, `reason` the rule's own sentence,
// or FIRST_PAY_NOT_SAVED when a read or the save fails. Never throws: the account
// already exists either way (decision 1(a)).
const sendFirstPay = async (sender, userId, amount) => {
  try {
    const shared = await loadShared();
    const [context, hasOpenRequest] = await Promise.all([
      loadContext(userId, shared),
      PayChangeRequest.exists({ userId, open: true }),
    ]);
    const result = sendRequest(
      sender,
      { amount, reason: FIRST_PAY_REASON },
      { ...context, hasOpenRequest: Boolean(hasOpenRequest) },
    );
    if (result.error) return { sent: false, reason: result.error };
    const created = await PayChangeRequest.create(result.fields);
    return { sent: true, request: created.toObject() };
  } catch (err) {
    console.error("Employee added, but the first pay was not sent:", err);
    return { sent: false, reason: FIRST_PAY_NOT_SAVED };
  }
};

// ---- Badges (sign-in and /me) ----

// The steps whose holders decide pay (PC1)
const DECIDER_STAGES = [STAGES.HR_HEAD, STAGES.VICE_PRESIDENT, STAGES.PRESIDENT];

// Whether the person holds a pay step today (C4 decision 1(b), choice q): stepHolders
// names them as the HR head, the Vice President or the President. A department head or
// approver holds none (PC2), and a reliever never takes one (RA6).
const holdsPayStep = (userId, shared) =>
  DECIDER_STAGES.some((stage) =>
    stepHolders(stage, shared).some(
      (holder) => String(holder.userId) === String(userId),
    ),
  );

// { pendingPayApprovals, returnedPayChanges, decidesPay }:
// - pendingPayApprovals: the Pending requests the caller may decide now (an approver's
//   steps; the main account's step on the President's change)
// - returnedPayChanges: the requests returned with changes the caller may answer (the
//   main account: all; an Admin with the "pay-changes" tick: its pay list)
// - decidesPay (C4): true while the caller holds a pay step today (holdsPayStep), with or
//   without a Pending request; the Approvals page shows its Pay changes tab for it.
//   Always false for an Admin and for the main account (it decides on C6's "To approve"
//   tab). Worked out at each call, never stored: whoever stops being a holder gets false
//   at the next sign-in or /me.
// An Admin approves nothing; an Employee answers nothing.
const loadPayBadges = async (user) => {
  const badges = {
    pendingPayApprovals: 0,
    returnedPayChanges: 0,
    decidesPay: false,
  };
  if (!user) return badges;

  if (isAdminRole(user.role)) {
    const scope = payScope(user);
    if (isSuperAdmin(user.role) || canUseAdminPage(user, PAY_CHANGES_KEY)) {
      badges.returnedPayChanges = await PayChangeRequest.countDocuments({
        status: REQUEST_STATUS.RETURNED,
        ...(scope.all ? {} : { userId: { $in: [...scope.ids] } }),
      });
    }
    if (!isSuperAdmin(user.role)) return badges;
  }

  const pending = await PayChangeRequest.find({
    status: REQUEST_STATUS.PENDING,
    userId: { $ne: user._id },
  }).lean();
  // The main account needs the people only to count its steps
  if (isSuperAdmin(user.role) && pending.length === 0) return badges;
  const shared = await loadShared();
  if (!isSuperAdmin(user.role)) badges.decidesPay = holdsPayStep(user._id, shared);
  if (pending.length === 0) return badges;
  const senders = await User.find({
    _id: { $in: [...new Set(pending.flatMap(senderIds))] },
  })
    .select("role linkedEmployeeId")
    .lean();
  const caller = { _id: user._id, role: user.role };
  badges.pendingPayApprovals = pending.filter((request) => {
    const context = {
      ...shared,
      senders: senders.filter((one) =>
        senderIds(request).includes(String(one._id)),
      ),
    };
    const waiting = waitingStep(request, context);
    if (!waiting) return false;
    if (isSuperAdmin(user.role) && waiting.stage !== STAGES.SUPER_ADMIN) {
      return false;
    }
    return actRefusal(request, caller, context) === null;
  }).length;
  return badges;
};

module.exports = {
  PAY_CHANGES_KEY,
  FIRST_PAY_REASON,
  FIRST_PAY_NOT_SAVED,
  loadEmployee,
  loadHistory,
  loadShared,
  loadContext,
  findRequest,
  loadNames,
  saveFields,
  saveFinalApproval,
  loadLockFacts,
  cancelOpenRequest,
  saveOwnPaySkips,
  sendFirstPay,
  loadPayBadges,
};
