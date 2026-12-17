// The words of the Pay changes tab on the Approvals page (pay change approval, PR C4;
// brief "2026-12-14 C4 pay approvals screen"). The server sends each request as
// `requestView` in backend/utils/payChange.js builds it (GET /api/pay-changes/approvals,
// and the reply of each decision); this file only turns that into words and request
// bodies, so the page and the decide window only place them:
// - who sees the tab (`decidesPay`) and its count
// - the card's lines: "₱22,000.00 → ₱24,000.00 (+9.09%)", "From Oct 11, 2026", "13th
//   month 2026: ₱22,000.00 → ₱22,446.97", "Sent Dec 14", "Sent again after changes
//   (round 2)"
// - the step trail for StepTrail ("Waiting: you › Vice President › President"), with
//   the day of a decided step in its tooltip
// - the decide window's lines, and what Approve, Reject and Change and return send
// The requester is never named here (decided n of the brief): the card says "Sent Dec 14".
// The sender's side (PR C5; brief "2026-12-14 C5 pay change request screen") is at the
// end: who may send (`canChangePay`), the "Change basic pay" window's live lines, what
// each answer sends, the profile's Basic pay card and Edit Employee's pay box. The
// "Returned by ..." line is built once (returnedLine) and shows on both sides.
// No React here, so Jest loads this file (backend/tests/payChangeScreen.test.js).
import { manilaToday } from "./cutoff";
import { dayText, stageLabel } from "./filingApprovals";
import { formatPeso } from "./money";
import { hasTick, isOwnLinkedEmployee } from "./pageAccess";
import { isPayHidden } from "./payVisibility";
import { isSuperAdmin } from "./roles";

// ---- Words ----

export const PAY_TEXT = {
  tab: "Pay changes",
  emptyPending: "No pay change is waiting for you.",
  // The main account's "To decide" lists every Pending request (Super Admin brief, SA2)
  emptyAll: "No pay change is waiting.",
  emptyDecided: "No pay change decided this year.",
  loading: "Loading pay changes...",
  loadFailed: "Could not load the pay changes.",
  decideFailed: "Could not save your decision.",
  approve: "Approve",
  reject: "Reject",
  changeAndReturn: "Change and return",
  returnConfirm: "Return to the requester",
  cancel: "Cancel",
  firstPay: "First basic pay",
  reason: "Reason",
  sent: "Sent",
  newPay: "New basic pay",
  effectiveFrom: "Effectivity date",
  note: "Note",
  unknownEmployee: "Unknown employee",
  you: "you",
};

// The Pay changes tab, after Leave and Overtime (APPROVAL_TABS in utils/filingApprovals.js)
export const PAY_TAB = { key: "pay", label: PAY_TEXT.tab };

// The three decisions, as the routes name them: PATCH /api/pay-changes/:id/<action>
export const PAY_ACTIONS = {
  APPROVE: "approve",
  REJECT: "reject",
  RETURN: "return",
};

// The server's limit on a reason or a note
export const MAX_PAY_TEXT = 500;

// How a request's status shows on its card ("Returned" is "Returned with changes",
// config/approvals.js REQUEST_STATUS)
const STATUS_WORDS = { Returned: "Returned with changes" };

// How a decided step is marked in the trail, and its state for StepTrail's colours
const DECIDED_STEPS = {
  Approved: { mark: "✓", state: "approved" },
  Rejected: { mark: "✗", state: "disapproved" },
  Returned: { mark: "↩", state: "returned" },
};

// The main account's step is named the same everywhere: "Main account" (decided k)
const MAIN_ACCOUNT_STAGE = "SuperAdmin";

const STAGE_IN_SENTENCE = {
  HrHead: "the HR head",
  VicePresident: "the Vice President",
  President: "the President",
  SuperAdmin: "the main account",
};

const text = (value) => (typeof value === "string" ? value.trim() : "");

// "Oct 11, 2026": a day always with its year (dayText leaves out this year's)
const dayWithYear = (value) => dayText(value, "");

// ---- Who sees the tab, and its count ----

// The Pay changes tab shows only for whoever holds a pay step today (decision 1(b)): the
// sign-in and /me replies' `decidesPay`. Missing (the server's badge read failed) is no.
// The main account always has it (Super Admin brief, decided iv), though its
// `decidesPay` stays false.
export const showsPayTab = (userData) =>
  userData?.decidesPay === true || isSuperAdmin(userData?.role);

// Where the tab's two lists come from: "To decide" is view=pending (waiting on the
// caller), for the main account view=all (every Pending request, SA1 rule 4); "Decided"
// is view=decided for everyone
export const payApprovalsUrls = (userData) => ({
  toDecide: `/api/pay-changes/approvals?view=${
    isSuperAdmin(userData?.role) ? "all" : "pending"
  }`,
  decided: "/api/pay-changes/approvals?view=decided",
});

// The tab's count: the pending requests the caller can decide now
export const payTabCount = (pending) =>
  (Array.isArray(pending) ? pending : []).filter(
    (request) => request?.canDecide === true,
  ).length;

// A list newest first, by when it was sent (the server's order too)
export const newestFirst = (list) =>
  [...(Array.isArray(list) ? list : [])].sort(
    (a, b) =>
      (new Date(b?.requestedAt).getTime() || 0) -
      (new Date(a?.requestedAt).getTime() || 0),
  );

// The two sections of the tab: "To decide" (the pending reply) and "Decided" (the
// decided reply), each newest first
export const payLists = ({ pending, decided } = {}) => ({
  toDecide: newestFirst(pending),
  decided: newestFirst(decided),
});

// ---- The card ----

// "Angelica Ramos (AC-008)"
export const employeeLine = (request) => {
  const name = text(request?.employee?.name) || PAY_TEXT.unknownEmployee;
  const id = text(request?.employee?.employeeId);
  return id ? `${name} (${id})` : name;
};

// "HR · HR Staff"; "" with neither
export const jobLine = (request) =>
  [text(request?.employee?.department), text(request?.employee?.position)]
    .filter(Boolean)
    .join(" · ");

// "Pending", "Approved", "Rejected", "Returned with changes", "Cancelled"
export const statusText = (request) =>
  STATUS_WORDS[request?.status] ?? text(request?.status);

// "+9.09%", "-6.67%"; "" when there is no percentage (no old pay)
export const percentText = (percent) => {
  if (typeof percent !== "number" || !Number.isFinite(percent)) return "";
  const sign = percent > 0 ? "+" : percent < 0 ? "-" : "";
  return `${sign}${Math.abs(percent).toFixed(2)}%`;
};

// "₱22,000.00 → ₱24,000.00 (+9.09%)"; a first basic salary "First basic pay:
// ₱20,000.00", with no old pay and no percentage (decided d)
export const amountLine = (request) => {
  const amount = formatPeso(request?.amount);
  if (request?.kind === "First") return `${PAY_TEXT.firstPay}: ${amount}`;
  if (request?.previousAmount == null) return amount;
  const percent = percentText(request.percentChange);
  return `${formatPeso(request.previousAmount)} → ${amount}${percent ? ` (${percent})` : ""}`;
};

// "From Oct 11, 2026"; with a later record already on file "From Oct 11, 2026 until Dec
// 31, 2026"
export const dateLine = (request) => {
  const from = `From ${dayWithYear(request?.effectiveFrom)}`;
  const until = request?.payUntil ? dayWithYear(request.payUntil) : "";
  return until ? `${from} until ${until}` : from;
};

// "13th month 2026: ₱22,000.00 → ₱22,446.97", for an open request only; "" when the
// server sent no effect. A figure the server leaves out (no pay before a first pay)
// reads "none".
export const thirteenthLine = (request) => {
  const effect = request?.thirteenthMonth;
  if (!request?.open || !effect) return "";
  const figure = (value) => (value == null ? "none" : formatPeso(value));
  return `13th month ${effect.year}: ${figure(effect.before)} → ${figure(effect.after)}`;
};

// "Reason: HANDTEST C4 annual review"
export const reasonLine = (request) => {
  const reason = text(request?.reason);
  return reason ? `${PAY_TEXT.reason}: ${reason}` : "";
};

// "Sent Dec 14": when it was sent, never by whom (decided n)
export const sentLine = (request, today) => {
  const day = dayText(request?.requestedAt, today);
  return day ? `${PAY_TEXT.sent} ${day}` : "";
};

// "Sent again after changes (round 2)" once a request comes back after a return
// (decided l); "" in round 1
export const roundLine = (request) => {
  const round = Number(request?.round) || 0;
  return round > 1 ? `Sent again after changes (round ${round})` : "";
};

// The warnings of an open request, for the yellow box ([] for none)
export const warningLines = (request) =>
  request?.open && Array.isArray(request.warnings)
    ? request.warnings.filter((warning) => text(warning))
    : [];

const lastRound = (request) => {
  const rounds = Array.isArray(request?.rounds) ? request.rounds : [];
  return rounds[rounds.length - 1] ?? null;
};

// Who holds a step, in a sentence: "Maricel Santos (HR head)"; with no name, "the HR
// head"; the main account's step, "the main account"
const holderText = (stage, name, label) => {
  if (stage === MAIN_ACCOUNT_STAGE) return STAGE_IN_SENTENCE[stage];
  const who = text(name);
  if (who) return `${who} (${text(label) || stepName(stage)})`;
  return STAGE_IN_SENTENCE[stage] || stepName(stage);
};

// C5 choice g (and decision 2(a)): while the current round is returned, "Returned by
// Maricel Santos (HR head) with ₱25,500.00 from Dec 21, 2026. Note: Budget cap."; ""
// otherwise. Approvers' replies name only employees, so an Admin is never named.
export const returnedLine = (request) => {
  if (request?.status !== "Returned") return "";
  const returned = lastRound(request)?.returned;
  if (!returned) return "";
  const who = holderText(returned.stage, returned.byName, returned.label);
  const note = text(returned.note);
  return `Returned by ${who} with ${formatPeso(returned.amount)} from ${dayWithYear(
    returned.effectiveFrom,
  )}.${note ? ` Note: ${note}` : ""}`;
};

// The card's lines under the name and the job, in order: [{ key, text }], blank ones
// left out: the amount, the dates, the reason, the 13th month effect, when it was sent,
// the round, and while it is returned the returned line (decision 2(a))
export const payCardLines = (request, today) =>
  [
    { key: "amount", text: amountLine(request) },
    { key: "date", text: dateLine(request) },
    { key: "reason", text: reasonLine(request) },
    { key: "thirteenth", text: thirteenthLine(request) },
    { key: "sent", text: sentLine(request, today) },
    { key: "round", text: roundLine(request) },
    { key: "returned", text: returnedLine(request) },
  ].filter((line) => line.text);

// What shows where the buttons would be (S8, decided m): the buttons with `canDecide`;
// else, on a request waiting on the caller (`waitsOnYou`: their "To decide" list), the
// server's reason ("You can't decide a pay change sent from your Admin account."); else
// nothing (the Decided list: the trail says where it stands). { buttons, reason }
// The main account's "To decide" (`mainAccount`, Super Admin brief): the buttons only on
// its own step; any other Pending request reads who it waits on, "Waiting on Maricel
// Santos" (waitingOnLine), and its own step refused for a reason, the server's reason.
export const payCardActions = (
  request,
  { waitsOnYou = false, mainAccount = false } = {},
) => {
  const buttons = request?.canDecide === true;
  const open = !buttons && request?.status === "Pending";
  if (mainAccount && waitsOnYou) {
    const others = request?.waiting?.stage !== MAIN_ACCOUNT_STAGE;
    return {
      buttons,
      reason: !open
        ? ""
        : others
          ? waitingOnLine(request)
          : text(request?.cannotDecide),
    };
  }
  return {
    buttons,
    reason: waitsOnYou && open ? text(request?.cannotDecide) : "",
  };
};

// "Waiting on Maricel Santos": the first holder of the step a request waits on; with no
// holder on record, the step in a sentence, "Waiting on the HR head"; "" when it waits on
// nobody
export const waitingOnLine = (request) => {
  const waiting = request?.waiting;
  if (!waiting) return "";
  const holders = Array.isArray(waiting.holders) ? waiting.holders : [];
  const who =
    text(holders[0]?.name) ||
    STAGE_IN_SENTENCE[waiting.stage] ||
    stepName(waiting.stage);
  return who ? `Waiting on ${who}` : "";
};

// Whether a card's trail reads "Waiting: you": an approver's "To decide" list holds only
// what waits on them; the main account's holds everything, so only its own step does
export const payWaitsOnYou = (
  request,
  { toDecide = false, mainAccount = false } = {},
) => toDecide && (!mainAccount || request?.canDecide === true);

// ---- The step trail ----

const stepsOf = (request) => {
  const rounds = Array.isArray(request?.rounds) ? request.rounds : [];
  const last = rounds[rounds.length - 1];
  return Array.isArray(last?.chain) ? last.chain : [];
};

// "HR head", "Vice President", "President", "Main account" (the server's labels)
const stepName = (stage) => stageLabel(stage);

// A decided step: "✓ Maricel Santos", "✗ Celia Navarro", "↩ Maricel Santos"; the main
// account's "✓ Main account"; someone with no name on record by the step, "✓ HR head".
// The tooltip: "Approved Dec 11".
const decidedStep = (entry, today) => {
  const { mark, state } = DECIDED_STEPS[entry.status];
  const who =
    entry.stage === MAIN_ACCOUNT_STAGE
      ? stepName(entry.stage)
      : text(entry.decidedByName) || stepName(entry.stage);
  const day = dayText(entry.decidedAt, today);
  return {
    state,
    text: `${mark} ${who}`,
    title: [entry.status, day].filter(Boolean).join(" "),
  };
};

// The waiting step: "Waiting: you" for the person it waits on (state "yours"); for
// anyone else its holder, "Waiting: Celia Navarro"; with no holder, or two, the step in a
// sentence, "Waiting: the HR head"; the main account's, "Waiting: Main account"
const waitingStep = (waiting, stage, you) => {
  if (you) return { state: "yours", text: `Waiting: ${PAY_TEXT.you}` };
  if (stage === MAIN_ACCOUNT_STAGE) {
    return { state: "waiting", text: `Waiting: ${stepName(stage)}` };
  }
  const holders = Array.isArray(waiting?.holders) ? waiting.holders : [];
  const name = holders.length === 1 ? text(holders[0]?.name) : "";
  return {
    state: "waiting",
    text: `Waiting: ${name || STAGE_IN_SENTENCE[stage] || stepName(stage)}`,
  };
};

// The trail of a request's current round (decided k, l), one entry per step shown, for
// StepTrail: { place, state, text, title? }. `place` is the step's number in the chain.
// - a decided step: decidedStep (state "approved", "disapproved" or "returned")
// - the waiting step: waitingStep (state "yours" or "waiting")
// - a step after it: its title only, "President" (state "later")
// - left out: a step skipped as "own pay" (stored, or worked out by the server now), and
//   the steps not reached once the request was rejected, returned or cancelled
// `you`: the request waits on the viewer now (it is in their pending list).
export const payTrail = (request, { you = false, today } = {}) => {
  const pending = request?.status === "Pending";
  const waiting = pending ? (request.waiting ?? null) : null;
  return stepsOf(request).flatMap((entry, index) => {
    const place = index + 1;
    if (DECIDED_STEPS[entry.status]) {
      return [{ place, ...decidedStep(entry, today) }];
    }
    if (!pending || entry.status === "Skipped") return [];
    if (waiting && place < waiting.step) return [];
    if (waiting && place === waiting.step) {
      return [{ place, ...waitingStep(waiting, entry.stage, you) }];
    }
    return [{ place, state: "later", text: stepName(entry.stage) }];
  });
};

// ---- The decide window ----

const WINDOWS = {
  [PAY_ACTIONS.APPROVE]: {
    title: "Approve pay change",
    question: (name) => `Approve the pay change for ${name}?`,
    confirm: PAY_TEXT.approve,
  },
  [PAY_ACTIONS.REJECT]: {
    title: "Reject pay change",
    question: (name) => `Reject the pay change for ${name}?`,
    confirm: PAY_TEXT.reject,
  },
  [PAY_ACTIONS.RETURN]: {
    title: PAY_TEXT.changeAndReturn,
    question: (name) =>
      `Change the pay change for ${name} and return it to the requester?`,
    confirm: PAY_TEXT.returnConfirm,
  },
};

// The decide window's lines for an action (S10): { title, question, lines, confirm,
// cancel, danger, firstDate }. `lines` are the amount, the dates and the 13th month
// effect. `danger`: the confirm button is red (Reject). `firstDate`: for Change and
// return on a first basic salary, the fixed day, "Takes effect on the start date, Aug 3,
// 2026" (FP-A), else "".
export const payWindow = (action, request) => {
  const words = WINDOWS[action] ?? WINDOWS[PAY_ACTIONS.APPROVE];
  const name = text(request?.employee?.name) || PAY_TEXT.unknownEmployee;
  const isFirst = request?.kind === "First";
  return {
    title: words.title,
    question: words.question(name),
    lines: [amountLine(request), dateLine(request), thirteenthLine(request)].filter(
      Boolean,
    ),
    confirm: words.confirm,
    cancel: PAY_TEXT.cancel,
    danger: action === PAY_ACTIONS.REJECT,
    firstDate:
      action === PAY_ACTIONS.RETURN && isFirst
        ? `Takes effect on the start date, ${dayWithYear(request?.effectiveFrom)}`
        : "",
  };
};

// "26,000.00": a pay as the Change and return form shows it to start with
export const amountInput = (amount) =>
  typeof amount === "number" && Number.isFinite(amount)
    ? amount.toLocaleString("en-PH", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    : "";

// The Change and return form as it opens: the figures as sent (decided h)
export const returnFormStart = (request) => ({
  amount: amountInput(request?.amount),
  effectiveFrom: text(request?.effectiveFrom),
  note: "",
});

// A typed pay: "25,500" and "25500.5" read as numbers; anything else is sent as typed,
// so the server's own words say what is wrong; blank is null
const typedAmount = (value) => {
  const typed = text(value).replace(/,/g, "");
  if (!typed) return null;
  return /^\d+(\.\d{1,2})?$/.test(typed) ? Number(typed) : typed;
};

// Whether the confirm button can be pressed: Reject needs a reason (decided g), Change
// and return a note (decided h); Approve always
export const canConfirm = (action, input = {}) => {
  if (action === PAY_ACTIONS.REJECT) return text(input.reason) !== "";
  if (action === PAY_ACTIONS.RETURN) return text(input.note) !== "";
  return true;
};

// What a decision sends (S9). Always the `round` and `step` the screen showed (C2
// choice 3). Reject: the trimmed `reason`. Change and return: the trimmed `note`, plus
// `amount` and `effectiveFrom` only when they differ from the sent figures, and never
// `effectiveFrom` for a first basic salary (FP-A). Approve sends no note (decided f).
export const decideBody = (action, request, input = {}) => {
  const seen = { round: request?.round, step: request?.step };
  if (action === PAY_ACTIONS.REJECT) {
    return { reason: text(input.reason), ...seen };
  }
  if (action !== PAY_ACTIONS.RETURN) return seen;

  const body = { note: text(input.note) };
  const amount = typedAmount(input.amount);
  if (amount !== null && amount !== request?.amount) body.amount = amount;
  const day = text(input.effectiveFrom);
  if (request?.kind !== "First" && day && day !== request?.effectiveFrom) {
    body.effectiveFrom = day;
  }
  return { ...body, ...seen };
};

// Where a decision goes: PATCH /api/pay-changes/:id/approve, /reject or /return
export const decideUrl = (action, request) =>
  `/api/pay-changes/${request?._id}/${action}`;

// The message after a decision: the server's own ("Approved. Sent to the Vice
// President.", "Pay change rejected.", "Returned to the requester with your changes.")
export const payDoneMessage = (reply) =>
  text(reply?.message) || "Saved.";

// ======== The sender's side (PR C5) ========
// The profile's Basic pay card reads GET /api/pay-changes/employee/:userId: { employee,
// kind, currentPay, history, open, requests, sendCheck? }. Every figure here is worked
// out the server's way (utils/payChange.js): the pay in force on a day (payInForce), the
// percentage (percentChange) and the warnings (warningsFor). The server still checks
// everything again on Send.

export const REQUEST_TEXT = {
  cardTitle: "Basic pay",
  currentPay: "Current pay",
  notSet: "Not set",
  openRequest: "Open request",
  history: "Pay history",
  noHistory: "None recorded yet.",
  earlier: "Earlier requests",
  noEarlier: "None.",
  changePay: "Change basic pay",
  setPay: "Set basic pay",
  editAndResend: "Edit and resend",
  cancelRequest: "Cancel request",
  acceptChanges: "Accept changes",
  decline: "Decline",
  send: "Send",
  cancel: "Cancel",
  back: "Back",
  reason: "Reason",
  note: "Note",
  newPay: "New basic pay",
  effectiveFrom: "Effectivity date",
  optional: "(optional)",
  needsTick: "Changing basic pay needs the Pay Changes tick.",
  firstDateHint: "To change it, correct the start date in Edit employment.",
  loading: "Loading basic pay...",
  loadFailed: "Could not load the basic pay.",
  sendFailed: "Could not send the pay change.",
  answerFailed: "Could not save your answer.",
};

// The Pay Changes tick (`allowedPages`, the server's PAY_CHANGES_KEY)
export const PAY_CHANGES_TICK = "pay-changes";

// What the sender can do with a request: POST /api/pay-changes/:id/<action>; SEND is
// POST /api/pay-changes
export const REQUEST_ACTIONS = {
  SEND: "send",
  RESEND: "resend",
  ACCEPT: "accept-changes",
  DECLINE: "decline-changes",
  CANCEL: "cancel",
};

const FIRST = "First";
const LARGE_CHANGE_PERCENT = 50;
const MAX_FUTURE_MONTHS = 6;

// The server's own warning texts (utils/payChange.js MESSAGES.largeChange, earlierYear)
export const PAY_WARNINGS = {
  largeChange: `The change is more than ${LARGE_CHANGE_PERCENT}%.`,
  earlierYear: (year) => `The effectivity date is in an earlier year (${year}).`,
};

// The server's lock message for a department change (MESSAGES.departmentLocked)
export const departmentLockedText = (name) =>
  `${name}'s department can't change while a pay change is open. Wait for it to be decided, or cancel it.`;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

// A real "YYYY-MM-DD" day ("2026-02-30" is not one)
const isDayKey = (value) => {
  if (typeof value !== "string" || !DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

// A stored day (a "YYYY-MM-DD" key, or a date saved at 00:00 UTC) as its key; "" for none
const dayKeyOf = (value) => {
  if (!value) return "";
  if (typeof value === "string" && DAY.test(value.slice(0, 10))) {
    return value.slice(0, 10);
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
};

// The same day `months` later; a missing day becomes the month's last day (the
// server's addMonthsKey)
const addMonthsKey = (dayKey, months) => {
  const [year, month, day] = dayKey.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay)))
    .toISOString()
    .slice(0, 10);
};

const toCentavos = (amount) => Math.round(amount * 100);

// A typed pay that is a number to the centavo, else null
const payNumber = (value) => {
  const typed = typedAmount(value);
  return typeof typed === "number" && typed > 0 ? typed : null;
};

// ---- Who may send ----

// The Basic pay card shows for the main account, or an Admin with the Pay Changes tick,
// when the person's pay is shown to it (choice j)
export const seesPayCard = (userData, jobDescription) =>
  hasTick(userData, PAY_CHANGES_TICK) && !isPayHidden(jobDescription);

// R1: the card's buttons, and Edit Employee's "Change basic pay": as seesPayCard, but
// never for an Admin's own linked employee (the card shows there without buttons)
export const canChangePay = (userData, userId, jobDescription) =>
  seesPayCard(userData, jobDescription) && !isOwnLinkedEmployee(userData, userId);

// ---- The window's words ----

// R2: "Set basic pay" for a first basic salary, else "Change basic pay"
export const payTitle = (kind) =>
  kind === FIRST ? REQUEST_TEXT.setPay : REQUEST_TEXT.changePay;

// R3: "Backdated" before today, "From today" on today, "Future" after; "" for no day
export const dateTag = (dayKey, today = manilaToday()) => {
  if (!isDayKey(dayKey)) return "";
  if (dayKey < today) return "Backdated";
  return dayKey === today ? "From today" : "Future";
};

// The pay in force on a day, the server's payInForce: the latest record on or before
// it; before the first record, the first record's pay; with no history, the current pay
export const payInForceOn = (card, dayKey) => {
  const history = (Array.isArray(card?.history) ? card.history : [])
    .filter((entry) => typeof entry?.amount === "number" && dayKeyOf(entry.effectiveFrom))
    .map((entry) => ({ amount: entry.amount, from: dayKeyOf(entry.effectiveFrom) }))
    .sort((a, b) => (a.from < b.from ? -1 : 1));
  if (history.length === 0) return card?.currentPay ?? null;
  let pay = history[0].amount;
  for (const entry of history) {
    if (entry.from > dayKey) break;
    pay = entry.amount;
  }
  return pay;
};

// The server's percentChange: to 2 decimals; null when the old pay is 0 or none
const percentOf = (previous, amount) =>
  previous ? Math.round(((amount - previous) / previous) * 10000) / 100 : null;

// "+₱2,000.00", "-₱1,500.00"
const differenceText = (previous, amount) => {
  const centavos = toCentavos(amount) - toCentavos(previous);
  const sign = centavos > 0 ? "+" : centavos < 0 ? "-" : "";
  return `${sign}${formatPeso(Math.abs(centavos) / 100)}`;
};

// The day a window's figures count from: a first pay's is the start date (FP-A)
const formDay = (card, form, startKey) =>
  card?.kind === FIRST ? dayKeyOf(startKey) : text(form?.effectiveFrom);

// R4: the change against the pay in force on the chosen day: "₱22,000.00 → ₱24,000.00
// (+₱2,000.00, +9.09%)"; a first pay "First basic pay: ₱22,000.00"; "" until the pay (and
// for a change, the day) is filled in
export const changeLine = (card, form) => {
  const amount = payNumber(form?.amount);
  if (amount === null) return "";
  if (card?.kind === FIRST) return `${PAY_TEXT.firstPay}: ${formatPeso(amount)}`;
  const day = text(form?.effectiveFrom);
  if (!isDayKey(day)) return "";
  const previous = payInForceOn(card, day);
  if (previous == null) return formatPeso(amount);
  const percent = percentText(percentOf(previous, amount));
  return `${formatPeso(previous)} → ${formatPeso(amount)} (${differenceText(
    previous,
    amount,
  )}${percent ? `, ${percent}` : ""})`;
};

// R5: the warnings before sending, the server's warningsFor on the same figures: a change
// of more than 50%, and a day in an earlier year
export const sendWarnings = (card, form, { startKey, today = manilaToday() } = {}) => {
  const amount = payNumber(form?.amount);
  const day = formDay(card, form, startKey);
  if (amount === null || !isDayKey(day)) return [];
  const warnings = [];
  const previous =
    card?.kind === FIRST ? 0 : toCentavos(payInForceOn(card, day) || 0);
  const difference = Math.abs(toCentavos(amount) - previous);
  if (previous > 0 && difference * 100 > previous * LARGE_CHANGE_PERCENT) {
    warnings.push(PAY_WARNINGS.largeChange);
  }
  const year = day.slice(0, 4);
  if (year < String(today).slice(0, 4)) warnings.push(PAY_WARNINGS.earlierYear(year));
  return warnings;
};

// R6: "Approvals: Maricel Santos (HR head), then Celia Navarro (Vice President), then
// Gregorio Esguerra (President)" from the card's `sendCheck` (C5 choice c); the
// President's own change "Approvals: the main account"; "" with a refusal or no check
export const approvalsLine = (sendCheck) => {
  if (!sendCheck || text(sendCheck.refusal)) return "";
  const steps = Array.isArray(sendCheck.steps) ? sendCheck.steps : [];
  if (steps.length === 0) return "";
  return `Approvals: ${steps
    .map((step) => holderText(step.stage, step.name, step.label))
    .join(", then ")}`;
};

// R6: why nothing can be sent now (the server's words, in red), or ""
export const sendRefusal = (sendCheck) => text(sendCheck?.refusal);

// The days the picker offers: from the start date to 6 months from today, or to the
// last working day for a resigned person. { min, max } as keys ("" when unknown).
export const payDateRange = (job, status, today = manilaToday()) => {
  const min = dayKeyOf(job?.startDate);
  const latest = addMonthsKey(today, MAX_FUTURE_MONTHS);
  const lastDay = status === "Resigned" ? dayKeyOf(job?.resignationDate) : "";
  return { min, max: lastDay && lastDay < latest ? lastDay : latest };
};

// "Takes effect on the start date, Jan 12, 2026" for a first pay (no picker, FP-A)
export const firstDateLine = (startKey) =>
  dayKeyOf(startKey)
    ? `Takes effect on the start date, ${dayWithYear(dayKeyOf(startKey))}`
    : "";

// The window's form as it opens: blank for a send; for Edit and resend, the returned
// figures and the reason as sent (choice i)
export const payFormStart = (action, request) => {
  if (action !== REQUEST_ACTIONS.RESEND) {
    return { amount: "", effectiveFrom: "", reason: "" };
  }
  const returned = lastRound(request)?.returned;
  return {
    amount: amountInput(returned?.amount ?? request?.amount),
    effectiveFrom: text(returned?.effectiveFrom ?? request?.effectiveFrom),
    reason: text(request?.reason),
  };
};

// Send stays greyed until the pay, the day (not for a first pay) and the reason are in,
// and while the server says no one can approve it
export const canSendPay = (action, card, form) => {
  const filled =
    text(form?.amount) !== "" &&
    text(form?.reason) !== "" &&
    (card?.kind === FIRST || text(form?.effectiveFrom) !== "");
  if (!filled) return false;
  return action === REQUEST_ACTIONS.RESEND || sendRefusal(card?.sendCheck) === "";
};

// All the window's lines at once: { title, currentPay, firstDate, tag, change,
// warnings, approvals, refusal }
export const payFormLines = (action, card, form, { startKey, today = manilaToday() } = {}) => {
  const isFirst = card?.kind === FIRST;
  const name = employeeLine({ employee: card?.employee });
  const heading =
    action === REQUEST_ACTIONS.RESEND ? REQUEST_TEXT.editAndResend : payTitle(card?.kind);
  const isSend = action === REQUEST_ACTIONS.SEND;
  return {
    title: `${heading}: ${name}`,
    currentPay:
      !isFirst && card?.currentPay != null
        ? `${REQUEST_TEXT.currentPay} ${formatPeso(card.currentPay)}`
        : "",
    firstDate: isFirst ? firstDateLine(startKey) : "",
    tag: isFirst ? "" : dateTag(text(form?.effectiveFrom), today),
    change: changeLine(card, form),
    warnings: sendWarnings(card, form, { startKey, today }),
    approvals: isSend ? approvalsLine(card?.sendCheck) : "",
    refusal: isSend ? sendRefusal(card?.sendCheck) : "",
  };
};

// ---- What each action sends (R7) ----

// POST /api/pay-changes: { userId, amount, effectiveFrom, reason }, trimmed; a first pay
// sends no date (FP-A)
export const sendBody = (card, form) => ({
  userId: card?.employee?.userId,
  amount: typedAmount(form?.amount),
  ...(card?.kind === FIRST ? {} : { effectiveFrom: text(form?.effectiveFrom) }),
  reason: text(form?.reason),
});

// POST /:id/resend: always the amount and the day (a first pay has no day), the reason
// only when it was changed, and the round the card showed
export const resendBody = (request, form) => {
  const reason = text(form?.reason);
  return {
    amount: typedAmount(form?.amount),
    ...(request?.kind === FIRST ? {} : { effectiveFrom: text(form?.effectiveFrom) }),
    ...(reason !== text(request?.reason) ? { reason } : {}),
    round: request?.round,
  };
};

// Accept, Decline and Cancel: the round, and the note (Decline) or reason (Cancel) only
// when one is typed
export const answerBody = (action, request, typed) => {
  const words = text(typed);
  if (action === REQUEST_ACTIONS.DECLINE && words) {
    return { note: words, round: request?.round };
  }
  if (action === REQUEST_ACTIONS.CANCEL && words) {
    return { reason: words, round: request?.round };
  }
  return { round: request?.round };
};

// Where an action goes
export const requestUrl = (action, request) =>
  action === REQUEST_ACTIONS.SEND
    ? "/api/pay-changes"
    : `/api/pay-changes/${request?._id}/${action}`;

// The done window: the server's message, then any warnings
export const requestDoneMessage = (reply) =>
  [payDoneMessage(reply), ...(Array.isArray(reply?.warnings) ? reply.warnings : [])]
    .map(text)
    .filter(Boolean)
    .join(" ");

// ---- The small Accept, Decline and Cancel windows (choice h) ----

// "the HR head": where a new round starts, the first step of the returned round's chain
// not skipped as "own pay"
const firstStepText = (request) => {
  const chain = Array.isArray(lastRound(request)?.chain) ? lastRound(request).chain : [];
  const first = chain.find((entry) => entry.status !== "Skipped");
  return first ? STAGE_IN_SENTENCE[first.stage] || stepName(first.stage) : "";
};

// { title, question, confirm, cancel, field, danger }. `field` is the optional text box's
// label ("" for none).
export const answerWindow = (action, request) => {
  if (action === REQUEST_ACTIONS.ACCEPT) {
    const returned = lastRound(request)?.returned;
    const start = firstStepText(request);
    return {
      title: REQUEST_TEXT.acceptChanges,
      question: `Send it for approval again with ${formatPeso(
        returned?.amount,
      )} from ${dayWithYear(returned?.effectiveFrom)}?${
        start ? ` It starts again at ${start}.` : ""
      }`,
      confirm: REQUEST_TEXT.acceptChanges,
      cancel: REQUEST_TEXT.cancel,
      field: "",
      danger: false,
    };
  }
  if (action === REQUEST_ACTIONS.DECLINE) {
    return {
      title: "Decline changes",
      question: "Decline the changes? The request is cancelled.",
      confirm: REQUEST_TEXT.decline,
      cancel: REQUEST_TEXT.cancel,
      field: REQUEST_TEXT.note,
      danger: true,
    };
  }
  return {
    title: "Cancel pay change",
    question: "Cancel this pay change? Nothing changes in the pay.",
    confirm: REQUEST_TEXT.cancelRequest,
    cancel: REQUEST_TEXT.back,
    field: REQUEST_TEXT.reason,
    danger: true,
  };
};

// ---- The Basic pay card (choice f) ----

const HISTORY_SOURCES = {
  Baseline: "starting pay",
  Direct: "saved before approvals",
};

// "₱22,000.00 from Sep 1, 2025 until Oct 10, 2026 (starting pay)"
export const historyLine = (entry) => {
  const from = `${formatPeso(entry?.amount)} from ${dayWithYear(entry?.effectiveFrom)}`;
  const until = entry?.until ? ` until ${dayWithYear(entry.until)}` : "";
  const source = HISTORY_SOURCES[entry?.source];
  return `${from}${until}${source ? ` (${source})` : ""}`;
};

// The history, oldest first (the server's order)
export const historyLines = (card) =>
  (Array.isArray(card?.history) ? card.history : []).map(historyLine);

// "Sent by Admin Demo on Dec 15" (admin screens name the sender, decided h); "Sent Dec
// 15" with no name
export const sentByLine = (request, today) => {
  const day = dayText(request?.requestedAt, today);
  if (!day) return "";
  const name = text(request?.requestedByName);
  return name ? `${PAY_TEXT.sent} by ${name} on ${day}` : `${PAY_TEXT.sent} ${day}`;
};

// The open request's lines on the card: [{ key, text }]: the amount, "From ... (tag)",
// the reason, the 13th month effect (with the tick), who sent it and when, the round,
// and the returned line
export const openRequestLines = (request, today = manilaToday()) => {
  const tag = request?.open ? dateTag(text(request?.effectiveFrom), today) : "";
  return [
    { key: "amount", text: amountLine(request) },
    { key: "date", text: `${dateLine(request)}${tag ? ` (${tag})` : ""}` },
    { key: "reason", text: reasonLine(request) },
    { key: "thirteenth", text: thirteenthLine(request) },
    { key: "sent", text: sentByLine(request, today) },
    { key: "round", text: roundLine(request) },
    { key: "returned", text: returnedLine(request) },
  ].filter((line) => line.text);
};

// An earlier request, one line: "Approved · ₱22,000.00 → ₱24,000.00 (+9.09%) · From Oct
// 11, 2026"
export const earlierLine = (request) =>
  [statusText(request), amountLine(request), dateLine(request)]
    .filter(Boolean)
    .join(" · ");

// The closed requests, newest first (the server's order)
export const earlierRequests = (card) =>
  (Array.isArray(card?.requests) ? card.requests : []).filter(
    (request) => request && !request.open,
  );

// The card's buttons for the open request (or none): "Change basic pay" / "Set basic
// pay" while nothing is open; Cancel request while it is Pending; Accept changes, Edit
// and resend and Decline while it is returned. None without canChangePay.
export const cardActions = (card, canAct) => {
  if (!canAct || !card) return [];
  const open = card.open;
  if (!open) return [REQUEST_ACTIONS.SEND];
  if (open.status === "Returned") {
    return [REQUEST_ACTIONS.ACCEPT, REQUEST_ACTIONS.RESEND, REQUEST_ACTIONS.DECLINE];
  }
  return open.status === "Pending" ? [REQUEST_ACTIONS.CANCEL] : [];
};

// ---- Edit Employee's pay box (R9, choice k) ----

// Who the open request waits on: "Maricel Santos (HR head)", "the HR head", "the main
// account"
const waitingText = (request) => {
  const waiting = request?.waiting;
  if (!waiting) return "";
  const holders = Array.isArray(waiting.holders) ? waiting.holders : [];
  const name = holders.length === 1 ? holders[0]?.name : "";
  return holderText(waiting.stage, name, waiting.label);
};

// Whether a pay change is open: the card's `open` once loaded, else the profile's
// `openPayChange`
export const isPayChangeOpen = (jobDescription, card) =>
  card ? Boolean(card.open) : Boolean(jobDescription?.openPayChange);

// The pay as Edit Employee shows it, as text: "₱22,000.00"; with a request open, one
// status line: "₱22,000.00. Pay change open: waiting for Maricel Santos (HR head)." or
// "₱24,000.00. Returned with changes: answer it on the Basic pay card."
export const editPayLine = (jobDescription, card) => {
  // "Pay needs an update" (a first pay, awaiting approval or not) has no pay in force
  const pay =
    jobDescription?.basicPay == null || jobDescription?.payNotSet === true
      ? REQUEST_TEXT.notSet
      : formatPeso(jobDescription.basicPay);
  if (!isPayChangeOpen(jobDescription, card)) return pay;
  const open = card?.open;
  if (open?.status === "Returned") {
    return `${pay}. Returned with changes: answer it on the Basic pay card.`;
  }
  const who = waitingText(open);
  return who ? `${pay}. Pay change open: waiting for ${who}.` : `${pay}. Pay change open.`;
};

// The note under Edit Employee's greyed Department while a request is open (the server's
// lock message); "" when it can change
export const departmentNote = (jobDescription, card, name) =>
  isPayChangeOpen(jobDescription, card)
    ? departmentLockedText(text(card?.employee?.name) || text(name))
    : "";
