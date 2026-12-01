// Pay change requests: a new basic pay counts only once its chain has approved it, from
// its effectivity date. Pure functions, no database: the caller loads the records, and
// saves the `fields` it gets back. The records live in models/payChangeRequest.js, the
// approved pay in models/basicPayChange.js.
// - The chain is built at the start of each round (buildChain). Who holds a step is
//   worked out each time (stepHolders), never stored, so a new head takes over the
//   requests waiting on the old one.
// - Nobody decides their own pay. The sender doesn't approve either, not even through the
//   employee an Admin is linked to. The one exception, marked on the request, is the main
//   account on the President's change.
// - Two people holding one title is refused; neither is ever picked.
// - A pay of 0, or one finer than a centavo, is refused, never rounded.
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
const { headOf, holdersOf, isAdminDepartment } = require("./departmentHeads");
const { findDuplicate } = require("./dropdownValues");
const { toDateKey } = require("./leaveCredits");
const { isOwnLinkedEmployee } = require("./linkedEmployee");
const { normalize } = require("./logisticsAccess");

// A step as it reads inside a sentence: "the department head", "the Vice President"
const stageInSentence = (stage) => {
  const label = STAGE_LABELS[stage];
  return stage === STAGES.HEAD || stage === STAGES.SUPER_ADMIN
    ? label.toLowerCase()
    : label;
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
};

// Saved as the cancel reason when returned changes are declined
const DECLINED_REASON = "Declined the returned changes";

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

// An amount as sent: a number, or the digits typed in a box; NaN for anything else
const readAmount = (value) => {
  if (typeof value === "number") return value;
  return typeof value === "string" && /^\d+(\.\d{1,2})?$/.test(value.trim())
    ? Number(value.trim())
    : NaN;
};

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
// other way since then is refused. Returns a refusal or { kind, amount, effectiveFrom,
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

// Everyone who holds a step now: one person when all is well, none, or more than one (a
// title two people hold). The main account's step is held by its role, so it lists
// nobody here.
const stepHolders = (stage, { employee, dropdown, people }) => {
  if (stage === STAGES.VICE_PRESIDENT) return holdersOf(VICE_PRESIDENT, people);
  if (stage === STAGES.PRESIDENT) return holdersOf(PRESIDENT, people);
  if (stage !== STAGES.HEAD) return [];

  const department = employee.job?.department;
  // headOf would pick the first of two Presidents
  if (isAdminDepartment(department)) return holdersOf(PRESIDENT, people);
  // Heads are kept under the list's spelling, which may not be the employee's
  const listed = findDuplicate(dropdown?.departments, department);
  const head = listed === null ? null : headOf(dropdown, listed, people);
  return head ? [head] : [];
};

const tooMany = (title, holders) =>
  refuse(
    409,
    MESSAGES.tooMany(title, holders.map(({ name }) => name).join(", ")),
  );

// The chain of a new round, from who the employee is now: a refusal, or { chain, step }.
// `step` is the place of the waiting step, counted from 1.
const buildChain = (context) => {
  const { employee, people } = context;
  const isEmployee = (person) => sameId(person.userId, employee.userId);

  const title = ONE_OF_EACH.find((one) =>
    holdersOf(one, people).some(isEmployee),
  );
  // Whether the employee really is the Vice President or the President is unclear
  const sameTitle = title ? holdersOf(title, people) : [];
  if (sameTitle.length > 1) return tooMany(title, sameTitle);

  const department = employee.job?.department;
  let stages;
  let noHead = false;
  if (title === PRESIDENT) {
    stages = [STAGES.SUPER_ADMIN];
  } else if (title === VICE_PRESIDENT || isAdminDepartment(department)) {
    stages = [STAGES.PRESIDENT];
  } else if (normalize(department) === "") {
    stages = [STAGES.VICE_PRESIDENT];
  } else {
    const heads = stepHolders(STAGES.HEAD, context);
    noHead = heads.length === 0;
    stages = heads.some(isEmployee)
      ? [STAGES.VICE_PRESIDENT]
      : [STAGES.HEAD, STAGES.VICE_PRESIDENT];
  }

  const step = noHead ? 2 : 1;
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
        skipReason: SKIP_REASONS.NO_HEAD,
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
// { step, stage, holders, fields }. A department head's step is passed over when there
// is no head any more ("no head") or the employee has become the head ("own pay");
// `fields` is then what to save for that, else null.
const waitingStep = (request, context) => {
  if (request.status !== REQUEST_STATUS.PENDING) return null;
  const { chain } = currentRound(request);
  const { step } = request;
  const { stage } = chain[step - 1];
  const holders = stepHolders(stage, context);
  if (stage !== STAGES.HEAD) return { step, stage, holders, fields: null };

  let skipReason = null;
  if (holders.length === 0) skipReason = SKIP_REASONS.NO_HEAD;
  else if (holders.length === 1 && sameId(holders[0].userId, request.userId)) {
    skipReason = SKIP_REASONS.OWN_PAY;
  }
  if (!skipReason) return { step, stage, holders, fields: null };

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
  if (holders.length > 1) {
    const title = stage === STAGES.HEAD ? PRESIDENT : STAGE_LABELS[stage];
    return tooMany(title, holders);
  }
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

  // Rule 17: things may have changed since it was sent
  const checked = checkFigures(
    {
      amount: request.amount,
      effectiveFrom: toDateKey(request.effectiveFrom),
    },
    request.kind,
    context,
  );
  if (checked.error) return refuse(400, MESSAGES.cantApprove(checked.error));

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
      rounds: changeRound(request, {
        chain,
        outcome: REQUEST_STATUS.APPROVED,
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

// Accepts the returned figures; the reason stays the same: { fields, warnings }
const acceptChanges = (request, sender, context) => {
  const refusal = notReturned(request);
  if (refusal) return refusal;
  const { returned, reason } = currentRound(request);
  const checked = checkPayChangeRequest(
    {
      amount: returned.amount,
      effectiveFrom: toDateKey(returned.effectiveFrom),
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

module.exports = {
  MESSAGES,
  DECLINED_REASON,
  stageInSentence,
  isPayAmount,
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
};
