// The words of the filing approval chain on screen (plan "approvers and roles refresh",
// F2, section 2.6; shortened to one line each on Dec 7): the Approvals page, the decide
// window, the employee Filing list, the Admin Filing page and the leave form's reliever
// picker. The server sends where each filing stands (utils/filingApproval.js: `steps`
// with names, `step`, `waiting`, `relieverName`, `canDecide`); this file only turns that
// into words, so the screens only place them:
// - the stage labels and the step trail ("✓ Ramon Domingo › Waiting: you › Vice
//   President"), with the day of a decided step in its tooltip
// - "for Maricel Santos (on leave until Dec 9)" in the decide window while someone
//   decides in a holder's place
// - "Waiting: Maricel Santos (step 2 of 3)" on the filer's own list
// - the Admin Filing page's trail ("... can't act now: decide here"), and whether it
//   shows the buttons
// - "Reliever: ...", the reliever picker's choices, what the form sends, its hint line
// - the decide window's lines and the message after a decision
// Days are read in Manila time: a step decided late in the UTC day is the next day here.
// The main account's Approvals (Super Admin brief, decision 1(b), PR SA2) is at the end:
// who sees the page, its trail and its decide window's extra line.
import { manilaToday, toManilaDate } from "./cutoff";
import { formatDate } from "./dateFormatter";
import { isSuperAdmin } from "./roles";

// ---- Words ----

const FILING_PAGE = "the Filing page";

export const FILING_TEXT = {
  filingPage: FILING_PAGE,
  waitingFilingPage: `Waiting: ${FILING_PAGE}`,
  noChainDecide: "No approval steps: decide here",
  nobodyCanAct: "Nobody can act",
  decideHere: "decide here",
  relieverGone: "Reliever: no longer active",
  editLocked: "Can't be edited after an approval.",
  unknownFiler: "Unknown employee",
  trailLabel: "Approval steps",
  trailSeparator: " › ",
  stepsLoadFailed: "Could not load the approval steps.",
};

export const APPROVALS_TEXT = {
  title: "Approvals",
  waitingHeading: "To decide",
  decidedHeading: "Decided",
  emptyWaiting: "Nothing is waiting for you.",
  emptyDecided: "Nothing decided yet.",
  loading: "Loading approvals...",
  loadFailed: "Could not load the approvals.",
  decideFailed: "Could not save your decision.",
  approve: "Approve",
  disapprove: "Disapprove",
  cancel: "Cancel",
  filed: "Filed",
};

// The tabs of the Approvals page, in order. Each names the list it shows in the reply of
// GET /api/filing/approvals.
export const APPROVAL_TABS = [
  { key: "leave", label: "Leave" },
  { key: "overtime", label: "Overtime" },
];

export const RELIEVER_TEXT = {
  label: "Reliever",
  none: "None",
  loading: "Loading...",
  loadFailed: "Could not load the reliever choices.",
  noColleague: "No colleague to pick.",
  unavailable: "no longer available",
  unknown: "The reliever on this leave",
};

// Decision 13 and decided ff; one short line each (Ayber, Dec 7)
export const RELIEVER_HINTS = {
  recommended: "Recommended: pick a reliever to cover your work.",
  alsoApproves: "Your reliever also approves for you while you're on leave.",
  withoutReliever: "Without a reliever, filings wait until you're back.",
};

// How a step's stage is named (config/approvals.js STAGE_LABELS, the server's)
export const STAGE_LABELS = {
  Approver: "Approver",
  Head: "Department head",
  HrHead: "HR head",
  VicePresident: "Vice President",
  President: "President",
  SuperAdmin: "Main account",
};

// The same inside a sentence ("for the department head")
const STAGE_IN_SENTENCE = {
  Approver: "approver",
  Head: "department head",
  HrHead: "HR head",
  VicePresident: "Vice President",
  President: "President",
  SuperAdmin: "main account",
};

// No reliever acts at these stages (RA5): someone acting for the Vice President is the
// President, by a fixed rule, and is never called a reliever
const NO_RELIEVER_STAGES = ["VicePresident", "President"];

const STATUS = {
  PENDING: "Pending",
  APPROVED: "Approved",
  DISAPPROVED: "Disapproved",
  WAITING: "Waiting",
  SKIPPED: "Skipped",
};

// Where a step was decided when not on the Approvals page (the server's `via`); the
// trail names it with the same words: "✓ Filing page", "✗ Main account"
const VIA = { FILING_PAGE: "Filing page", MAIN_ACCOUNT: "Main account" };

// How a decided step is marked in the trail
const MARKS = { Approved: "✓", Disapproved: "✗" };

const KIND_WORDS = {
  leave: { request: "leave request", title: "Leave" },
  overtime: { request: "overtime request", title: "Overtime" },
};
const kindWords = (kind) => KIND_WORDS[kind] ?? KIND_WORDS.leave;

const text = (value) => (typeof value === "string" ? value.trim() : "");

const capital = (words) => words.charAt(0).toUpperCase() + words.slice(1);

export const stageLabel = (stage) => STAGE_LABELS[stage] ?? text(stage);

const stageInSentence = (stage) =>
  `the ${STAGE_IN_SENTENCE[stage] ?? text(stage)}`;

// ---- Days ----

const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

// A Manila day as "YYYY-MM-DD": a day key stays as it is (a leave's last day); a moment
// (a step's `decidedAt`) becomes the Manila day it fell on. "" for none or a bad one.
export const manilaDayKey = (value) => {
  if (!value) return "";
  if (typeof value === "string" && DAY_KEY.test(value)) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : toManilaDate(date);
};

// "Dec 9"; a day of another year than `today`'s says so: "Dec 9, 2025"
export const dayText = (value, today = manilaToday()) => {
  const key = manilaDayKey(value);
  if (!key) return "";
  const [year, month, day] = key.split("-").map(Number);
  const short = `${MONTHS_SHORT[month - 1]} ${day}`;
  return String(today).startsWith(`${year}-`) ? short : `${short}, ${year}`;
};

// ---- The step a filing waits on ----

// True while the waiting step is decided in its holder's place by their reliever (not
// by the President for a Vice President on leave)
export const relieverActs = (waiting) =>
  Boolean(waiting?.actor && waiting?.actingFor) &&
  !NO_RELIEVER_STAGES.includes(waiting.stage);

// The holder someone decides for, by name (the stage when the name is missing)
const actingForName = (waiting) =>
  text(waiting?.actingFor?.name) || stageInSentence(waiting?.stage);

// "for Maricel Santos (on leave until Dec 9)" while the waiting step is decided in its
// holder's place (by their reliever, or by the President for the Vice President); "" when
// the holder decides it, or nobody can
export const actingForText = (waiting, today) => {
  if (!waiting?.actor || !waiting?.actingFor) return "";
  const until = dayText(waiting.actingFor.onLeaveUntil, today);
  return `for ${actingForName(waiting)} (${until ? `on leave until ${until}` : "on leave"})`;
};

// Who decides the waiting step today, by name; "" when nobody can. Someone with no name
// on record is named by the stage ("the HR head"), or "someone" in a holder's place.
const actorName = (waiting) => {
  if (!waiting?.actor) return "";
  return (
    text(waiting.actor.name) ||
    (waiting.actingFor ? "someone" : stageInSentence(waiting.stage))
  );
};

// Who a waiting step waits for, as the server's refusals name them: who can decide it
// today ("Paolo Garcia (for Maricel Santos, on leave)" in the holder's place), else its
// holder, else "the Filing page"
export const waitingWho = (waiting) => {
  const actor = actorName(waiting);
  if (actor) {
    return waiting.actingFor
      ? `${actor} (for ${actingForName(waiting)}, on leave)`
      : actor;
  }
  if (!waiting?.holder) return FILING_TEXT.filingPage;
  return text(waiting.holder.name) || stageInSentence(waiting.stage);
};

// The step a filing waits on, or null: only a Pending filing waits
const waitingOf = (filing) =>
  filing?.status === STATUS.PENDING ? (filing.waiting ?? null) : null;

const stepsOf = (filing) => (Array.isArray(filing?.steps) ? filing.steps : []);

// ---- The step trail ----

// A decided step: { text, title }.
// - text: "✓ Ramon Domingo", "✗ Ramon Domingo"; by a reliever (or the President for the
//   Vice President) "✓ Paolo Garcia (for Maricel Santos)"; decided on the Filing page or
//   by the main account "✓ Filing page", "✗ Main account". Someone no longer active is
//   named by the stage: "✓ Department head".
// - title (the tooltip): the day, "Approved Dec 3"; with the stage of a step decided on
//   the Filing page or by the main account, "Approved Dec 8 (HR head step)"; and for a
//   step approved with the one before it by one person, "Approved Dec 8 (same person)".
const decidedStep = (entry, today) => {
  const label = stageLabel(entry.stage);
  const elsewhere = [VIA.FILING_PAGE, VIA.MAIN_ACCOUNT].includes(entry.via);
  const who = elsewhere ? entry.via : text(entry.decidedByName) || label;
  const forWhom =
    !elsewhere && entry.actingFor
      ? ` (for ${text(entry.actingForName) || stageInSentence(entry.stage)})`
      : "";
  const day = dayText(entry.decidedAt, today);
  const note = elsewhere ? `${label} step` : text(entry.skipReason);
  return {
    text: `${MARKS[entry.status]} ${who}${forWhom}`,
    title: `${[entry.status, day].filter(Boolean).join(" ")}${note ? ` (${note})` : ""}`,
  };
};

// The waiting step: { state, text }.
// - for the person who decides it (`you`): "Waiting: you", or in a holder's place
//   "Waiting: you (for Maricel Santos)" (state "yours")
// - for anyone else: "Waiting: Celia Navarro"; while a reliever (or the President for the
//   Vice President) acts "Waiting: Paolo Garcia (for Maricel Santos)" (state "waiting")
// - a step nobody can act on: its holder, else the Filing page: "Waiting: Maricel
//   Santos", "Waiting: the Filing page" (waitingWho; state "waiting"). On the Admin Filing
//   page (`filingPage`), where it is decided: "Maricel Santos can't act now: decide here",
//   with no holder "Nobody can act: decide here" (state "stuck"); without ": decide here"
//   for a caller who has no buttons.
const waitingStep = (filing, waiting, { you, filingPage }) => {
  const actor = actorName(waiting);
  if (!actor && !filingPage) {
    return { state: "waiting", text: `Waiting: ${waitingWho(waiting)}` };
  }
  if (!actor) {
    const stuck = waiting.holder
      ? `${capital(waitingWho(waiting))} can't act now`
      : FILING_TEXT.nobodyCanAct;
    return {
      state: "stuck",
      text:
        filing.canDecide === true
          ? `${stuck}: ${FILING_TEXT.decideHere}`
          : stuck,
    };
  }
  const forWhom = waiting.actingFor ? ` (for ${actingForName(waiting)})` : "";
  return you
    ? { state: "yours", text: `Waiting: you${forWhom}` }
    : { state: "waiting", text: `Waiting: ${actor}${forWhom}` };
};

// The trail of a filing, one entry per step shown: { place, state, text, title? }.
// - a decided step: decidedStep (state "approved" or "disapproved")
// - the waiting step: waitingStep (state "yours", "waiting" or "stuck")
// - a step after the waiting one: its stage only, "Vice President" (state "later")
// - not shown at all: the steps after a disapproval, and the steps skipped because the
//   Filing page or the main account decided
// - on the Admin Filing page (`filingPage`), a Pending filing with no chain (the
//   President's own) that the caller decides: "No approval steps: decide here" (state
//   "stuck")
// `you`: the viewer decides the waiting step now (the Approvals page's `canDecide`).
// `place` is the step's number in the chain, so it stays the same when steps are left
// out. Step entries of a pay change have the same shape, so `state`, `text` and `title`
// are all the StepTrail component reads.
export const trailSteps = (
  filing,
  { you = false, filingPage = false, today } = {},
) => {
  const pending = filing?.status === STATUS.PENDING;
  const waiting = waitingOf(filing);
  const steps = stepsOf(filing).flatMap((entry, index) => {
    const place = index + 1;
    if ([STATUS.APPROVED, STATUS.DISAPPROVED].includes(entry.status)) {
      return [
        {
          place,
          state: entry.status.toLowerCase(),
          ...decidedStep(entry, today),
        },
      ];
    }
    if (!pending || entry.status === STATUS.SKIPPED) return [];
    if (waiting && waiting.step === place) {
      return [{ place, ...waitingStep(filing, waiting, { you, filingPage }) }];
    }
    return [{ place, state: "later", text: stageLabel(entry.stage) }];
  });
  if (filingPage && pending && !waiting && filing.canDecide === true) {
    return [
      ...steps,
      {
        place: steps.length + 1,
        state: "stuck",
        text: FILING_TEXT.noChainDecide,
      },
    ];
  }
  return steps;
};

// The whole trail on one line: "✓ Ramon Domingo › Waiting: you › Vice President"
export const trailText = (filing, options) =>
  trailSteps(filing, options)
    .map((step) => step.text)
    .join(FILING_TEXT.trailSeparator);

// ---- The reliever of a leave ----

// "Reliever: Oscar Lim"; "Reliever: no longer active" for one who resigned. "" when none
// was picked, and for a filing that has no reliever to name (overtime).
export const relieverLine = (filing) => {
  if (!filing || !("relieverName" in filing)) return "";
  const name = text(filing.relieverName);
  if (name) return `Reliever: ${name}`;
  return filing.relieverId ? FILING_TEXT.relieverGone : "";
};

// ---- The filer's own list (employee Filing page) ----

// "Waiting: Maricel Santos (step 2 of 3)"; while someone decides in the holder's place
// "Waiting: Paolo Garcia, for Maricel Santos (step 2 of 3)"; with nobody able to act, the
// holder, else "Waiting: the Filing page". A Pending filing with no chain (the
// President's own): "Waiting: the Filing page". "" once it is decided.
export const filerStepLine = (filing) => {
  if (filing?.status !== STATUS.PENDING) return "";
  const waiting = waitingOf(filing);
  if (!waiting) return FILING_TEXT.waitingFilingPage;
  const actor = actorName(waiting);
  if (!actor && !waiting.holder) return FILING_TEXT.waitingFilingPage;
  const who =
    actor && waiting.actingFor
      ? `${actor}, for ${actingForName(waiting)}`
      : actor || waitingWho(waiting);
  const total = stepsOf(filing).length;
  const place = total > 0 ? `${waiting.step} of ${total}` : `${waiting.step}`;
  return `Waiting: ${who} (step ${place})`;
};

// The place of the first approved step, or 0. The server refuses an edit after it
// (decided s).
export const approvedAtStep = (filing) =>
  stepsOf(filing).findIndex((entry) => entry.status === STATUS.APPROVED) + 1;

// Whether the filer's list offers Edit: only while Pending and no step approved it
export const canEditFiling = (filing) =>
  filing?.status === STATUS.PENDING && approvedAtStep(filing) === 0;

// Why Edit is gone on a Pending filing a step already approved: "Can't be edited after
// an approval." "" while it can still be edited, and once it is decided.
export const editLockText = (filing) =>
  filing?.status === STATUS.PENDING && approvedAtStep(filing) > 0
    ? FILING_TEXT.editLocked
    : "";

// The lines under a row of the filer's own list, in order: [{ key, text }].
// - "step": filerStepLine (a Pending filing)
// - "reliever": relieverLine (a leave that is Pending or Approved; a disapproved leave
//   has nothing to cover)
// - "lock": editLockText (a Pending filing a step already approved)
export const filerLines = (filing) =>
  [
    { key: "step", text: filerStepLine(filing) },
    {
      key: "reliever",
      text: filing?.status === STATUS.DISAPPROVED ? "" : relieverLine(filing),
    },
    { key: "lock", text: editLockText(filing) },
  ].filter((line) => line.text);

// ---- The Admin Filing page ----

// What the Admin Filing page shows under a filing's row: { steps, buttons }.
// - steps: its trail (trailSteps, `filingPage`), the only line: "✓ Ramon Domingo ›
//   Waiting: Maricel Santos › Vice President"; a step nobody can act on "✓ Ramon Domingo
//   › Maricel Santos can't act now: decide here › Vice President"; a Pending filing with
//   no chain (the President's own) "No approval steps: decide here"; none for a decided
//   filing with no stored steps.
// - buttons: Approve and Disapprove show (the server's `canDecide`: an Admin only on a
//   filing nobody can act on; the main account on every Pending filing).
export const filingPageView = (filing, { today } = {}) => ({
  steps: trailSteps(filing, { filingPage: true, today }),
  buttons: filing?.status === STATUS.PENDING && filing.canDecide === true,
});

// ---- The leave form's reliever picker ----

// The picker's choices: "None" first, then the options of GET /api/filing/reliever-options
// in the server's order (the default reliever first). On an edit, a stored reliever who
// is no longer an option stays as a choice, "Oscar Lim (no longer available)", so the
// picker still shows who is set. `stored`: { relieverId, relieverName } of the leave.
export const relieverChoices = (options, stored = null) => {
  const listed = (Array.isArray(options) ? options : []).map((option) => ({
    value: String(option.userId),
    label: text(option.name) || RELIEVER_TEXT.unknown,
  }));
  const storedId = stored?.relieverId ? String(stored.relieverId) : "";
  const extra =
    storedId && !listed.some((option) => option.value === storedId)
      ? [
          {
            value: storedId,
            label: `${text(stored.relieverName) || RELIEVER_TEXT.unknown} (${RELIEVER_TEXT.unavailable})`,
          },
        ]
      : [];
  return [{ value: "", label: RELIEVER_TEXT.none }, ...extra, ...listed];
};

// The hint line under the picker (decision 13, decided ff), one at most:
// - not a step holder, blank: "Recommended: pick a reliever to cover your work." (not
//   when there is nobody to pick)
// - not a step holder, a reliever picked: none
// - a step holder with a reliever picked: "Your reliever also approves for you while
//   you're on leave."
// - a step holder with the picker blank: "Without a reliever, filings wait until you're
//   back."
// `stepHolder`: GET /api/filing/leave-form; `relieverId`: the picker's value;
// `hasOptions`: the picker has a colleague to offer.
export const relieverHint = ({
  stepHolder = false,
  relieverId = "",
  hasOptions = true,
} = {}) => {
  if (relieverId) return stepHolder ? RELIEVER_HINTS.alsoApproves : "";
  if (stepHolder) return RELIEVER_HINTS.withoutReliever;
  return hasOptions ? RELIEVER_HINTS.recommended : "";
};

// What the leave form sends of the reliever. A new leave: the pick, when there is one.
// An edit: only a change ("" clears it), so a reliever left as it was is not sent, and
// the server keeps it.
export const relieverBody = (picked, { isEdit = false, stored = "" } = {}) => {
  const now = picked ? String(picked) : "";
  const before = stored ? String(stored) : "";
  if (!isEdit) return now ? { relieverId: now } : {};
  return now === before ? {} : { relieverId: now };
};

// ---- The Approvals page ----

// Who filed it, as the page names them
export const filedBy = (filing) =>
  text(filing?.employeeName) || FILING_TEXT.unknownFiler;

// What was filed, on one line: "Vacation Leave, Dec 7–9, 2026" or "Overtime on Mar 1,
// 2027, 18:00 to 20:00"
export const filingWhat = (kind, filing) => {
  if (kind === "overtime") {
    const times = [text(filing?.start), text(filing?.end)]
      .filter(Boolean)
      .join(" to ");
    const day = `Overtime on ${formatDate(filing?.selectedOvertime)}`;
    return times ? `${day}, ${times}` : day;
  }
  return `${text(filing?.leaveType) || "Leave"}, ${formatDate(filing?.startDate, filing?.endDate)}`;
};

// A tab's list in two parts: the filings the caller decides now, and the rest (they
// decided one of its steps), each in the server's order (newest first)
export const splitApprovals = (list) => {
  const filings = Array.isArray(list) ? list : [];
  return {
    waiting: filings.filter((filing) => filing.canDecide === true),
    decided: filings.filter((filing) => filing.canDecide !== true),
  };
};

// The decide window's lines for "Approved" or "Disapproved": { title, question, what,
// actingFor, endsChain, confirm, cancel }. `actingFor` is "for Maricel Santos (on leave
// until Dec 9)" when the caller decides in a holder's place, else "". `endsChain` is the
// main account's extra line (endsChainText), else "". The main account never decides in
// a holder's place, so its `actingFor` is always "".
export const decideWindow = (
  kind,
  filing,
  decision,
  today,
  { mainAccount = false } = {},
) => {
  const words = kindWords(kind);
  const verb =
    decision === STATUS.APPROVED
      ? APPROVALS_TEXT.approve
      : APPROVALS_TEXT.disapprove;
  return {
    title: `${verb} ${words.title}`,
    question: `${verb} this ${words.request} filed by ${filedBy(filing)}?`,
    what: filingWhat(kind, filing),
    actingFor: mainAccount ? "" : actingForText(waitingOf(filing), today),
    endsChain: mainAccount ? endsChainText(filing) : "",
    confirm: verb,
    cancel: APPROVALS_TEXT.cancel,
  };
};

// The success message after a decision on the Approvals page, from the decide route's
// reply ({ application, step, done }): "Approved. Now at step 2 of 3."; at the last step
// "Approved. That was the last step."; "Disapproved."; "Approved." when the reply has no
// step figures.
export const decidedMessage = (decision, reply) => {
  if (decision !== STATUS.APPROVED) return "Disapproved.";
  if (reply?.done) return "Approved. That was the last step.";
  const total = stepsOf(reply?.application).length;
  const place = Number(reply?.step) || 0;
  return place > 0 && total > 0
    ? `Approved. Now at step ${place} of ${total}.`
    : "Approved.";
};

// ---- The main account's Approvals (Super Admin brief, decision 1(b), PR SA2) ----

// Its own words: the window's extra line (decided v), and "To decide" with nothing
// waiting anywhere (its list is the whole company's, not "for you")
export const MAIN_ACCOUNT_TEXT = {
  endsChain: "This ends the chain: the later steps are skipped.",
  emptyWaiting: "Nothing is waiting.",
};

// Who sees the Approvals page (menu, route and page alike): an employee who holds or may
// hold a step (`approves`, decision 10), and the main account always (decided ii). Never
// an Admin account, whatever its reply carries (decided i).
export const showsApprovals = (userData) =>
  isSuperAdmin(userData?.role) ||
  (userData?.role === "Employee" && userData?.approves === true);

// The page draws the main account's view by the role (decided iii)
export const isMainAccountView = (userData) => isSuperAdmin(userData?.role);

// The trail on an Approvals card. An employee's: "Waiting: you" on the filings they
// decide now. The main account's is the Filing page's (its decision is that one, FC8):
// "✓ Ramon Domingo › Waiting: Maricel Santos › Vice President"; "Maricel Santos can't act
// now: decide here"; the President's own filing "No approval steps: decide here".
export const approvalsTrail = (filing, { mainAccount = false, today } = {}) =>
  mainAccount
    ? trailSteps(filing, { filingPage: true, today })
    : trailSteps(filing, { you: filing?.canDecide === true, today });

// The main account's extra window line: "This ends the chain: the later steps are
// skipped." while a step after the waiting one is still to come; "" at the last step and
// for a filing with no chain (nothing is left to skip)
export const endsChainText = (filing) => {
  const steps = stepsOf(filing);
  const place = Number(waitingOf(filing)?.step ?? filing?.step) || 0;
  const later = steps
    .slice(Math.max(place, 0))
    .some((entry) => entry?.status !== STATUS.SKIPPED);
  return place > 0 && later ? MAIN_ACCOUNT_TEXT.endsChain : "";
};
