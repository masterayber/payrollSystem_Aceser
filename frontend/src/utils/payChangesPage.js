// The admin Pay Changes page (pay change approval, PR C6; brief "2026-12-14 C6 pay
// changes page", rules P2 to P11): its tabs and where it opens, the tab counts and the
// sidebar's count, the list addresses, the outcome line of a closed request, the row
// buttons, the Decided year picker, and the empty and failed texts. The rows' other lines,
// the step trail and what each action sends come from utils/payChange.js (C4 and C5), so
// nothing is worded twice; that file is not edited here (C6 choice r).
// No React here, so Jest loads this file (backend/tests/payChangeScreen.test.js).
import { manilaToday } from "./cutoff";
import { dayText, stageLabel } from "./filingApprovals";
import { EMPLOYEES_PAGE, OWN_RECORD_NOTE, hasTick, isOwnLinkedEmployee } from "./pageAccess";
import {
  PAY_ACTIONS,
  PAY_TEXT,
  REQUEST_ACTIONS,
  REQUEST_TEXT,
  cardActions,
  payCardActions,
  payTabCount,
} from "./payChange";
import { isSuperAdmin } from "./roles";
import { getThirteenthMonthYearOptions } from "./thirteenthMonth";

const text = (value) => (typeof value === "string" ? value.trim() : "");

// ---- Words ----

export const PAGE_TEXT = {
  emptyReturned: "No pay change is returned to you.",
  emptyOpen: "No pay change is open.",
  emptyDecided: (year) => `No pay change decided in ${year}.`,
  // C4's texts
  emptyToApprove: PAY_TEXT.emptyPending,
  loading: PAY_TEXT.loading,
  loadFailed: PAY_TEXT.loadFailed,
  year: "Year",
  ownRecord: OWN_RECORD_NOTE,
};

// ---- The tabs (P2, P3, P4) ----

export const PAGE_TABS = {
  RETURNED: "returned",
  OPEN: "open",
  DECIDED: "decided",
  TO_APPROVE: "toApprove",
};

const TAB_LIST = [
  { key: PAGE_TABS.RETURNED, label: "Returned to you" },
  { key: PAGE_TABS.OPEN, label: "Open" },
  { key: PAGE_TABS.DECIDED, label: "Decided" },
  // The main account's own step (the President's changes), C2 choice 11
  { key: PAGE_TABS.TO_APPROVE, label: "To approve", mainOnly: true },
];

// P2: Returned to you, Open and Decided; To approve as well for the main account only
export const pageTabs = (userData) =>
  TAB_LIST.filter((tab) => !tab.mainOnly || isSuperAdmin(userData?.role)).map(
    ({ key, label }) => ({ key, label }),
  );

// The lists loaded when the page opens (choice f): all but Decided, which loads when its
// tab is first opened
export const initialTabs = (userData) =>
  pageTabs(userData)
    .map((tab) => tab.key)
    .filter((key) => key !== PAGE_TABS.DECIDED);

const listOf = (list) => (Array.isArray(list) ? list : []);

// P4: the count on a tab: Returned to you is its list's length, To approve the requests
// the main account can decide now (C4's payTabCount); the other tabs have none (0)
export const tabCount = (key, lists = {}) => {
  if (key === PAGE_TABS.RETURNED) return listOf(lists.returned).length;
  if (key === PAGE_TABS.TO_APPROVE) return payTabCount(lists.toApprove);
  return 0;
};

// P3: where the page opens: Returned to you when it has any; else To approve (main
// account) when it has any to decide; else Open
export const openingTab = (userData, lists = {}) => {
  if (tabCount(PAGE_TABS.RETURNED, lists) > 0) return PAGE_TABS.RETURNED;
  if (
    isSuperAdmin(userData?.role) &&
    tabCount(PAGE_TABS.TO_APPROVE, lists) > 0
  ) {
    return PAGE_TABS.TO_APPROVE;
  }
  return PAGE_TABS.OPEN;
};

// A count from the sign-in or /me reply: missing or not a positive number is 0
const countOf = (value) =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;

// P4, decision 1(a): the sidebar's number on "Pay Changes": the returned requests, plus
// for the main account its To approve ones. 0 shows no number.
export const sidebarPayCount = (userData) =>
  countOf(userData?.returnedPayChanges) +
  (isSuperAdmin(userData?.role) ? countOf(userData?.pendingPayApprovals) : 0);

// ---- The list addresses (P5) ----

// The server's list for a tab, newest first; Decided by the Manila year it closed
export const listUrl = (tab, year) => {
  if (tab === PAGE_TABS.TO_APPROVE) return "/api/pay-changes/approvals?view=pending";
  if (tab === PAGE_TABS.DECIDED) return `/api/pay-changes?view=decided&year=${year}`;
  if (tab === PAGE_TABS.RETURNED) return "/api/pay-changes?view=returned";
  return "/api/pay-changes?view=open";
};

// Edit and resend first loads the person's Basic pay card (choice j)
export const cardUrl = (request) => `/api/pay-changes/employee/${request?.userId}`;

// ---- The outcome line of a closed request (P7) ----

const MAIN_ACCOUNT_STAGE = "SuperAdmin";
const MAIN_ACCOUNT = "the main account";

const stepsOf = (request) => {
  const rounds = listOf(request?.rounds);
  return listOf(rounds[rounds.length - 1]?.chain);
};

// The step that closed it: the last step of the current round with that status
const closingStep = (request, status) =>
  stepsOf(request)
    .filter((entry) => entry?.status === status)
    .at(-1) ?? null;

// "Gregorio Esguerra (President)"; the main account's step "the main account"; with no
// name on record, "the HR head"
const deciderText = (entry) => {
  if (entry?.stage === MAIN_ACCOUNT_STAGE) return MAIN_ACCOUNT;
  const label = text(entry?.label) || stageLabel(entry?.stage);
  const name = text(entry?.decidedByName);
  if (name) return label ? `${name} (${label})` : name;
  return label ? `the ${label}` : "";
};

const withReason = (line, reason) =>
  text(reason) ? `${line}. Reason: ${text(reason)}` : line;

// " on Dec 15" (a past year's day "on Dec 15, 2025"); "" with no day
const onDay = (value, today) => {
  const day = value ? dayText(value, today) : "";
  return day ? ` on ${day}` : "";
};

// The line under a closed request's figures (choice h); "" while it is open:
// - "Approved by Gregorio Esguerra (President) on Dec 15"; on the main account's step
//   "Approved by the main account on Dec 15"; sent and approved by the main account
//   (N5) "Sent and approved by the main account on Dec 15"
// - "Rejected by Maricel Santos (HR head) on Dec 15. Reason: ..." (the step's note)
// - "Cancelled by Admin Demo on Dec 15. Reason: ..." (a decline: "Reason: Declined the
//   returned changes")
// The day is the request's closedAt.
export const outcomeLine = (request, today = manilaToday()) => {
  if (!request || request.open) return "";
  const day = onDay(request.closedAt, today);
  if (request.status === "Approved") {
    if (request.sentAndApprovedBySameAccount === true) {
      return `Sent and approved by ${MAIN_ACCOUNT}${day}`;
    }
    const who = deciderText(closingStep(request, "Approved"));
    return who ? `Approved by ${who}${day}` : `Approved${day}`;
  }
  if (request.status === "Rejected") {
    const step = closingStep(request, "Rejected");
    const who = deciderText(step);
    return withReason(who ? `Rejected by ${who}${day}` : `Rejected${day}`, step?.note);
  }
  if (request.status === "Cancelled") {
    const who = text(request.cancelledByName);
    return withReason(
      who ? `Cancelled by ${who}${day}` : `Cancelled${day}`,
      request.cancelReason,
    );
  }
  return "";
};

// ---- The row's buttons (P8) ----

// The words on each button
export const ACTION_WORDS = {
  [REQUEST_ACTIONS.ACCEPT]: REQUEST_TEXT.acceptChanges,
  [REQUEST_ACTIONS.RESEND]: REQUEST_TEXT.editAndResend,
  [REQUEST_ACTIONS.DECLINE]: REQUEST_TEXT.decline,
  [REQUEST_ACTIONS.CANCEL]: REQUEST_TEXT.cancelRequest,
  [PAY_ACTIONS.REJECT]: PAY_TEXT.reject,
  [PAY_ACTIONS.RETURN]: PAY_TEXT.changeAndReturn,
  [PAY_ACTIONS.APPROVE]: PAY_TEXT.approve,
};

// What shows where the buttons are: { buttons, note }
// - To approve (the main account's step): Reject, Change and return and Approve with
//   canDecide; otherwise C4's cannotDecide text (payCardActions)
// - the other tabs, as the Basic pay card's cardActions: Returned: Accept changes, Edit
//   and resend, Decline; Pending: Cancel request; closed: none
// - an Admin's own linked employee: no buttons, and the own-record note on an open row
export const rowActions = (request, tab, userData) => {
  if (tab === PAGE_TABS.TO_APPROVE) {
    const decide = payCardActions(request, { waitsOnYou: true });
    return {
      buttons: decide.buttons
        ? [PAY_ACTIONS.REJECT, PAY_ACTIONS.RETURN, PAY_ACTIONS.APPROVE]
        : [],
      note: decide.reason,
    };
  }
  if (!request) return { buttons: [], note: "" };
  const own = isOwnLinkedEmployee(userData, request.userId);
  return {
    buttons: cardActions({ open: request }, !own),
    note: own && request.open ? PAGE_TEXT.ownRecord : "",
  };
};

// Accept, Decline and Cancel pass the row as the window's card (choice j); Edit and
// resend loads the real card first
export const rowCard = (request) => ({
  employee: request?.employee ?? {},
  kind: request?.kind,
});

// The name links to the profile only with the Employees tick (choice m), else ""
export const profilePath = (request, userData) =>
  hasTick(userData, EMPLOYEES_PAGE) && request?.userId
    ? `/employees/${request.userId}`
    : "";

// ---- The Decided year picker (P10) ----

// Newest first, 2026 to this Manila year (the Reports page's list)
export const decidedYearOptions = () => getThirteenthMonthYearOptions();

// This year, selected when the page opens
export const defaultDecidedYear = () => decidedYearOptions()[0].value;

// ---- The empty and failed texts (P11) ----

export const emptyText = (tab, year) => {
  if (tab === PAGE_TABS.RETURNED) return PAGE_TEXT.emptyReturned;
  if (tab === PAGE_TABS.DECIDED) return PAGE_TEXT.emptyDecided(year);
  if (tab === PAGE_TABS.TO_APPROVE) return PAGE_TEXT.emptyToApprove;
  return PAGE_TEXT.emptyOpen;
};
