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
// No React here, so Jest loads this file (backend/tests/payChangeScreen.test.js).
import { dayText, stageLabel } from "./filingApprovals";
import { formatPeso } from "./money";

// ---- Words ----

export const PAY_TEXT = {
  tab: "Pay changes",
  emptyPending: "No pay change is waiting for you.",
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
export const showsPayTab = (userData) => userData?.decidesPay === true;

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

// The card's lines under the name and the job, in order: [{ key, text }], blank ones
// left out: the amount, the dates, the reason, the 13th month effect, when it was sent,
// and the round
export const payCardLines = (request, today) =>
  [
    { key: "amount", text: amountLine(request) },
    { key: "date", text: dateLine(request) },
    { key: "reason", text: reasonLine(request) },
    { key: "thirteenth", text: thirteenthLine(request) },
    { key: "sent", text: sentLine(request, today) },
    { key: "round", text: roundLine(request) },
  ].filter((line) => line.text);

// What shows where the buttons would be (S8, decided m): the buttons with `canDecide`;
// else, on a request waiting on the caller (`waitsOnYou`: their "To decide" list), the
// server's reason ("You can't decide a pay change sent from your Admin account."); else
// nothing (the Decided list: the trail says where it stands). { buttons, reason }
export const payCardActions = (request, { waitsOnYou = false } = {}) => ({
  buttons: request?.canDecide === true,
  reason:
    waitsOnYou && request?.canDecide !== true && request?.status === "Pending"
      ? text(request?.cannotDecide)
      : "",
});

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
