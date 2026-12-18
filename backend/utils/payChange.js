// Pay change requests: a new basic pay counts only once its chain has approved it, from
// its effectivity date. Pure functions, no database: the caller loads the records, and
// saves the `fields` it gets back. The records live in models/payChangeRequest.js, the
// approved pay in models/basicPayChange.js.
// - The chain is built at the start of each round (buildChain): the HR head, then the
//   Vice President, then the President, for everyone but those two. Who holds a step is
//   worked out each time (stepHolders, from utils/approvers.js), never stored, so a new
//   HR head takes over the requests waiting on the old one. No reliever takes a step.
// - A first pay always counts from the employee's start date (FP-A). The start date may
//   still be corrected in Edit Employee while the request is open: the pay follows it.
// - Nobody decides their own pay. The sender doesn't approve either, not even through the
//   employee an Admin is linked to. The one exception, marked on the request, is the main
//   account on the President's change.
// - Two people holding one title is refused; neither is ever picked.
// - A pay of 0, or one finer than a centavo, is refused, never rounded.
// - The routes (routes/payChanges.js, C2) also use the checks at the end: the round and
//   step a decision was made on (seenRefusal), who sees a request (reachedCaller, N6),
//   and how a reply shows a request (requestView, with the 13th month effect).
// - The locks (C3, lockRefusal): what can't happen to a person while a pay change is open
//   for them, or while pay changes wait on their step. Edit Employee can't empty a pay on
//   record either (FP1, removesPayOnRecord).
// - The switch-over (C7a, editPayRefusal): Edit Employee takes no basic pay at all. One
//   that differs from the saved pay is refused; the same amount is ignored.
//
// Every rule answers { error, status } when it refuses (status is the reply's). `request`
// is a lean record. Days are "YYYY-MM-DD" keys in Manila, saved as that day at 00:00 UTC.
// `caller` and `sender` are req.currentUser. `context` holds what the rules read, loaded
// fresh for each action:
// - employee: whose pay it is, { userId, name, role, status, job } (the account's role
//   and status, and the job description from Settings)
// - history: the employee's whole pay history (models/basicPayChange.js)
// - dropdown: the Dropdown document; people: activeEmployees() (utils/departmentHeads.js)
// - senders: the accounts of senderIds(request), as { _id, role, linkedEmployeeId }
// - todayKey: manilaToday(); now: a Date
// - hasOpenRequest: for sendRequest only
const {
  PRESIDENT,
  VICE_PRESIDENT,
  ONE_OF_EACH,
  MAX_FUTURE_MONTHS,
  MAX_REASON,
  LARGE_CHANGE_PERCENT,
  KINDS,
  STAGES,
  STAGE_LABELS,
  REQUEST_STATUS,
  STEP_STATUS,
  SKIP_REASONS,
  RESPONSES,
  PAY_SOURCES,
} = require("../config/approvals");
const { isSuperAdmin } = require("../config/roles");
const {
  sortHistory,
  payInForce,
  baselineToRecord,
} = require("./basicPayHistory");
const { stageHolders } = require("./approvers");
const { holdersOf } = require("./departmentHeads");
const { toDateKey } = require("./leaveCredits");
const { isOwnLinkedEmployee } = require("./linkedEmployee");
const { thirteenthMonth } = require("./thirteenthMonth");

// A step as it reads inside a sentence: "the HR head", "the Vice President", "the main
// account"
const LOWER_CASE_STAGES = [STAGES.APPROVER, STAGES.HEAD, STAGES.SUPER_ADMIN];
const stageInSentence = (stage) => {
  const label = STAGE_LABELS[stage];
  return LOWER_CASE_STAGES.includes(stage) ? label.toLowerCase() : label;
};

const MESSAGES = {
  employeeNotFound: "Employee not found.",
  notPayable: "Only an active or resigned employee's pay can be changed.",
  noStartDate: "Set the employee's start date first.",
  noLastDay: "This resigned employee has no last working day.",
  kindChanged:
    "The employee's pay was set or cleared after this was sent. Cancel it and send a new one.",
  firstHasHistory: (name) =>
    `${name} has no basic pay but has earlier pay records, so a first pay can't be used.`,

  amount: "Enter a basic pay of more than ₱0, with no more than 2 decimals.",
  date: "Enter the effectivity date as a valid date.",
  firstDate: (day) => `A first pay takes effect on the start date (${day}).`,
  beforeStart: (day) =>
    `The effectivity date can't be before the start date (${day}).`,
  afterLastDay: (day) =>
    `The effectivity date can't be after the last working day (${day}).`,
  tooFar: (day) =>
    `The effectivity date can't be more than ${MAX_FUTURE_MONTHS} months from today (${day}).`,
  nothingChanges: "This is already the basic pay in force on that date.",
  reason: `Enter the reason for the change, up to ${MAX_REASON} characters.`,
  rejectReason: `Enter the reason for rejecting, up to ${MAX_REASON} characters.`,
  returnNote: `Enter a note explaining the change, up to ${MAX_REASON} characters.`,
  longNote: `The note can be up to ${MAX_REASON} characters.`,
  returnNothing:
    "Change the amount or the effectivity date, or approve it as sent.",

  largeChange: `The change is more than ${LARGE_CHANGE_PERCENT}%.`,
  earlierYear: (year) => `The effectivity date is in an earlier year (${year}).`,

  alreadyOpen: (name) =>
    `A pay change for ${name} is already open. Cancel it first.`,
  nobody: (title) =>
    `No one can approve this change: there is no ${title}.`,
  noHrHead: "No one can approve this change: the HR department has no head.",
  tooMany: (title, names) =>
    `This change can't go through approval: more than one person is the ${title} (${names}). Correct their positions first.`,
  senderApproves:
    "Your linked employee approves this change. Another Admin or the main account must send it.",

  ownPay: "You can't approve a change to your own basic pay.",
  waitingFor: (stage) =>
    `This pay change is waiting for the ${stageInSentence(stage)}.`,
  approverSent: "You can't decide a pay change sent from your Admin account.",
  alreadyClosed: (status) =>
    `This pay change was already ${status.toLowerCase()}.`,
  stepDecided: "This step was already decided.",
  notReturned: "This request is not waiting for your answer.",
  cantApprove: (error) => `This change can't be approved: ${error}`,

  // The routes (C2)
  requestNotFound: "Pay change request not found.",
  noView: "Reload the page and try again.",
  staleView:
    "This pay change has changed since you opened it. Reload it and try again.",

  // The locks (rules 21 to 25) and FP1 (C3)
  departmentLocked: (name) =>
    `${name}'s department can't change while a pay change is open. Wait for it to be decided, or cancel it.`,
  positionLocked: (name) =>
    `${name}'s position can't change while a pay change is open. Wait for it to be decided, or cancel it.`,
  headLeaving: (name, department, count) =>
    `${name} can't leave the ${department} department while ${payChangesWait(count)} for their approval. ${mustBeDecided(count)}, cancelled, or a new head picked first.`,
  headRemoved: (name, department, count) =>
    `${name} can't be removed as head of the ${department} department while ${payChangesWait(count)} for their approval. ${mustBeDecided(count)}, cancelled, or a new head picked first.`,
  titleLocked: (name, title, count) =>
    `${name} can't stop being ${title} while ${payChangesWait(count)} for their approval.`,
  payOnRecord:
    "A basic pay on record can't be removed. Send a pay change instead.",

  // The switch-over (C7a): Edit Employee takes no basic pay (SW1)
  editChangesPay:
    "Basic pay can't be changed here. Use Change basic pay, which sends the change for approval.",
  editSetsPay:
    "Basic pay can't be set here. Use Set basic pay, which sends it for approval.",
};

// "1 pay change waits", "3 pay changes wait"
const payChangesWait = (count) =>
  count === 1 ? "1 pay change waits" : `${count} pay changes wait`;
const mustBeDecided = (count) =>
  count === 1 ? "It must be decided" : "They must be decided";

// Saved as the cancel reason when returned changes are declined
const DECLINED_REASON = "Declined the returned changes";
// Saved as the cancel reason of the open request of an employee who is deleted (rule 28)
const DELETED_REASON = "The employee was deleted";

const refuse = (status, error) => ({ status, error });

const sameId = (a, b) => a != null && b != null && String(a) === String(b);

// ---- Amounts, days and texts ----

const toCentavos = (amount) => Math.round(amount * 100);

// A pay that can be requested: a number above 0, exact to the centavo. Compared after a
// round trip through whole centavos, because 1.15 * 100 is not 115 in floating point.
const isPayAmount = (value) =>
  typeof value === "number" &&
  value > 0 &&
  Number.isSafeInteger(toCentavos(value)) &&
  toCentavos(value) / 100 === value;

// An amount as sent: a number, or the digits typed in a box (spaces around them
// allowed); NaN for anything else. Add Employee reads its basic pay with this too
// (utils/jobDetails.js), so an amount that passes there passes here.
const readAmount = (value) => {
  if (typeof value === "number") return value;
  return typeof value === "string" && /^\d+(\.\d{1,2})?$/.test(value.trim())
    ? Number(value.trim())
    : NaN;
};

// Missing, null, "" and spaces (or tabs) only: nothing entered. Also the blank check of
// a basic pay sent to Add Employee or Edit Employee (utils/jobDetails.js).
const isBlank = (value) =>
  value === undefined ||
  value === null ||
  (typeof value === "string" && value.trim() === "");

// A real calendar day: "2026-02-30" would roll over to March 2
const isDayKey = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  toDateKey(`${value}T00:00:00Z`) === value;

const toDay = (dayKey) => new Date(`${dayKey}T00:00:00Z`);

// "2027-05-05" as "May 5, 2027"
const longDate = (dayKey) =>
  toDay(dayKey).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });

// The same day `months` later; a missing day becomes the month's last day
const addMonthsKey = (dayKey, months) => {
  const [year, month, day] = dayKey.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return toDateKey(
    new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay))),
  );
};

// A reason or note as sent: trimmed text ("" when blank), or null when it isn't text or
// is too long
const readText = (value) => {
  if (isBlank(value)) return "";
  if (typeof value !== "string") return null;
  const typed = value.trim();
  return typed.length <= MAX_REASON ? typed : null;
};

// ---- Checking a pay and its date ----

// "First" for someone with no basic pay, or still marked "Pay needs an update"; anyone
// with a real pay (0 included) gets a "Change", even with no history
const payKind = (job) =>
  job?.payNotSet === true || job?.basicPay == null ? KINDS.FIRST : KINDS.CHANGE;

// How much the pay changes, in percent to 2 decimals; null when the old pay is 0 or none
const percentChange = (previousAmount, amount) =>
  previousAmount
    ? Math.round(((amount - previousAmount) / previousAmount) * 10000) / 100
    : null;

// What the requester is warned about; a warning never refuses
const warningsFor = ({ amount, previousAmount, effectiveFrom }, todayKey) => {
  const warnings = [];
  const previous = toCentavos(previousAmount || 0);
  const difference = Math.abs(toCentavos(amount) - previous);
  if (previous > 0 && difference * 100 > previous * LARGE_CHANGE_PERCENT) {
    warnings.push(MESSAGES.largeChange);
  }
  const year = effectiveFrom.slice(0, 4);
  if (year < todayKey.slice(0, 4)) warnings.push(MESSAGES.earlierYear(year));
  return warnings;
};

// Rules 6 to 8, 11 and 12 on a pay and its date, for every send, return and new round,
// and again at the final approval. `kind` is the request's: a pay set or cleared some
// other way since then is refused. FP-A: a first pay's date is the start date as it is
// now, and may be left out. Returns a refusal or { kind, amount, effectiveFrom,
// previousAmount }, with the day as a key and the pay in force that day before the
// change (null for a first pay).
const checkFigures = (input, kind, { employee, history, todayKey }) => {
  if (employee?.role !== "Employee") {
    return refuse(404, MESSAGES.employeeNotFound);
  }
  if (!["Active", "Resigned"].includes(employee.status)) {
    return refuse(400, MESSAGES.notPayable);
  }
  const job = employee.job || {};
  const startKey = toDateKey(job.startDate);
  if (!startKey) return refuse(400, MESSAGES.noStartDate);
  // The last working day only counts for a Resigned account
  const resigned = employee.status === "Resigned";
  const lastKey = resigned ? toDateKey(job.resignationDate) : "";
  if (resigned && !lastKey) return refuse(400, MESSAGES.noLastDay);

  if (payKind(job) !== kind) return refuse(409, MESSAGES.kindChanged);
  const isFirst = kind === KINDS.FIRST;
  // Dated from the start date, a first pay would change days already on record, and a
  // later record would still win over it
  if (isFirst && sortHistory(history).length > 0) {
    return refuse(409, MESSAGES.firstHasHistory(employee.name));
  }

  const amount = readAmount(input.amount);
  if (!isPayAmount(amount)) return refuse(400, MESSAGES.amount);

  const effectiveFrom =
    isFirst && isBlank(input.effectiveFrom) ? startKey : input.effectiveFrom;
  if (!isDayKey(effectiveFrom)) return refuse(400, MESSAGES.date);
  if (isFirst && effectiveFrom !== startKey) {
    return refuse(400, MESSAGES.firstDate(longDate(startKey)));
  }
  if (effectiveFrom < startKey) {
    return refuse(400, MESSAGES.beforeStart(longDate(startKey)));
  }
  if (lastKey && effectiveFrom > lastKey) {
    return refuse(400, MESSAGES.afterLastDay(longDate(lastKey)));
  }
  const latest = addMonthsKey(todayKey, MAX_FUTURE_MONTHS);
  if (effectiveFrom > latest) {
    return refuse(400, MESSAGES.tooFar(longDate(latest)));
  }

  const previousAmount = isFirst
    ? null
    : payInForce(history, job.basicPay)(effectiveFrom);
  if (previousAmount === amount) return refuse(400, MESSAGES.nothingChanges);

  return { kind, amount, effectiveFrom, previousAmount };
};

// The checks on what the requester sends, { amount, effectiveFrom, reason } (a first pay
// may leave the date out). Returns a refusal or checkFigures' answer with `reason` and
// `warnings`. `kind` is the request's when it is sent again.
const checkPayChangeRequest = (
  body,
  context,
  kind = payKind(context.employee?.job),
) => {
  const checked = checkFigures(body || {}, kind, context);
  if (checked.error) return checked;
  const reason = readText(body.reason);
  if (!reason) return refuse(400, MESSAGES.reason);
  return { ...checked, reason, warnings: warningsFor(checked, context.todayKey) };
};

// ---- The chain ----

// The steps a pay change can have, besides the main account's
const PAY_STAGES = [STAGES.HR_HEAD, STAGES.VICE_PRESIDENT, STAGES.PRESIDENT];

// Everyone who holds a step now: one person when all is well, none, or more than one (a
// title two people hold). The main account's step is held by its role, so it lists
// nobody here. The employee's approver and department head hold no pay step (PC2).
const stepHolders = (stage, context) =>
  PAY_STAGES.includes(stage) ? stageHolders(stage, null, context) : [];

const tooMany = (title, holders) =>
  refuse(
    409,
    MESSAGES.tooMany(title, holders.map(({ name }) => name).join(", ")),
  );

// The chain of a new round, from who the employee is now: a refusal, or { chain, step }.
// `step` is the place of the waiting step, counted from 1. PC1: the President's change
// goes to the main account and the Vice President's to the President (decision 14 is
// open); everyone else's, the Board's and a blank department's included, to the HR head,
// the Vice President and the President. The HR head's own skips that step ("own pay").
// PC3: refused while HR has no head, or a step has nobody or two people.
const buildChain = (context) => {
  const { employee, people } = context;
  const isEmployee = (person) => sameId(person.userId, employee.userId);

  const title = ONE_OF_EACH.find((one) =>
    holdersOf(one, people).some(isEmployee),
  );
  // Whether the employee really is the Vice President or the President is unclear
  const sameTitle = title ? holdersOf(title, people) : [];
  if (sameTitle.length > 1) return tooMany(title, sameTitle);

  let stages;
  let step = 1;
  if (title === PRESIDENT) {
    stages = [STAGES.SUPER_ADMIN];
  } else if (title === VICE_PRESIDENT) {
    stages = [STAGES.PRESIDENT];
  } else {
    stages = PAY_STAGES;
    const hrHeads = stepHolders(STAGES.HR_HEAD, context);
    if (hrHeads.length === 0) return refuse(409, MESSAGES.noHrHead);
    if (hrHeads.some(isEmployee)) step = 2;
  }

  for (const stage of stages.slice(step - 1)) {
    if (stage === STAGES.SUPER_ADMIN) continue;
    const holders = stepHolders(stage, context);
    if (holders.length === 0) {
      return refuse(409, MESSAGES.nobody(STAGE_LABELS[stage]));
    }
    if (holders.length > 1) return tooMany(STAGE_LABELS[stage], holders);
  }

  const chain = stages.map((stage, index) => {
    if (index + 1 < step) {
      return {
        stage,
        status: STEP_STATUS.SKIPPED,
        skipReason: SKIP_REASONS.OWN_PAY,
      };
    }
    const isNow = index + 1 === step;
    return { stage, status: isNow ? STEP_STATUS.PENDING : STEP_STATUS.WAITING };
  });
  return { chain, step };
};

// N4: an Admin can't start a round when its linked employee holds a step of the chain
const senderRefusal = (chain, sender, context) => {
  const approves = chain
    .filter(({ status }) => status !== STEP_STATUS.SKIPPED)
    .flatMap(({ stage }) => stepHolders(stage, context))
    .some((holder) => isOwnLinkedEmployee(sender, holder.userId));
  return approves ? refuse(403, MESSAGES.senderApproves) : null;
};

// ---- Rounds ----

const currentRound = (request) => request.rounds[request.rounds.length - 1];

// The rounds with `changes` made to the current one
const changeRound = (request, changes) => [
  ...request.rounds.slice(0, -1),
  { ...currentRound(request), ...changes },
];

// Everyone who sent the request, or accepted or resent it later: `senders` in the context
const senderIds = (request) => [
  ...new Set(
    [request.requestedBy, ...request.rounds.map(({ startedBy }) => startedBy)]
      .filter((id) => id != null)
      .map(String),
  ),
];

// Part of the update's filter (rule 17): the request must still be as it was when it was
// loaded, so of two clicks at once the second changes nothing (409). Always from the
// loaded record, never from the new fields.
const stateFilter = (request) => ({
  _id: request._id,
  status: request.status,
  step: request.step,
  rounds: { $size: request.rounds.length },
});

// Starts round `number` after checking its chain and its sender: a refusal, or
// { round, fields }, where `fields` are the request's current figures and state
const startRound = (number, checked, sender, context) => {
  const built = buildChain(context);
  if (built.error) return built;
  const refusal = senderRefusal(built.chain, sender, context);
  if (refusal) return refusal;

  const { amount, previousAmount, reason } = checked;
  const effectiveFrom = toDay(checked.effectiveFrom);
  return {
    round: {
      number,
      amount,
      effectiveFrom,
      reason,
      startedBy: sender._id,
      startedAt: context.now,
      chain: built.chain,
      outcome: null,
    },
    fields: {
      amount,
      effectiveFrom,
      previousAmount,
      reason,
      status: REQUEST_STATUS.PENDING,
      open: true,
      step: built.step,
    },
  };
};

// Sends a new request, { amount, effectiveFrom, reason }: { fields, warnings }, with
// `fields` the whole record to create. The unique index on open requests still has to
// catch two sent at once.
const sendRequest = (sender, body, context) => {
  const { employee, hasOpenRequest, now } = context;
  if (hasOpenRequest) return refuse(409, MESSAGES.alreadyOpen(employee.name));
  const checked = checkPayChangeRequest(body, context);
  if (checked.error) return checked;
  const started = startRound(1, checked, sender, context);
  if (started.error) return started;

  return {
    fields: {
      userId: employee.userId,
      kind: checked.kind,
      ...started.fields,
      rounds: [started.round],
      requestedBy: sender._id,
      requestedAt: now,
    },
    warnings: checked.warnings,
  };
};

// ---- Deciding ----

// The step a Pending request waits on as things are now (null for any other status):
// { step, stage, holders, fields }. PC4: an HR head step with no HR head (removed,
// resigned) waits, with no holders; it is passed over only when the employee has become
// the HR head ("own pay"). `fields` is then what to save for that, else null.
const waitingStep = (request, context) => {
  if (request.status !== REQUEST_STATUS.PENDING) return null;
  const { chain } = currentRound(request);
  const { step } = request;
  const { stage } = chain[step - 1];
  const holders = stepHolders(stage, context);
  const isOwnPay =
    stage === STAGES.HR_HEAD &&
    holders.length === 1 &&
    sameId(holders[0].userId, request.userId);
  if (!isOwnPay) return { step, stage, holders, fields: null };
  const skipReason = SKIP_REASONS.OWN_PAY;

  const next = chain[step];
  const skipped = chain.map((entry, index) => {
    if (index === step - 1) {
      return { ...entry, status: STEP_STATUS.SKIPPED, skipReason };
    }
    return index === step ? { ...entry, status: STEP_STATUS.PENDING } : entry;
  });
  return {
    step: step + 1,
    stage: next.stage,
    holders: stepHolders(next.stage, context),
    fields: {
      step: step + 1,
      rounds: changeRound(request, { chain: skipped }),
    },
  };
};

// Why the caller can't approve, reject or return the request now, or null when they can
const actRefusal = (request, caller, context) => {
  const waiting = waitingStep(request, context);
  if (!waiting) {
    return refuse(
      409,
      request.status === REQUEST_STATUS.RETURNED
        ? MESSAGES.stepDecided
        : MESSAGES.alreadyClosed(request.status),
    );
  }
  if (sameId(caller._id, request.userId)) return refuse(403, MESSAGES.ownPay);

  const { stage, holders } = waiting;
  if (stage === STAGES.SUPER_ADMIN) {
    return isSuperAdmin(caller.role)
      ? null
      : refuse(403, MESSAGES.waitingFor(stage));
  }
  if (!holders.some(({ userId }) => sameId(userId, caller._id))) {
    return refuse(403, MESSAGES.waitingFor(stage));
  }
  if (holders.length > 1) return tooMany(STAGE_LABELS[stage], holders);
  // The links may have changed since the send, so they are checked here too
  return context.senders.some((sender) =>
    isOwnLinkedEmployee(sender, caller._id),
  )
    ? refuse(403, MESSAGES.approverSent)
    : null;
};

// The waiting step with the caller's decision, as { step, chain }. Only after actRefusal.
const decideStep = (request, caller, status, note, context) => {
  const { step, fields } = waitingStep(request, context);
  const { chain } = fields ? currentRound(fields) : currentRound(request);
  const decision = {
    status,
    decidedBy: caller._id,
    decidedAt: context.now,
    ...(note ? { note } : {}),
  };
  return {
    step,
    chain: chain.map((entry, index) =>
      index === step - 1 ? { ...entry, ...decision } : entry,
    ),
  };
};

// What the final approval writes to the pay history (N9, rule 18): { records,
// replacedAmount }. `records` are { amount, effectiveFrom, source } with the day as a
// key, to save in this order: the Baseline when one is needed, only ever as a new record,
// then the approved pay, which replaces a record on its own day and no other.
// `replacedAmount` is the amount that record had, or null. A change dated on the start
// date needs no Baseline: the two would share the day, and no day comes before it.
const applyApproval = ({ kind, amount, effectiveFrom, job, history }) => {
  const baseline =
    kind === KINDS.FIRST
      ? null
      : baselineToRecord({
          history,
          savedPay: job.basicPay,
          startDate: job.startDate,
        });
  const replaced = sortHistory(history).find(
    (entry) => entry.effectiveFrom === effectiveFrom,
  );
  const records = [{ amount, effectiveFrom, source: PAY_SOURCES.APPROVED }];
  if (baseline && baseline.effectiveFrom !== effectiveFrom) {
    records.unshift({ ...baseline, source: PAY_SOURCES.BASELINE });
  }
  return { records, replacedAmount: replaced ? replaced.amount : null };
};

// Approves the waiting step ({ note? }): { fields, nextStage, records }. More steps to
// go: `nextStage` is the next one and `records` is null. The last one: `nextStage` is
// null, the request is Approved, and `records` are applyApproval's, to save as well.
const approveRequest = (request, caller, body, context) => {
  const refusal = actRefusal(request, caller, context);
  if (refusal) return refusal;
  const note = readText(body?.note);
  if (note === null) return refuse(400, MESSAGES.longNote);

  const { step, chain } = decideStep(
    request,
    caller,
    STEP_STATUS.APPROVED,
    note,
    context,
  );
  if (step < chain.length) {
    chain[step] = { ...chain[step], status: STEP_STATUS.PENDING };
    return {
      fields: { step: step + 1, rounds: changeRound(request, { chain }) },
      nextStage: chain[step].stage,
      records: null,
    };
  }

  // Rule 17: things may have changed since it was sent. FP-A: a first pay counts from
  // the start date as it is now, which may have been corrected since; the request and
  // its round are then saved with that day.
  const isFirst = request.kind === KINDS.FIRST;
  const checked = checkFigures(
    {
      amount: request.amount,
      effectiveFrom: isFirst ? null : toDateKey(request.effectiveFrom),
    },
    request.kind,
    context,
  );
  if (checked.error) return refuse(400, MESSAGES.cantApprove(checked.error));
  const approvedFrom = isFirst
    ? { effectiveFrom: toDay(checked.effectiveFrom) }
    : {};

  const { employee, history } = context;
  const { records, replacedAmount } = applyApproval({
    ...checked,
    job: employee.job,
    history,
  });
  // Only the main account can be both (actRefusal)
  const sameAccount = senderIds(request).includes(String(caller._id));
  return {
    fields: {
      status: REQUEST_STATUS.APPROVED,
      open: false,
      step,
      ...approvedFrom,
      rounds: changeRound(request, {
        chain,
        outcome: REQUEST_STATUS.APPROVED,
        ...approvedFrom,
      }),
      replacedAmount,
      ...(sameAccount ? { sentAndApprovedBySameAccount: true } : {}),
    },
    nextStage: null,
    records,
  };
};

// Rejects the request at the waiting step ({ reason }), which ends it: { fields }
const rejectRequest = (request, caller, body, context) => {
  const refusal = actRefusal(request, caller, context);
  if (refusal) return refusal;
  const reason = readText(body?.reason);
  if (!reason) return refuse(400, MESSAGES.rejectReason);

  const { step, chain } = decideStep(
    request,
    caller,
    STEP_STATUS.REJECTED,
    reason,
    context,
  );
  return {
    fields: {
      status: REQUEST_STATUS.REJECTED,
      open: false,
      step,
      rounds: changeRound(request, {
        chain,
        outcome: REQUEST_STATUS.REJECTED,
      }),
    },
  };
};

// Sends the request back to the requester with other figures ({ amount?, effectiveFrom?,
// note }; one left out stays the same): { fields }. The request stays open, and its own
// figures stay as sent until the requester answers.
const returnRequest = (request, caller, body, context) => {
  const refusal = actRefusal(request, caller, context);
  if (refusal) return refusal;
  const note = readText(body?.note);
  if (!note) return refuse(400, MESSAGES.returnNote);

  const isFirst = request.kind === KINDS.FIRST;
  const sentDay = toDateKey(request.effectiveFrom);
  const checked = checkFigures(
    {
      amount: isBlank(body.amount) ? request.amount : body.amount,
      // A first pay always takes the start date
      effectiveFrom:
        isBlank(body.effectiveFrom) && !isFirst ? sentDay : body.effectiveFrom,
    },
    request.kind,
    context,
  );
  if (checked.error) return checked;
  const { amount, effectiveFrom } = checked;
  if (amount === request.amount && (isFirst || effectiveFrom === sentDay)) {
    return refuse(400, MESSAGES.returnNothing);
  }

  const { stage } = waitingStep(request, context);
  const { step, chain } = decideStep(
    request,
    caller,
    STEP_STATUS.RETURNED,
    note,
    context,
  );
  return {
    fields: {
      status: REQUEST_STATUS.RETURNED,
      step,
      rounds: changeRound(request, {
        chain,
        outcome: REQUEST_STATUS.RETURNED,
        returned: {
          by: caller._id,
          stage,
          at: context.now,
          amount,
          effectiveFrom: toDay(effectiveFrom),
          note,
        },
      }),
    },
  };
};

// ---- The requester's side ----

const notReturned = (request) =>
  request.status === REQUEST_STATUS.RETURNED
    ? null
    : refuse(409, MESSAGES.notReturned);

// Answers a returned request with a new round: step 1 of a chain built again
const answerWithRound = (request, checked, action, sender, context) => {
  if (checked.error) return checked;
  const started = startRound(
    request.rounds.length + 1,
    checked,
    sender,
    context,
  );
  if (started.error) return started;

  const response = { action, by: sender._id, at: context.now };
  return {
    fields: {
      ...started.fields,
      rounds: [...changeRound(request, { response }), started.round],
    },
    warnings: checked.warnings,
  };
};

// Accepts the returned figures; the reason stays the same: { fields, warnings }. FP-A: a
// first pay takes the start date as it is now, not the day it was returned with.
const acceptChanges = (request, sender, context) => {
  const refusal = notReturned(request);
  if (refusal) return refusal;
  const { returned, reason } = currentRound(request);
  const checked = checkPayChangeRequest(
    {
      amount: returned.amount,
      effectiveFrom:
        request.kind === KINDS.FIRST ? null : toDateKey(returned.effectiveFrom),
      reason,
    },
    context,
    request.kind,
  );
  return answerWithRound(request, checked, RESPONSES.ACCEPTED, sender, context);
};

// Sends a returned request again with the requester's own figures ({ amount,
// effectiveFrom, reason? }): { fields, warnings }. The amount and the date must be sent
// (a first pay needs no date): one left out could mean the figure first sent or the one
// returned. A reason left out stays the same.
const resendRequest = (request, sender, body, context) => {
  const refusal = notReturned(request);
  if (refusal) return refusal;
  const reason =
    body?.reason === undefined ? currentRound(request).reason : body.reason;
  const checked = checkPayChangeRequest(
    { ...body, reason },
    context,
    request.kind,
  );
  return answerWithRound(request, checked, RESPONSES.EDITED, sender, context);
};

// What closes a request without a decision
const cancelled = (caller, cancelReason, now) => ({
  status: REQUEST_STATUS.CANCELLED,
  open: false,
  cancelledBy: caller._id,
  cancelledAt: now,
  cancelReason,
});

// Declines the returned figures ({ note? }), which cancels the request: { fields }
const declineChanges = (request, caller, body, { now }) => {
  const refusal = notReturned(request);
  if (refusal) return refusal;
  const note = readText(body?.note);
  if (note === null) return refuse(400, MESSAGES.longNote);

  const response = {
    action: RESPONSES.DECLINED,
    by: caller._id,
    at: now,
    ...(note ? { note } : {}),
  };
  return {
    fields: {
      ...cancelled(caller, DECLINED_REASON, now),
      rounds: changeRound(request, { response }),
    },
  };
};

// Cancels an open request, Pending or Returned ({ reason? }): { fields }. A round that
// was already returned keeps that outcome.
const cancelRequest = (request, caller, body, { now }) => {
  const isPending = request.status === REQUEST_STATUS.PENDING;
  if (!isPending && request.status !== REQUEST_STATUS.RETURNED) {
    return refuse(409, MESSAGES.alreadyClosed(request.status));
  }
  const reason = readText(body?.reason);
  if (reason === null) return refuse(400, MESSAGES.longNote);

  return {
    fields: {
      ...cancelled(caller, reason, now),
      rounds: isPending
        ? changeRound(request, { outcome: REQUEST_STATUS.CANCELLED })
        : request.rounds,
    },
  };
};

// ---- The pay in force ----

// The pay in force today; with no history, the saved pay
const currentPay = (history, savedPay, todayKey) =>
  payInForce(history, savedPay)(todayKey);

// The last day a pay effective on `dayKey` is in force: the day before the next record,
// or null when there is no later record
const payUntil = (history, dayKey) => {
  const next = sortHistory(history).find(
    (entry) => entry.effectiveFrom > dayKey,
  );
  if (!next) return null;
  const day = toDay(next.effectiveFrom);
  day.setUTCDate(day.getUTCDate() - 1);
  return toDateKey(day);
};

// The saved pays (a copy of the pay in force today, rule 27) that need a save, as
// { userId, basicPay, payNotSet: false }. `rows` are { userId, job, history }. Someone
// with no pay, or marked "Pay needs an update", gets one only from an approved change:
// older records alone never bring back a pay that was cleared.
const currentPayUpdates = (rows, todayKey) =>
  rows.flatMap(({ userId, job, history }) => {
    const isFirst = payKind(job) === KINDS.FIRST;
    const isApproved = (history || []).some(
      ({ source }) => source === PAY_SOURCES.APPROVED,
    );
    if (isFirst && !isApproved) return [];

    const basicPay = currentPay(history, job.basicPay, todayKey);
    if (!isFirst && basicPay === job.basicPay) return [];
    return [{ userId, basicPay, payNotSet: false }];
  });

// The pay history once `records` (applyApproval's) are saved: the Baseline only as a
// new record, the approved pay over a record on its own day. As [{ amount,
// effectiveFrom: "YYYY-MM-DD" }], oldest first.
const withRecords = (history, records) => {
  const byDay = new Map(
    sortHistory(history).map((entry) => [entry.effectiveFrom, entry]),
  );
  for (const { amount, effectiveFrom, source } of records) {
    if (source === PAY_SOURCES.BASELINE && byDay.has(effectiveFrom)) continue;
    byDay.set(effectiveFrom, { amount, effectiveFrom });
  }
  return sortHistory([...byDay.values()]);
};

// ---- The locks (rules 21 to 25, C3), FP1 and the switch-over (C7a) ----

// The step a Vice President or a President holds, by their title
const STAGE_OF_TITLE = {
  [VICE_PRESIDENT]: STAGES.VICE_PRESIDENT,
  [PRESIDENT]: STAGES.PRESIDENT,
};

// How many Pending requests wait on `userId` now, per stage: { HrHead: 2 }. `requests`
// are the Pending requests (lean); `context` holds `people` and `dropdown`. Only steps
// the person holds alone count: with two people on one title neither is picked, and
// correcting a position is the way out, so that is never locked.
const waitingOn = (requests, userId, context) => {
  const counts = {};
  for (const request of requests || []) {
    const waiting = waitingStep(request, context);
    if (
      !waiting ||
      waiting.holders.length !== 1 ||
      !sameId(waiting.holders[0].userId, userId)
    ) {
      continue;
    }
    counts[waiting.stage] = (counts[waiting.stage] || 0) + 1;
  }
  return counts;
};

// Why something can't happen to a person now, or null (409, nothing saved).
// `facts` are { name, hasOpenRequest, waiting }: whether a pay change is open (Pending or
// Returned) for the person, and waitingOn's counts of the steps that wait on them.
// `change` says what is about to happen, any of:
// - movedFrom: the department they are moved out of (Edit Employee; "" for none)
// - titleFrom, titleTo: "Vice President", "President" or null, before and after, when
//   the position changes between them (Edit Employee)
// - resignsAs: the title of someone about to be marked resigned
// - removedFrom: the department they are removed from as head, with nobody picked in
//   their place (Settings > Manage)
// Rule 21: no department change while their own request is open (its chain was built
// from who they were). Rule 22: nor becoming, or no longer being, the Vice President or
// the President. Rule 23: the HR head can't leave HR, or be removed as its head with no
// replacement, while pay changes wait on the HR head step (a new head picked in their
// place takes those over, decision 1). Rules 24 and 25: the Vice President and the
// President can't change position, or resign, while pay changes wait on their step.
// A head who resigns or is deleted is not locked: the slot empties and the HR head step
// waits for the next head (PC4).
const lockRefusal = (
  { name, hasOpenRequest = false, waiting = {} },
  { movedFrom, titleFrom = null, titleTo = null, resignsAs = null, removedFrom } = {},
) => {
  const moves = movedFrom !== undefined;
  const changesTitle = titleFrom !== titleTo;
  if (hasOpenRequest && moves) {
    return refuse(409, MESSAGES.departmentLocked(name));
  }
  if (hasOpenRequest && changesTitle) {
    return refuse(409, MESSAGES.positionLocked(name));
  }

  const hrSteps = waiting[STAGES.HR_HEAD] || 0;
  if (hrSteps > 0 && moves) {
    return refuse(409, MESSAGES.headLeaving(name, movedFrom, hrSteps));
  }
  if (hrSteps > 0 && removedFrom !== undefined) {
    return refuse(409, MESSAGES.headRemoved(name, removedFrom, hrSteps));
  }

  const leftTitle = resignsAs ?? (changesTitle ? titleFrom : null);
  const titleSteps = (leftTitle && waiting[STAGE_OF_TITLE[leftTitle]]) || 0;
  return titleSteps > 0
    ? refuse(409, MESSAGES.titleLocked(name, leftTitle, titleSteps))
    : null;
};

// FP1 (Q2-1): true when an Edit Employee save would empty a basic pay on record.
// `newPay` is the checked pay of the save (null when it was sent blank, undefined when
// it was not sent); `savedJob` the stored job description. A pay not yet set (none, or a
// sign-up's starting 0 still marked "Pay needs an update") is not a pay on record.
const removesPayOnRecord = (newPay, savedJob) =>
  newPay === null && payKind(savedJob) === KINDS.CHANGE;

// SW1 to SW3 (C7a): why an Edit Employee save that carries a basic pay is refused (400,
// nothing of that edit saved), or null. `sentPay` is the body's basic pay, after the
// amount check and FP1; `savedJob` the stored job description. Edit Employee saves no
// pay any more, so:
// - an amount that differs from the saved pay is refused, worded by who the person is:
//   someone with a pay is sent to "Change basic pay", someone with none yet (no pay, or a
//   sign-up's starting 0 still marked "Pay needs an update") to "Set basic pay";
// - the saved amount itself is let through, to be ignored. It is compared as a number
//   (22000, "22000" and "22000.00" are the same) and never rounded: 22000.004 differs;
// - a blank pay, or none sent, is let through too (FP1 has already answered a blank one
//   for a pay on record).
const editPayRefusal = (sentPay, savedJob) => {
  if (isBlank(sentPay) || Number(sentPay) === savedJob?.basicPay) return null;
  return refuse(
    400,
    payKind(savedJob) === KINDS.CHANGE
      ? MESSAGES.editChangesPay
      : MESSAGES.editSetsPay,
  );
};

// ---- What the routes check before acting (C2) ----

// A round or step number as the screen sent it (a whole number from 1, or its digits),
// else null
const readCount = (value) => {
  if (Number.isInteger(value)) return value >= 1 ? value : null;
  return typeof value === "string" && /^[1-9]\d*$/.test(value)
    ? Number(value)
    : null;
};

// Double clicks (rule 17, C1 handover): a decision names the round and the waiting step
// the screen showed ({ round, step }), and the request must still be there. `waiting` is
// waitingStep's answer (null when nothing waits: actRefusal then says why). With
// `required` false (the requester's actions) only a round that is sent is compared, and
// no step. A refusal (400 when missing, 409 when the request moved on), or null.
const seenRefusal = (request, waiting, seen, { required = true } = {}) => {
  const sentRound = seen?.round;
  if (!required && sentRound === undefined) return null;
  const round = readCount(sentRound);
  const step = readCount(seen?.step);
  if (round === null || (required && step === null)) {
    return refuse(400, MESSAGES.noView);
  }
  if (round !== request.rounds.length) return refuse(409, MESSAGES.staleView);
  if (required && waiting && step !== waiting.step) {
    return refuse(409, MESSAGES.staleView);
  }
  return null;
};

// When each step was decided by `callerId`, in every round (returns included)
const decisionsBy = (request, callerId) =>
  request.rounds.flatMap(({ chain }) =>
    chain
      .filter((entry) => sameId(entry.decidedBy, callerId) && entry.decidedAt)
      .map((entry) => new Date(entry.decidedAt)),
  );

// True when the request waits on the caller now: they hold its waiting step, or it is
// the main account's step and the caller is the main account. Whether they may act on it
// is actRefusal's.
const waitsOn = (request, caller, context) => {
  const waiting = waitingStep(request, context);
  if (!waiting) return false;
  if (waiting.stage === STAGES.SUPER_ADMIN) return isSuperAdmin(caller.role);
  return waiting.holders.some(({ userId }) => sameId(userId, caller._id));
};

// N6 (decision 8): an approver sees a request only once it reached their step: it waits
// on them now, or they decided or returned one of its steps before. Never their own.
const reachedCaller = (request, caller, context) =>
  !sameId(request.userId, caller._id) &&
  (decisionsBy(request, caller._id).length > 0 ||
    waitsOn(request, caller, context));

// ---- Replies (C2) ----

// When a closed request closed: the cancel, or the last decision of its last round; null
// while it is open
const closedAt = (request) => {
  if (request.open) return null;
  if (request.status === REQUEST_STATUS.CANCELLED) {
    return request.cancelledAt ? new Date(request.cancelledAt) : null;
  }
  const times = currentRound(request)
    .chain.filter((entry) => entry.decidedAt)
    .map((entry) => new Date(entry.decidedAt).getTime());
  return times.length ? new Date(Math.max(...times)) : null;
};

// The Manila year of a moment, as a number (null for none)
const manilaYear = (moment) =>
  moment
    ? Number(toDateKey(new Date(new Date(moment).getTime() + 8 * 3600000)).slice(0, 4))
    : null;

// The day a request's pay counts from, as a key. FP-A: an open first pay follows the
// employee's start date as it is now (it may have been corrected since the request was
// sent); once approved, the request keeps the day it was approved from.
const payDay = (request, job) =>
  (request.open &&
    request.kind === KINDS.FIRST &&
    toDateKey(job?.startDate)) ||
  toDateKey(request.effectiveFrom);

// Answer 15, decision 8: an open request's 13th month effect for the year of its
// effectivity date, as if it were approved now: { year, before, after }; a figure a flag
// blocks (no basic pay before a first pay) is null. null for a closed request.
const thirteenthMonthEffect = (request, { employee, history, todayKey }) => {
  if (!request.open || !employee) return null;
  const job = employee.job || {};
  const effectiveFrom = payDay(request, job);
  const year = Number(effectiveFrom.slice(0, 4));
  const options = { year, todayKey, status: employee.status };
  const { records } = applyApproval({
    kind: request.kind,
    amount: request.amount,
    effectiveFrom,
    job,
    history,
  });
  const jobAfter =
    request.kind === KINDS.FIRST
      ? { ...job, basicPay: request.amount, payNotSet: false }
      : job;
  return {
    year,
    before: thirteenthMonth(job, { ...options, history }).total,
    after: thirteenthMonth(jobAfter, {
      ...options,
      history: withRecords(history, records),
    }).total,
  };
};

// Every account a request names (whose pay, who sent, decided, returned, answered or
// cancelled), for the names in a reply
const peopleIn = (request) => [
  request.userId,
  request.requestedBy,
  request.cancelledBy,
  ...request.rounds.flatMap((round) => [
    round.startedBy,
    round.returned?.by,
    round.response?.by,
    ...round.chain.map((entry) => entry.decidedBy),
  ]),
];

const stepView = (entry, nameOf) => ({
  stage: entry.stage,
  label: STAGE_LABELS[entry.stage],
  status: entry.status,
  ...(entry.skipReason ? { skipReason: entry.skipReason } : {}),
  ...(entry.decidedAt
    ? { decidedAt: entry.decidedAt, decidedByName: nameOf(entry.decidedBy) }
    : {}),
  ...(entry.note ? { note: entry.note } : {}),
});

// A round as a reply shows it. Approvers never see who sent or answered it (decided h:
// "the requester"); `nameOf` gives them no Admin account's name either.
const roundView = (round, nameOf, forAdmin) => ({
  number: round.number,
  amount: round.amount,
  effectiveFrom: toDateKey(round.effectiveFrom),
  reason: round.reason,
  startedAt: round.startedAt,
  ...(forAdmin ? { startedByName: nameOf(round.startedBy) } : {}),
  outcome: round.outcome ?? null,
  chain: round.chain.map((entry) => stepView(entry, nameOf)),
  ...(round.returned
    ? {
        returned: {
          stage: round.returned.stage,
          label: STAGE_LABELS[round.returned.stage],
          at: round.returned.at,
          amount: round.returned.amount,
          effectiveFrom: toDateKey(round.returned.effectiveFrom),
          note: round.returned.note,
          byName: nameOf(round.returned.by),
        },
      }
    : {}),
  ...(round.response
    ? {
        response: {
          action: round.response.action,
          at: round.response.at,
          ...(round.response.note ? { note: round.response.note } : {}),
          ...(forAdmin ? { byName: nameOf(round.response.by) } : {}),
        },
      }
    : {}),
});

// A request as a reply shows it. `context` is the request's (employee, history, people,
// dropdown, senders, todayKey). Options:
// - forAdmin: the requester's side (the main account or an Admin with the person on its
//   pay list): who sent, answered and cancelled, by name
// - nameOf: account id -> name, or null (never an Admin account's for an approver)
// - caller: adds `canDecide`, and `cannotDecide` with the reason while it is Pending
// - withThirteenth: adds the 13th month effect (approvers always; an Admin with the
//   "13th month" tick)
// While open it also shows the pay in force today (none for a first pay), the last day
// the new pay would be in force (payUntil: a backdated change stops before the next
// record) and the warnings.
const requestView = (
  request,
  context,
  { forAdmin = false, nameOf = () => null, caller = null, withThirteenth = false } = {},
) => {
  const { employee, history = [], todayKey } = context;
  const job = employee?.job || {};
  const effectiveFrom = payDay(request, job);
  const waiting = waitingStep(request, context);
  const view = {
    _id: String(request._id),
    userId: String(request.userId),
    employee: {
      name: employee?.name ?? nameOf(request.userId),
      employeeId: employee?.employeeId ?? "",
      department: job.department ?? "",
      position: job.position ?? "",
    },
    kind: request.kind,
    status: request.status,
    open: request.open,
    amount: request.amount,
    effectiveFrom,
    previousAmount: request.previousAmount ?? null,
    percentChange: percentChange(request.previousAmount, request.amount),
    reason: request.reason,
    round: request.rounds.length,
    step: waiting ? waiting.step : request.step,
    waiting: waiting
      ? {
          step: waiting.step,
          stage: waiting.stage,
          label: STAGE_LABELS[waiting.stage],
          holders: waiting.holders.map(({ userId, name }) => ({
            userId: String(userId),
            name,
          })),
        }
      : null,
    rounds: request.rounds.map((round) => roundView(round, nameOf, forAdmin)),
    requestedAt: request.requestedAt,
    closedAt: closedAt(request),
  };
  if (request.open) {
    view.currentPay =
      request.kind === KINDS.FIRST
        ? null
        : currentPay(history, job.basicPay, todayKey);
    view.payUntil = payUntil(history, effectiveFrom);
    view.warnings = warningsFor(
      {
        amount: request.amount,
        previousAmount: request.previousAmount,
        effectiveFrom,
      },
      todayKey,
    );
  }
  if (request.status === REQUEST_STATUS.APPROVED) {
    view.replacedAmount = request.replacedAmount ?? null;
    view.sentAndApprovedBySameAccount =
      request.sentAndApprovedBySameAccount === true;
  }
  if (request.status === REQUEST_STATUS.CANCELLED) {
    view.cancelledAt = request.cancelledAt ?? null;
    view.cancelReason = request.cancelReason ?? "";
    if (forAdmin) view.cancelledByName = nameOf(request.cancelledBy);
  }
  if (forAdmin) view.requestedByName = nameOf(request.requestedBy);
  if (withThirteenth) view.thirteenthMonth = thirteenthMonthEffect(request, context);
  if (caller) {
    const refusal = actRefusal(request, caller, context);
    view.canDecide = refusal === null;
    if (refusal && request.status === REQUEST_STATUS.PENDING) {
      view.cannotDecide = refusal.error;
    }
  }
  return view;
};

// The pay history as the profile's card shows it, oldest first: { amount,
// effectiveFrom, until, source } (source is missing on a record saved before approvals)
const historyView = (history) => {
  const sorted = [...(history || [])]
    .map((entry) => ({ ...entry, effectiveFrom: toDateKey(entry.effectiveFrom) }))
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1));
  return sorted.map((entry) => ({
    amount: entry.amount,
    effectiveFrom: entry.effectiveFrom,
    until: payUntil(sorted, entry.effectiveFrom),
    ...(entry.source ? { source: entry.source } : {}),
  }));
};

module.exports = {
  MESSAGES,
  DECLINED_REASON,
  DELETED_REASON,
  stageInSentence,
  isPayAmount,
  readAmount,
  isBlank,
  addMonthsKey,
  payKind,
  percentChange,
  checkPayChangeRequest,
  stepHolders,
  buildChain,
  senderIds,
  stateFilter,
  sendRequest,
  waitingStep,
  actRefusal,
  applyApproval,
  approveRequest,
  rejectRequest,
  returnRequest,
  acceptChanges,
  resendRequest,
  declineChanges,
  cancelRequest,
  currentPay,
  payUntil,
  currentPayUpdates,
  withRecords,
  waitingOn,
  lockRefusal,
  removesPayOnRecord,
  editPayRefusal,
  seenRefusal,
  decisionsBy,
  waitsOn,
  reachedCaller,
  closedAt,
  manilaYear,
  thirteenthMonthEffect,
  peopleIn,
  requestView,
  historyView,
};
