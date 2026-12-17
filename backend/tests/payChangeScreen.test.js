// The Pay changes tab of the Approvals page on screen (pay change approval, PR C4; brief
// "2026-12-14 C4 pay approvals screen", section 3, rules S1 to S11): who sees the tab
// and its count, the card's lines, the step trail, the buttons, the decide window's
// lines and what each decision sends (frontend/src/utils/payChange.js), and the top bar
// title (components/Header.jsx).
// The requests are sent, decided and shown by the server's own pure functions
// (utils/payChange.js: sendRequest, approveRequest, rejectRequest, returnRequest,
// acceptChanges, requestView) and passed through JSON, so the helpers get requests shaped
// as GET /api/pay-changes/approvals sends them (the pattern of
// filingApprovalsScreen.test.js). The figures are the brief's three worked examples
// (section 4), with the real thirteenthMonth(). The routes are proved in
// payChangeApi.test.js and payChangeAccess.test.js.
// C5 (brief "2026-12-14 C5 pay change request screen", section 3, rules R1 to R11) adds
// the sender's side at the end: who may send, the "Change basic pay" window's live lines
// (checked against the server's own figures and warnings), what each action sends, the
// returned line on both sides, the profile's Basic pay card, Edit Employee's pay box, the
// "Pay awaiting approval" badge, and that Edit Employee sends no basic pay.
// C6 (brief "2026-12-14 C6 pay changes page", section 3, rules P1 to P12) adds the admin
// Pay Changes page at the very end (frontend/src/utils/payChangesPage.js): its tabs and
// counts, the sidebar's count, the list addresses, the rows and their outcome line, the
// row buttons, Edit and resend from the page, the year picker and the empty texts.
import {
  MAX_PAY_TEXT,
  PAY_ACTIONS,
  PAY_CHANGES_TICK,
  PAY_TAB,
  PAY_TEXT,
  PAY_WARNINGS,
  REQUEST_ACTIONS,
  REQUEST_TEXT,
  amountInput,
  amountLine,
  answerBody,
  answerWindow,
  approvalsLine,
  canChangePay,
  canConfirm,
  canSendPay,
  cardActions,
  changeLine,
  dateLine,
  dateTag,
  decideBody,
  decideUrl,
  departmentNote,
  earlierLine,
  earlierRequests,
  editPayLine,
  employeeLine,
  historyLines,
  jobLine,
  newestFirst,
  openRequestLines,
  payApprovalsUrls,
  payCardActions,
  payCardLines,
  payDateRange,
  payDoneMessage,
  payFormLines,
  payFormStart,
  payInForceOn,
  payLists,
  payTabCount,
  payTitle,
  payTrail,
  payWaitsOnYou,
  payWindow,
  percentText,
  reasonLine,
  requestDoneMessage,
  requestUrl,
  resendBody,
  returnFormStart,
  returnedLine,
  roundLine,
  seesPayCard,
  sendBody,
  sendRefusal,
  sendWarnings,
  sentLine,
  showsPayTab,
  statusText,
  thirteenthLine,
  waitingOnLine,
  warningLines,
} from "../../frontend/src/utils/payChange";
import { APPROVAL_TABS } from "../../frontend/src/utils/filingApprovals";
import {
  PAY_AWAITING_LABEL,
  PAY_NOT_SET_LABEL,
  isPayAwaiting,
  isPayNotSet,
  showsPayAwaitingBadge,
  showsPayNotSetBadge,
} from "../../frontend/src/utils/payVisibility";
import {
  ACTION_WORDS,
  PAGE_TABS,
  PAGE_TEXT,
  cardUrl,
  decidedYearOptions,
  defaultDecidedYear,
  emptyText,
  initialTabs,
  listUrl,
  openingTab,
  outcomeLine,
  pageTabs,
  profilePath,
  rowActions,
  rowCard,
  sidebarPayCount,
  tabCount,
} from "../../frontend/src/utils/payChangesPage";
import {
  currentManilaYear,
  getThirteenthMonthYearOptions,
} from "../../frontend/src/utils/thirteenthMonth";
import { OWN_RECORD_NOTE } from "../../frontend/src/utils/pageAccess";

const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const { MAX_REASON, STAGE_LABELS } = require("../config/approvals");
const {
  MESSAGES,
  addMonthsKey,
  payKind,
  checkPayChangeRequest,
  stepHolders,
  buildChain,
  sendRequest,
  approveRequest,
  rejectRequest,
  returnRequest,
  acceptChanges,
  resendRequest,
  declineChanges,
  cancelRequest,
  currentPay,
  lockRefusal,
  waitingStep,
  seenRefusal,
  requestView,
  historyView,
} = require("../utils/payChange");
const {
  isOwnLinkedEmployee: serverOwnLinked,
} = require("../utils/linkedEmployee");

const id = () => new mongoose.Types.ObjectId();
const day = (key) => new Date(`${key}T00:00:00Z`);
const asJson = (value) => JSON.parse(JSON.stringify(value));

// ---- The sample company (the seed's people) ----

const person = (name, department, position) => ({
  userId: id(),
  name,
  department,
  position,
});
const gregorio = person("Gregorio Esguerra", "Board", "President");
const celia = person("Celia Navarro", "Board", "Vice President");
const maricel = person("Maricel Santos", "HR", "HR Head");
const angelica = person("Angelica Ramos", "HR", "HR Staff");
const arnel = person("Arnel Reyes", "Procurement", "Procurement Head");
const carlo = person("Carlo Mercado", "Procurement", "Procurement Staff");
const liza = person("Liza Fernandez", "HR", "HR Staff");
const pia = person("Pia New", "HR", "HR Staff");
const PEOPLE = [gregorio, celia, maricel, angelica, arnel, carlo, liza, pia];
const DROPDOWN = {
  departments: ["HR", "Procurement", "Board"],
  departmentHeads: { HR: maricel.userId, Procurement: arnel.userId },
};

// The Admin who sends, the main account, and the employees who sign in
const RHEA = { _id: id(), role: "Admin" };
const MAIN = { _id: id(), role: "Super Admin" };
const asCaller = ({ userId }) => ({ _id: userId, role: "Employee" });

// The day the screen is read on (Mon Dec 14, 2026), and the moments things happen at
// (Manila mornings)
const TODAY = "2026-12-14";
const at = (key) => new Date(`${key}T02:00:00.000Z`);
const DEC_10 = at("2026-12-10");
const DEC_11 = at("2026-12-11");
const DEC_12 = at("2026-12-12");
const DEC_14 = at("2026-12-14");

// The worked examples' employees (brief section 4)
const JOBS = new Map([
  [angelica, { basicPay: 22000, startDate: day("2025-09-01") }],
  [carlo, { basicPay: 24000, startDate: day("2026-08-03") }],
  [
    liza,
    {
      basicPay: 18000,
      startDate: day("2026-06-01"),
      resignationDate: day("2026-10-16"),
    },
  ],
  [pia, { basicPay: 0, payNotSet: true, startDate: day("2026-08-03") }],
]);
const employeeOf = (who) => ({
  userId: who.userId,
  name: who.name,
  employeeId: {
    [angelica.name]: "AC-008",
    [carlo.name]: "AC-012",
    [liza.name]: "AC-013",
  }[who.name],
  role: "Employee",
  status: who === liza ? "Resigned" : "Active",
  job: {
    department: who.department,
    position: who.position,
    basicPay: 30000,
    startDate: day("2025-01-06"),
    ...JOBS.get(who),
  },
});
const contextFor = (who, extra = {}) => ({
  employee: employeeOf(who),
  history: [],
  dropdown: DROPDOWN,
  people: PEOPLE,
  senders: [RHEA],
  todayKey: TODAY,
  now: DEC_14,
  ...extra,
});

const change = (amount, effectiveFrom) => ({
  amount,
  effectiveFrom,
  reason: "HANDTEST C4 annual review",
});
const EXAMPLE_A = change(24000, "2026-10-11");
const EXAMPLE_B = change(26000, "2026-12-21");
const EXAMPLE_C = change(19200, "2026-10-12");

// A request as it stands after being sent by Rhea
const sent = (context, body) => {
  const result = sendRequest(RHEA, body, context);
  expect(result.error).toBeUndefined();
  return { _id: id(), ...result.fields };
};
// The request after an action that must have passed
const after = (request, result) => {
  expect(result.error).toBeUndefined();
  return { ...request, ...result.fields };
};
const approve = (request, who, context) =>
  after(request, approveRequest(request, asCaller(who), {}, context));

// Names as the approvers' list gives them: employees only, never an Admin account's
const NAMES = new Map(PEOPLE.map((one) => [String(one.userId), one.name]));
const employeeNames = (userId) => NAMES.get(String(userId)) ?? null;

// GET /api/pay-changes/approvals, one request, as `viewer` sees it
const viewFor = (request, context, viewer) =>
  asJson(
    requestView(request, context, {
      nameOf: employeeNames,
      caller: viewer.role ? viewer : asCaller(viewer),
      withThirteenth: true,
    }),
  );

const texts = (request, options) =>
  payTrail(request, { today: TODAY, ...options }).map((step) => step.text);
const states = (request, options) =>
  payTrail(request, { today: TODAY, ...options }).map((step) => step.state);

// The examples as the hand test sets them up: Angelica sent Dec 14 and Carlo Dec 12,
// both at the HR head; Liza sent Dec 10, approved by Maricel on Dec 11, at the Vice
// President
const angelicaCtx = contextFor(angelica);
const carloCtx = contextFor(carlo, { now: DEC_12 });
const lizaCtx = contextFor(liza, { now: DEC_10 });
const angelicaSent = () => sent(angelicaCtx, EXAMPLE_A);
const carloSent = () => sent(carloCtx, EXAMPLE_B);
const lizaAtVp = () =>
  approve(sent(lizaCtx, EXAMPLE_C), maricel, contextFor(liza, { now: DEC_11 }));

describe("S1: the Pay changes tab shows only with decidesPay", () => {
  test("only a decidesPay of true shows it; missing (the badge read failed) does not", () => {
    expect(showsPayTab({ approves: true, decidesPay: true })).toBe(true);
    expect(showsPayTab({ approves: true, decidesPay: false })).toBe(false);
    expect(showsPayTab({ approves: true })).toBe(false);
    expect(showsPayTab({ decidesPay: "true" })).toBe(false);
    expect(showsPayTab(null)).toBe(false);
    expect(showsPayTab(undefined)).toBe(false);
    // The main account always has it, though its decidesPay stays false (Super Admin
    // brief, SA2); an Admin account never
    expect(showsPayTab({ role: "Super Admin", approves: true, decidesPay: false })).toBe(
      true,
    );
    expect(showsPayTab({ role: "Admin", approves: false, decidesPay: false })).toBe(false);
  });

  test("the third tab, after Leave and Overtime; the filing tabs are as they were", () => {
    expect(PAY_TAB).toEqual({ key: "pay", label: "Pay changes" });
    expect(APPROVAL_TABS.map((tab) => tab.key)).toEqual(["leave", "overtime"]);
  });

  test("the page adds the tab and loads the pay lists only with the flag, and opens on Leave", () => {
    const page = fs.readFileSync(
      path.join(__dirname, "../../frontend/src/pages/UserPage/Approvals.jsx"),
      "utf8",
    );
    expect(page).toContain("const decidesPay = showsPayTab(userData);");
    expect(page).toContain(
      "const tabs = decidesPay ? [...APPROVAL_TABS, PAY_TAB] : APPROVAL_TABS;",
    );
    expect(page).toContain("if (approves && decidesPay) loadPayChanges();");
    expect(page).toContain("useState(APPROVAL_TABS[0].key)");
    // The lists' addresses come from payApprovalsUrls (view=all for the main account,
    // Super Admin brief SA2)
    expect(page).toContain("const payUrls = payApprovalsUrls(userData);");
    expect(page).toContain("API.get(payUrls.toDecide),");
    expect(page).toContain("API.get(payUrls.decided),");
    expect(payApprovalsUrls({ role: "Employee", decidesPay: true })).toEqual({
      toDecide: "/api/pay-changes/approvals?view=pending",
      decided: "/api/pay-changes/approvals?view=decided",
    });
    // The in-page heading is gone; the top bar says "Approvals" (S11)
    expect(page).not.toMatch(/approvals-title|<h2/);
  });

  test("the global top bar patch and the heading's style are gone", () => {
    const css = fs.readFileSync(
      path.join(__dirname, "../../frontend/src/styles/UserCSS/Approvals.css"),
      "utf8",
    );
    expect(css).not.toContain(".user-header:only-child");
    expect(css).not.toContain(".approvals-title");
  });
});

describe("S2: the tab count", () => {
  test("Maricel: Angelica and Carlo wait on her, 2", () => {
    const pending = [
      viewFor(angelicaSent(), angelicaCtx, maricel),
      viewFor(carloSent(), carloCtx, maricel),
    ];
    expect(pending.map((one) => one.canDecide)).toEqual([true, true]);
    expect(payTabCount(pending)).toBe(2);
  });

  test("Celia: Angelica after Maricel's approval, and Liza, 2", () => {
    const angelicaAtVp = approve(angelicaSent(), maricel, angelicaCtx);
    const pending = [
      viewFor(angelicaAtVp, angelicaCtx, celia),
      viewFor(lizaAtVp(), lizaCtx, celia),
    ];
    expect(payTabCount(pending)).toBe(2);
  });

  test("a request waiting on the caller that they can't decide is not counted", () => {
    // Rhea is linked to Maricel's employee record now (the links changed since the send)
    const linked = { ...angelicaCtx, senders: [{ ...RHEA, linkedEmployeeId: maricel.userId }] };
    const cannot = viewFor(angelicaSent(), linked, maricel);
    expect(cannot.canDecide).toBe(false);
    expect(payTabCount([cannot, viewFor(carloSent(), carloCtx, maricel)])).toBe(1);
    expect(payTabCount([])).toBe(0);
    expect(payTabCount(undefined)).toBe(0);
  });
});

describe("S3: the two lists, newest first", () => {
  test("To decide is the pending reply, Decided the decided reply, each newest first", () => {
    const a = viewFor(angelicaSent(), angelicaCtx, maricel);
    const c = viewFor(carloSent(), carloCtx, maricel);
    const l = viewFor(lizaAtVp(), lizaCtx, maricel);
    const lists = payLists({ pending: [c, a], decided: [l] });
    expect(lists.toDecide.map(employeeLine)).toEqual([
      "Angelica Ramos (AC-008)",
      "Carlo Mercado (AC-012)",
    ]);
    expect(lists.decided.map(employeeLine)).toEqual(["Liza Fernandez (AC-013)"]);
    expect(newestFirst([l, c, a]).map((one) => one.employee.name)).toEqual([
      "Angelica Ramos",
      "Carlo Mercado",
      "Liza Fernandez",
    ]);
    expect(payLists({})).toEqual({ toDecide: [], decided: [] });
  });
});

describe("S4 to S6: the card's lines (the brief's worked examples)", () => {
  test("example A, Angelica, as Maricel sees it: the card of section 4, line by line", () => {
    const view = viewFor(angelicaSent(), angelicaCtx, maricel);
    expect(employeeLine(view)).toBe("Angelica Ramos (AC-008)");
    expect(jobLine(view)).toBe("HR · HR Staff");
    expect(statusText(view)).toBe("Pending");
    expect(payCardLines(view, TODAY).map((line) => line.text)).toEqual([
      "₱22,000.00 → ₱24,000.00 (+9.09%)",
      "From Oct 11, 2026",
      "Reason: HANDTEST C4 annual review",
      "13th month 2026: ₱22,000.00 → ₱22,446.97",
      "Sent Dec 14",
    ]);
    expect(texts(view, { you: true })).toEqual([
      "Waiting: you",
      "Vice President",
      "President",
    ]);
  });

  test("example B, Carlo: +8.33%, Dec 21, 9,909.09 → 9,977.27", () => {
    const view = viewFor(carloSent(), carloCtx, maricel);
    expect(amountLine(view)).toBe("₱24,000.00 → ₱26,000.00 (+8.33%)");
    expect(dateLine(view)).toBe("From Dec 21, 2026");
    expect(thirteenthLine(view)).toBe("13th month 2026: ₱9,909.09 → ₱9,977.27");
    expect(sentLine(view, TODAY)).toBe("Sent Dec 12");
  });

  test("example C, Liza, resigned mid-cut-off: +6.67%, Oct 12, 6,875.00 → 6,900.00", () => {
    const view = viewFor(lizaAtVp(), lizaCtx, celia);
    expect(amountLine(view)).toBe("₱18,000.00 → ₱19,200.00 (+6.67%)");
    expect(dateLine(view)).toBe("From Oct 12, 2026");
    expect(thirteenthLine(view)).toBe("13th month 2026: ₱6,875.00 → ₱6,900.00");
  });

  test("S4: a decrease shows a minus sign; a first basic salary shows no old pay", () => {
    const lower = viewFor(sent(angelicaCtx, change(20000, "2026-10-11")), angelicaCtx, maricel);
    expect(amountLine(lower)).toBe("₱22,000.00 → ₱20,000.00 (-9.09%)");
    expect(percentText(-6.666)).toBe("-6.67%");
    expect(percentText(null)).toBe("");

    const piaCtx = contextFor(pia);
    const first = viewFor(
      sent(piaCtx, { amount: 20000, reason: "Hired" }),
      piaCtx,
      maricel,
    );
    expect(first.kind).toBe("First");
    expect(amountLine(first)).toBe("First basic pay: ₱20,000.00");
    expect(amountLine(first)).not.toMatch(/→|%/);
    expect(dateLine(first)).toBe("From Aug 3, 2026");
  });

  test("S5: with a later record on file, From ... until the day before it", () => {
    const history = [
      { amount: 22000, effectiveFrom: day("2025-09-01"), source: "Baseline" },
      { amount: 25000, effectiveFrom: day("2027-01-01"), source: "Approved" },
    ];
    const context = { ...angelicaCtx, history };
    const view = viewFor(sent(context, EXAMPLE_A), context, maricel);
    expect(view.payUntil).toBe("2026-12-31");
    expect(dateLine(view)).toBe("From Oct 11, 2026 until Dec 31, 2026");
    // 2026 still comes to 22,446.97 (example D of payChange.test.js)
    expect(thirteenthLine(view)).toBe("13th month 2026: ₱22,000.00 → ₱22,446.97");
  });

  test("S6: no 13th month line once the request is closed, or when the server sent none", () => {
    const atVp = lizaAtVp();
    const rejected = after(
      atVp,
      rejectRequest(atVp, asCaller(celia), { reason: "Not now" }, lizaCtx),
    );
    const view = viewFor(rejected, lizaCtx, celia);
    expect(view.open).toBe(false);
    expect(thirteenthLine(view)).toBe("");
    expect(payCardLines(view, TODAY).map((line) => line.key)).toEqual([
      "amount",
      "date",
      "reason",
      "sent",
    ]);
    expect(
      thirteenthLine({ ...viewFor(angelicaSent(), angelicaCtx, maricel), thirteenthMonth: null }),
    ).toBe("");
  });

  test("the warnings of an open request go to the yellow box", () => {
    const big = viewFor(sent(angelicaCtx, change(40000, "2026-10-11")), angelicaCtx, maricel);
    expect(warningLines(big)).toEqual([MESSAGES.largeChange]);
    expect(warningLines(viewFor(angelicaSent(), angelicaCtx, maricel))).toEqual([]);
  });

  test("the requester is never named (decided n), even when the reply carries a name", () => {
    const named = asJson(
      requestView(angelicaSent(), angelicaCtx, {
        forAdmin: true,
        nameOf: (userId) =>
          String(userId) === String(RHEA._id) ? "Rhea Admin" : employeeNames(userId),
        caller: asCaller(maricel),
        withThirteenth: true,
      }),
    );
    expect(named.requestedByName).toBe("Rhea Admin");
    const shown = [
      employeeLine(named),
      jobLine(named),
      ...payCardLines(named, TODAY).map((line) => line.text),
      ...texts(named, { you: true }),
      JSON.stringify(payWindow(PAY_ACTIONS.APPROVE, named)),
    ].join("\n");
    expect(shown).not.toContain("Rhea");
    expect(sentLine(named, TODAY)).toBe("Sent Dec 14");
  });
});

describe("S7: the step trail", () => {
  test("Liza, decided by Maricel on Dec 11: ✓ Maricel Santos › Waiting: Celia Navarro › President", () => {
    const view = viewFor(lizaAtVp(), lizaCtx, maricel);
    const trail = payTrail(view, { today: TODAY });
    expect(trail.map((step) => step.text)).toEqual([
      "✓ Maricel Santos",
      "Waiting: Celia Navarro",
      "President",
    ]);
    expect(trail.map((step) => step.state)).toEqual(["approved", "waiting", "later"]);
    expect(trail.map((step) => step.place)).toEqual([1, 2, 3]);
    expect(trail.map((step) => step.title)).toEqual(["Approved Dec 11", undefined, undefined]);
    // For Celia it waits on her
    expect(texts(viewFor(lizaAtVp(), lizaCtx, celia), { you: true })).toEqual([
      "✓ Maricel Santos",
      "Waiting: you",
      "President",
    ]);
  });

  test("rejected: ✓ Maricel Santos › ✗ Celia Navarro, the later steps left out", () => {
    const atVp = lizaAtVp();
    const onDec14 = contextFor(liza);
    const rejected = after(
      atVp,
      rejectRequest(atVp, asCaller(celia), { reason: "Not now" }, onDec14),
    );
    const view = viewFor(rejected, onDec14, celia);
    expect(statusText(view)).toBe("Rejected");
    expect(texts(view)).toEqual(["✓ Maricel Santos", "✗ Celia Navarro"]);
    expect(states(view)).toEqual(["approved", "disapproved"]);
    expect(payTrail(view, { today: TODAY })[1].title).toBe("Rejected Dec 14");
  });

  test("returned: ↩ Maricel Santos, and Returned with changes", () => {
    const stored = carloSent();
    const returned = after(
      stored,
      returnRequest(
        stored,
        asCaller(maricel),
        { amount: 25500, note: "Half now" },
        carloCtx,
      ),
    );
    const view = viewFor(returned, carloCtx, maricel);
    expect(view.status).toBe("Returned");
    expect(statusText(view)).toBe("Returned with changes");
    expect(payTrail(view, { today: TODAY })).toEqual([
      { place: 1, state: "returned", text: "↩ Maricel Santos", title: "Returned Dec 12" },
    ]);
  });

  test("sent again after a return: one round line, and the current round's trail only (decided l)", () => {
    const stored = angelicaSent();
    const returned = after(
      stored,
      returnRequest(
        stored,
        asCaller(maricel),
        { amount: 23500, note: "After the evaluation" },
        angelicaCtx,
      ),
    );
    const round2 = after(returned, acceptChanges(returned, RHEA, angelicaCtx));
    const view = viewFor(round2, angelicaCtx, maricel);
    expect(view.round).toBe(2);
    expect(roundLine(view)).toBe("Sent again after changes (round 2)");
    expect(payCardLines(view, TODAY).at(-1)).toEqual({
      key: "round",
      text: "Sent again after changes (round 2)",
    });
    expect(texts(view, { you: true })).toEqual([
      "Waiting: you",
      "Vice President",
      "President",
    ]);
    expect(roundLine(viewFor(angelicaSent(), angelicaCtx, maricel))).toBe("");
  });

  test("the HR head's own pay: the skipped step is left out, places kept", () => {
    const own = contextFor(maricel);
    const view = viewFor(sent(own, change(40000, "2026-11-01")), own, celia);
    const trail = payTrail(view, { you: true, today: TODAY });
    expect(trail.map((step) => step.text)).toEqual(["Waiting: you", "President"]);
    expect(trail.map((step) => step.place)).toEqual([2, 3]);
  });

  test("with no HR head, the waiting step reads Waiting: the HR head", () => {
    const stored = angelicaSent();
    const noHead = {
      ...angelicaCtx,
      dropdown: { ...DROPDOWN, departmentHeads: { Procurement: arnel.userId } },
    };
    const view = viewFor(stored, noHead, celia);
    expect(view.waiting.holders).toEqual([]);
    expect(texts(view)).toEqual(["Waiting: the HR head", "Vice President", "President"]);
  });

  test("the President's own change: the main account's step reads Main account", () => {
    const own = contextFor(gregorio);
    const stored = sent(own, change(90000, "2026-11-01"));
    expect(texts(viewFor(stored, own, MAIN))).toEqual(["Waiting: Main account"]);
    const approved = after(stored, approveRequest(stored, MAIN, {}, own));
    expect(texts(viewFor(approved, own, MAIN))).toEqual(["✓ Main account"]);
  });
});

describe("S8: the buttons, or why not", () => {
  test("buttons only with canDecide; a request waiting on the caller otherwise says why", () => {
    const can = viewFor(angelicaSent(), angelicaCtx, maricel);
    expect(payCardActions(can, { waitsOnYou: true })).toEqual({ buttons: true, reason: "" });

    const linked = { ...angelicaCtx, senders: [{ ...RHEA, linkedEmployeeId: maricel.userId }] };
    const cannot = viewFor(angelicaSent(), linked, maricel);
    expect(payCardActions(cannot, { waitsOnYou: true })).toEqual({
      buttons: false,
      reason: "You can't decide a pay change sent from your Admin account.",
    });
  });

  test("a card in Decided has neither", () => {
    const moved = viewFor(lizaAtVp(), lizaCtx, maricel);
    expect(moved.canDecide).toBe(false);
    expect(payCardActions(moved)).toEqual({ buttons: false, reason: "" });
  });
});

describe("S9: what each decision sends", () => {
  test("Approve: the round and step the card showed, no note (decided f)", () => {
    const view = viewFor(lizaAtVp(), lizaCtx, celia);
    expect(decideBody(PAY_ACTIONS.APPROVE, view, { note: "ignored" })).toEqual({
      round: 1,
      step: 2,
    });
    expect(decideUrl(PAY_ACTIONS.APPROVE, view)).toBe(
      `/api/pay-changes/${view._id}/approve`,
    );
  });

  test("Reject: the trimmed reason; the button waits for one", () => {
    const view = viewFor(lizaAtVp(), lizaCtx, celia);
    expect(decideBody(PAY_ACTIONS.REJECT, view, { reason: "  Not this year  " })).toEqual({
      reason: "Not this year",
      round: 1,
      step: 2,
    });
    expect(canConfirm(PAY_ACTIONS.REJECT, { reason: "" })).toBe(false);
    expect(canConfirm(PAY_ACTIONS.REJECT, { reason: "   " })).toBe(false);
    expect(canConfirm(PAY_ACTIONS.REJECT, { reason: "x" })).toBe(true);
    expect(canConfirm(PAY_ACTIONS.APPROVE)).toBe(true);
    expect(MAX_PAY_TEXT).toBe(MAX_REASON);
  });

  test("Change and return: the note, plus only the figures that changed", () => {
    const stored = carloSent();
    const view = viewFor(stored, carloCtx, maricel);
    const start = returnFormStart(view);
    expect(start).toEqual({ amount: "26,000.00", effectiveFrom: "2026-12-21", note: "" });
    expect(canConfirm(PAY_ACTIONS.RETURN, start)).toBe(false);

    // Only a note: the server says to change something (the hand test's step 6)
    const noteOnly = decideBody(PAY_ACTIONS.RETURN, view, { ...start, note: " Half now " });
    expect(noteOnly).toEqual({ note: "Half now", round: 1, step: 1 });
    expect(returnRequest(stored, asCaller(maricel), noteOnly, carloCtx)).toEqual({
      status: 400,
      error: "Change the amount or the effectivity date, or approve it as sent.",
    });

    // The amount changed to 25,500: sent as a number, and the server takes it
    const lower = decideBody(PAY_ACTIONS.RETURN, view, {
      ...start,
      amount: "25,500",
      note: "Half now",
    });
    expect(lower).toEqual({ note: "Half now", amount: 25500, round: 1, step: 1 });
    expect(seenRefusal(stored, waitingStep(stored, carloCtx), lower)).toBeNull();
    expect(returnRequest(stored, asCaller(maricel), lower, carloCtx).error).toBeUndefined();

    // The date changed
    expect(
      decideBody(PAY_ACTIONS.RETURN, view, {
        ...start,
        effectiveFrom: "2027-01-01",
        note: "Next year",
      }),
    ).toEqual({ note: "Next year", effectiveFrom: "2027-01-01", round: 1, step: 1 });

    // Something that isn't a pay goes as typed, so the server's words say what is wrong
    const typo = decideBody(PAY_ACTIONS.RETURN, view, { ...start, amount: "25k", note: "x" });
    expect(typo.amount).toBe("25k");
    expect(returnRequest(stored, asCaller(maricel), typo, carloCtx).error).toBe(
      MESSAGES.amount,
    );
  });

  test("a first basic salary never sends a date (FP-A)", () => {
    const piaCtx = contextFor(pia);
    const stored = sent(piaCtx, { amount: 20000, reason: "Hired" });
    const view = viewFor(stored, piaCtx, maricel);
    const body = decideBody(PAY_ACTIONS.RETURN, view, {
      amount: "21000",
      effectiveFrom: "2026-09-01",
      note: "Start higher",
    });
    expect(body).toEqual({ note: "Start higher", amount: 21000, round: 1, step: 1 });
    expect(returnRequest(stored, asCaller(maricel), body, piaCtx).error).toBeUndefined();
  });
});

describe("S10: the decide window's lines", () => {
  test("Approve, Reject, Change and return for Angelica", () => {
    const view = viewFor(angelicaSent(), angelicaCtx, maricel);
    const figures = [
      "₱22,000.00 → ₱24,000.00 (+9.09%)",
      "From Oct 11, 2026",
      "13th month 2026: ₱22,000.00 → ₱22,446.97",
    ];
    expect(payWindow(PAY_ACTIONS.APPROVE, view)).toEqual({
      title: "Approve pay change",
      question: "Approve the pay change for Angelica Ramos?",
      lines: figures,
      confirm: "Approve",
      cancel: "Cancel",
      danger: false,
      firstDate: "",
    });
    expect(payWindow(PAY_ACTIONS.REJECT, view)).toEqual({
      title: "Reject pay change",
      question: "Reject the pay change for Angelica Ramos?",
      lines: figures,
      confirm: "Reject",
      cancel: "Cancel",
      danger: true,
      firstDate: "",
    });
    expect(payWindow(PAY_ACTIONS.RETURN, view)).toEqual({
      title: "Change and return",
      question:
        "Change the pay change for Angelica Ramos and return it to the requester?",
      lines: figures,
      confirm: "Return to the requester",
      cancel: "Cancel",
      danger: false,
      firstDate: "",
    });
  });

  test("a first basic salary's date is shown, not editable", () => {
    const piaCtx = contextFor(pia);
    const view = viewFor(sent(piaCtx, { amount: 20000, reason: "Hired" }), piaCtx, maricel);
    expect(payWindow(PAY_ACTIONS.RETURN, view).firstDate).toBe(
      "Takes effect on the start date, Aug 3, 2026",
    );
    expect(payWindow(PAY_ACTIONS.APPROVE, view).firstDate).toBe("");
    expect(amountInput(20000)).toBe("20,000.00");
    expect(amountInput(null)).toBe("");
  });

  test("the message after a decision is the server's own", () => {
    expect(payDoneMessage({ message: "Approved. Sent to the Vice President." })).toBe(
      "Approved. Sent to the Vice President.",
    );
    expect(payDoneMessage({ message: "Pay change rejected." })).toBe(
      "Pay change rejected.",
    );
  });
});

describe("the words on screen (decided e and p)", () => {
  test("Reject, not Disapprove; the empty and failed-load texts", () => {
    expect(PAY_TEXT).toMatchObject({
      tab: "Pay changes",
      emptyPending: "No pay change is waiting for you.",
      emptyDecided: "No pay change decided this year.",
      loadFailed: "Could not load the pay changes.",
      approve: "Approve",
      reject: "Reject",
      changeAndReturn: "Change and return",
      returnConfirm: "Return to the requester",
      newPay: "New basic pay",
      effectiveFrom: "Effectivity date",
      note: "Note",
    });
    expect(JSON.stringify(PAY_TEXT)).not.toMatch(/disapprove/i);
    expect(reasonLine({ reason: "  " })).toBe("");
  });
});

describe("S11: the top bar title", () => {
  test('the employee titles and the admin titles (for the main account) list "Approvals" on /approvals', () => {
    const header = fs.readFileSync(
      path.join(__dirname, "../../frontend/src/components/Header.jsx"),
      "utf8",
    );
    const employeeTitles = header.match(/const userMenuTitles = \[([\s\S]*?)\];/);
    expect(employeeTitles).not.toBeNull();
    expect(employeeTitles[1]).toMatch(/name: "Approvals",\s*path: "\/approvals",/);
    // The main account's Approvals (Super Admin brief, SA2), right after Filing
    const adminTitles = header.match(/const adminMenuTitles = \[([\s\S]*?)\];/);
    expect(adminTitles[1]).toMatch(
      /name: "Filing",\s*path: "\/admin-filing",\s*\},[\s\S]*?\{\s*name: "Approvals",\s*path: "\/approvals",\s*\},\s*\{\s*name: "Reports",/,
    );
  });
});

// ======== C5: the sender's side (rules R1 to R11) ========

// The sender's names: Rhea's account reads "Admin Demo" on admin screens (decided h)
const SENDER_NAMES = new Map([...NAMES, [String(RHEA._id), "Admin Demo"]]);
const senderNames = (userId) => SENDER_NAMES.get(String(userId)) ?? null;

// A request as the requester's side shows it (routes/payChanges.js requesterViews, with
// the 13th month tick)
const senderView = (request, context) =>
  asJson(
    requestView(request, context, {
      forAdmin: true,
      nameOf: senderNames,
      withThirteenth: true,
    }),
  );

// The card reply's `sendCheck`, from the same rules as the route's sendCheckFor
// (buildChain, stepHolders, N4); the route itself is proved in payChangeApi.test.js B1
const sendCheckOf = (context, sender = RHEA) => {
  const built = buildChain(context);
  if (built.error) return { steps: [], refusal: built.error };
  const steps = built.chain
    .filter(({ status }) => status !== "Skipped")
    .map(({ stage }) => ({ stage, holders: stepHolders(stage, context) }));
  const approves = steps.some(({ holders }) =>
    holders.some((holder) => serverOwnLinked(sender, holder.userId)),
  );
  if (approves) return { steps: [], refusal: MESSAGES.senderApproves };
  return {
    steps: steps.map(({ stage, holders }) => ({
      stage,
      label: STAGE_LABELS[stage],
      name: holders[0]?.name ?? null,
    })),
    refusal: null,
  };
};

// GET /api/pay-changes/employee/:userId as the route builds it
const cardFor = (context, requests = [], sender = RHEA) => {
  const views = requests.map((request) => senderView(request, context));
  const open = views.find((view) => view.open) ?? null;
  const { employee } = context;
  const kind = payKind(employee.job);
  return asJson({
    employee: {
      userId: String(employee.userId),
      name: employee.name,
      employeeId: employee.employeeId,
      status: employee.status,
    },
    kind,
    currentPay:
      kind === "First"
        ? null
        : currentPay(context.history, employee.job.basicPay, context.todayKey),
    history: historyView(context.history),
    open,
    requests: views,
    ...(open ? {} : { sendCheck: sendCheckOf(context, sender) }),
  });
};

const piaCtx = contextFor(pia);
const C5_REASON = "HANDTEST C5 annual review";
const form = (amount, effectiveFrom = "", reason = C5_REASON) => ({
  amount,
  effectiveFrom,
  reason,
});
const ON = { today: TODAY };

// Carlo's request returned by Maricel at 25,500 with a note (the hand test's step 8)
const carloReturned = () => {
  const stored = carloSent();
  return after(
    stored,
    returnRequest(
      stored,
      asCaller(maricel),
      { amount: 25500, note: "HANDTEST C5 budget cap" },
      carloCtx,
    ),
  );
};

describe("R1: who may change pay (canChangePay)", () => {
  const job = { basicPay: 22000 };
  const withTick = { _id: RHEA._id, role: "Admin", allowedPages: [PAY_CHANGES_TICK] };

  test("the main account, and an Admin with the Pay Changes tick", () => {
    expect(PAY_CHANGES_TICK).toBe("pay-changes");
    expect(canChangePay({ role: "Super Admin" }, angelica.userId, job)).toBe(true);
    expect(canChangePay(withTick, angelica.userId, job)).toBe(true);
    expect(seesPayCard(withTick, job)).toBe(true);
  });

  test("not without the tick, or before the ticks have loaded", () => {
    const noTick = { role: "Admin", allowedPages: ["employees", "thirteenth-month"] };
    expect(canChangePay(noTick, angelica.userId, job)).toBe(false);
    expect(seesPayCard(noTick, job)).toBe(false);
    expect(canChangePay({ role: "Admin" }, angelica.userId, job)).toBe(false);
    expect(canChangePay(null, angelica.userId, job)).toBe(false);
  });

  test("not when the pay is hidden (Restricted), card included", () => {
    const hidden = { basicPay: null, payHidden: true };
    expect(canChangePay(withTick, angelica.userId, hidden)).toBe(false);
    expect(seesPayCard(withTick, hidden)).toBe(false);
  });

  test("not on the Admin's own linked employee, whose card shows without buttons", () => {
    const linked = { ...withTick, linkedEmployeeId: String(angelica.userId) };
    expect(canChangePay(linked, String(angelica.userId), job)).toBe(false);
    expect(seesPayCard(linked, job)).toBe(true);
    expect(canChangePay(linked, String(carlo.userId), job)).toBe(true);
  });
});

describe("R2: the button and the window's title", () => {
  test("Set basic pay for a first basic salary, else Change basic pay", () => {
    expect(payTitle("First")).toBe("Set basic pay");
    expect(payTitle("Change")).toBe("Change basic pay");
    expect(payTitle(undefined)).toBe("Change basic pay");
  });

  test("the window's heading, current pay and dates", () => {
    const carloCard = cardFor(carloCtx);
    const lines = payFormLines(REQUEST_ACTIONS.SEND, carloCard, form(""), ON);
    expect(lines.title).toBe("Change basic pay: Carlo Mercado (AC-012)");
    expect(lines.currentPay).toBe("Current pay ₱24,000.00");
    expect(lines.firstDate).toBe("");
    expect(payFormLines(REQUEST_ACTIONS.RESEND, carloCard, form(""), ON).title).toBe(
      "Edit and resend: Carlo Mercado (AC-012)",
    );

    // A first basic salary: no picker, the start date shown (FP-A)
    const first = payFormLines(REQUEST_ACTIONS.SEND, cardFor(piaCtx), form("20000"), {
      ...ON,
      startKey: "2026-08-03T00:00:00.000Z",
    });
    expect(first.title).toBe("Set basic pay: Pia New");
    expect(first.currentPay).toBe("");
    expect(first.firstDate).toBe("Takes effect on the start date, Aug 3, 2026");
    expect(first.tag).toBe("");
    expect(REQUEST_TEXT.firstDateHint).toBe(
      "To change it, correct the start date in Edit employment.",
    );
  });

  test("the picker: start date to 6 months ahead (the server's limit), or the last working day", () => {
    expect(
      payDateRange({ startDate: "2025-09-01T00:00:00.000Z" }, "Active", TODAY),
    ).toEqual({ min: "2025-09-01", max: addMonthsKey(TODAY, 6) });
    expect(addMonthsKey(TODAY, 6)).toBe("2027-06-14");
    expect(
      payDateRange(
        { startDate: day("2026-06-01"), resignationDate: day("2026-10-16") },
        "Resigned",
        TODAY,
      ),
    ).toEqual({ min: "2026-06-01", max: "2026-10-16" });
    // A month-end day rolls to the last day, as on the server
    expect(payDateRange({}, "Active", "2026-08-31").max).toBe(
      addMonthsKey("2026-08-31", 6),
    );
  });

  test("Send waits for the pay, the day (not for a first pay) and the reason", () => {
    const carloCard = cardFor(carloCtx);
    expect(canSendPay(REQUEST_ACTIONS.SEND, carloCard, form("", "", ""))).toBe(false);
    expect(canSendPay(REQUEST_ACTIONS.SEND, carloCard, form("26000", "", C5_REASON))).toBe(
      false,
    );
    expect(canSendPay(REQUEST_ACTIONS.SEND, carloCard, form("26000", "2026-12-21", " "))).toBe(
      false,
    );
    expect(canSendPay(REQUEST_ACTIONS.SEND, carloCard, form("26000", "2026-12-21"))).toBe(true);
    expect(canSendPay(REQUEST_ACTIONS.SEND, cardFor(piaCtx), form("20000"))).toBe(true);
  });
});

describe("R3: the tag", () => {
  test("Backdated before today, From today on today, Future after", () => {
    expect(dateTag("2026-10-11", TODAY)).toBe("Backdated");
    expect(dateTag("2026-12-13", TODAY)).toBe("Backdated");
    expect(dateTag(TODAY, TODAY)).toBe("From today");
    expect(dateTag("2026-12-21", TODAY)).toBe("Future");
    expect(dateTag("", TODAY)).toBe("");
    expect(dateTag("2026-02-30", TODAY)).toBe("");
    expect(
      payFormLines(REQUEST_ACTIONS.SEND, cardFor(angelicaCtx), form("24000", "2026-10-11"), ON)
        .tag,
    ).toBe("Backdated");
  });
});

describe("R4: the change against the pay in force on that day", () => {
  test("the worked examples: Angelica, Carlo, Liza", () => {
    expect(changeLine(cardFor(angelicaCtx), form("24000", "2026-10-11"))).toBe(
      "₱22,000.00 → ₱24,000.00 (+₱2,000.00, +9.09%)",
    );
    expect(changeLine(cardFor(carloCtx), form("26,000.00", "2026-12-21"))).toBe(
      "₱24,000.00 → ₱26,000.00 (+₱2,000.00, +8.33%)",
    );
    expect(changeLine(cardFor(carloCtx), form("25500", "2026-12-21"))).toBe(
      "₱24,000.00 → ₱25,500.00 (+₱1,500.00, +6.25%)",
    );
    expect(changeLine(cardFor(lizaCtx), form("19200", "2026-10-12"))).toBe(
      "₱18,000.00 → ₱19,200.00 (+₱1,200.00, +6.67%)",
    );
    expect(changeLine(cardFor(angelicaCtx), form("20000", "2026-10-11"))).toBe(
      "₱22,000.00 → ₱20,000.00 (-₱2,000.00, -9.09%)",
    );
  });

  test("with history, the pay in force on the day picked, as the server reads it", () => {
    const history = [
      { amount: 22000, effectiveFrom: day("2025-09-01"), source: "Baseline" },
      { amount: 25000, effectiveFrom: day("2027-01-01"), source: "Approved" },
    ];
    const context = { ...angelicaCtx, history };
    const card = cardFor(context);
    for (const [dayKey, amount] of [
      ["2025-09-01", 23000],
      ["2026-10-11", 24000],
      ["2027-01-01", 24000],
      ["2027-02-01", 24000],
    ]) {
      const server = checkPayChangeRequest(change(amount, dayKey), context);
      expect(server.error).toBeUndefined();
      expect(payInForceOn(card, dayKey)).toBe(server.previousAmount);
    }
    expect(changeLine(card, form("24000", "2027-02-01"))).toBe(
      "₱25,000.00 → ₱24,000.00 (-₱1,000.00, -4.00%)",
    );
  });

  test("a first pay shows the amount only; nothing until the figures are in", () => {
    expect(changeLine(cardFor(piaCtx), form("20000"))).toBe("First basic pay: ₱20,000.00");
    expect(changeLine(cardFor(piaCtx), form("20000"))).not.toMatch(/→|%/);
    expect(changeLine(cardFor(angelicaCtx), form("", "2026-10-11"))).toBe("");
    expect(changeLine(cardFor(angelicaCtx), form("24000", ""))).toBe("");
    expect(changeLine(cardFor(angelicaCtx), form("24k", "2026-10-11"))).toBe("");
  });
});

describe("R5: the warnings before sending, the server's warningsFor", () => {
  test("the same texts on the same figures", () => {
    const cases = [
      [angelicaCtx, change(40000, "2026-10-11"), [MESSAGES.largeChange]],
      [angelicaCtx, change(24000, "2025-12-01"), [MESSAGES.earlierYear("2025")]],
      [
        angelicaCtx,
        change(40000, "2025-12-01"),
        [MESSAGES.largeChange, MESSAGES.earlierYear("2025")],
      ],
      // Exactly 50% is not more than 50%
      [angelicaCtx, change(33000, "2026-10-11"), []],
      [angelicaCtx, change(24000, "2026-10-11"), []],
      [carloCtx, change(10000, "2026-12-21"), [MESSAGES.largeChange]],
    ];
    for (const [context, body, expected] of cases) {
      const server = checkPayChangeRequest(body, context);
      expect(server.error).toBeUndefined();
      expect(server.warnings).toEqual(expected);
      const shown = sendWarnings(
        cardFor(context),
        form(String(body.amount), body.effectiveFrom),
        ON,
      );
      expect(shown).toEqual(server.warnings);
    }
    expect(PAY_WARNINGS.largeChange).toBe(MESSAGES.largeChange);
    expect(PAY_WARNINGS.earlierYear("2025")).toBe(MESSAGES.earlierYear("2025"));
  });

  test("a first pay counts from the start date (FP-A); nothing before the figures are in", () => {
    const server = checkPayChangeRequest({ amount: 20000, reason: "Hired" }, piaCtx);
    expect(server.warnings).toEqual([]);
    expect(
      sendWarnings(cardFor(piaCtx), form("20000"), { ...ON, startKey: "2026-08-03" }),
    ).toEqual(server.warnings);
    expect(sendWarnings(cardFor(angelicaCtx), form("", "2025-12-01"), ON)).toEqual([]);
  });
});

describe("R6: the approvals line from sendCheck", () => {
  test("the four shapes of choice c", () => {
    expect(approvalsLine(sendCheckOf(angelicaCtx))).toBe(
      "Approvals: Maricel Santos (HR head), then Celia Navarro (Vice President), then Gregorio Esguerra (President)",
    );
    expect(approvalsLine(sendCheckOf(contextFor(maricel)))).toBe(
      "Approvals: Celia Navarro (Vice President), then Gregorio Esguerra (President)",
    );
    expect(approvalsLine(sendCheckOf(contextFor(celia)))).toBe(
      "Approvals: Gregorio Esguerra (President)",
    );
    expect(approvalsLine(sendCheckOf(contextFor(gregorio)))).toBe(
      "Approvals: the main account",
    );
  });

  test("with a refusal: no line, the server's words in red, and Send greyed", () => {
    const noHead = {
      ...angelicaCtx,
      dropdown: { ...DROPDOWN, departmentHeads: { Procurement: arnel.userId } },
    };
    const card = cardFor(noHead);
    expect(approvalsLine(card.sendCheck)).toBe("");
    expect(sendRefusal(card.sendCheck)).toBe(
      "No one can approve this change: the HR department has no head.",
    );
    const filled = form("24000", "2026-10-11");
    expect(canSendPay(REQUEST_ACTIONS.SEND, card, filled)).toBe(false);
    expect(payFormLines(REQUEST_ACTIONS.SEND, card, filled, ON).refusal).toBe(
      MESSAGES.noHrHead,
    );

    // N4: an Admin linked to Maricel's employee record
    const linked = { ...RHEA, linkedEmployeeId: maricel.userId };
    const n4 = cardFor(angelicaCtx, [], linked);
    expect(sendRefusal(n4.sendCheck)).toBe(
      "Your linked employee approves this change. Another Admin or the main account must send it.",
    );
    expect(sendRequest(linked, EXAMPLE_A, angelicaCtx).error).toBe(sendRefusal(n4.sendCheck));
    expect(canSendPay(REQUEST_ACTIONS.SEND, n4, filled)).toBe(false);

    // Without a refusal Send can go
    expect(sendRefusal(cardFor(angelicaCtx).sendCheck)).toBe("");
    expect(canSendPay(REQUEST_ACTIONS.SEND, cardFor(angelicaCtx), filled)).toBe(true);
  });

  test("no sendCheck while a request is open, and none for Edit and resend", () => {
    const card = cardFor(carloCtx, [carloReturned()]);
    expect(card).not.toHaveProperty("sendCheck");
    expect(approvalsLine(card.sendCheck)).toBe("");
    const lines = payFormLines(
      REQUEST_ACTIONS.RESEND,
      card,
      payFormStart(REQUEST_ACTIONS.RESEND, card.open),
      ON,
    );
    expect(lines.approvals).toBe("");
    expect(lines.refusal).toBe("");
  });
});

describe("R7: what each action sends", () => {
  test("Send: { userId, amount, effectiveFrom, reason }, trimmed; the server takes it", () => {
    const card = cardFor(angelicaCtx);
    const body = sendBody(card, form(" 24,000 ", "2026-10-11", `  ${C5_REASON}  `));
    expect(body).toEqual({
      userId: String(angelica.userId),
      amount: 24000,
      effectiveFrom: "2026-10-11",
      reason: C5_REASON,
    });
    expect(sendRequest(RHEA, body, angelicaCtx).error).toBeUndefined();
    expect(requestUrl(REQUEST_ACTIONS.SEND)).toBe("/api/pay-changes");
  });

  test("a first pay sends no effectivity date (FP-A)", () => {
    const body = sendBody(cardFor(piaCtx), form("22000", "2026-09-01"));
    expect(body).toEqual({ userId: String(pia.userId), amount: 22000, reason: C5_REASON });
    expect(sendRequest(RHEA, body, piaCtx).error).toBeUndefined();
  });

  test("Edit and resend: opens with the returned figures; always the amount and date, the reason only if changed, and the round", () => {
    const stored = carloReturned();
    const view = senderView(stored, carloCtx);
    const start = payFormStart(REQUEST_ACTIONS.RESEND, view);
    expect(start).toEqual({
      amount: "25,500.00",
      effectiveFrom: "2026-12-21",
      reason: "HANDTEST C4 annual review",
    });
    expect(payFormStart(REQUEST_ACTIONS.SEND, view)).toEqual(form("", "", ""));

    const same = resendBody(view, start);
    expect(same).toEqual({ amount: 25500, effectiveFrom: "2026-12-21", round: 1 });
    expect(resendRequest(stored, RHEA, same, carloCtx).error).toBeUndefined();

    const edited = resendBody(view, { ...start, amount: "25,600", reason: " Budget " });
    expect(edited).toEqual({
      amount: 25600,
      effectiveFrom: "2026-12-21",
      reason: "Budget",
      round: 1,
    });
    expect(resendRequest(stored, RHEA, edited, carloCtx).error).toBeUndefined();
    expect(seenRefusal(stored, null, edited, { required: false })).toBeNull();
    expect(requestUrl(REQUEST_ACTIONS.RESEND, view)).toBe(
      `/api/pay-changes/${view._id}/resend`,
    );
  });

  test("Accept, Decline and Cancel: the round, and the note or reason only if typed", () => {
    const stored = carloReturned();
    const view = senderView(stored, carloCtx);
    expect(answerBody(REQUEST_ACTIONS.ACCEPT, view, "ignored")).toEqual({ round: 1 });
    expect(answerBody(REQUEST_ACTIONS.DECLINE, view, "   ")).toEqual({ round: 1 });
    expect(answerBody(REQUEST_ACTIONS.DECLINE, view, " Too low ")).toEqual({
      note: "Too low",
      round: 1,
    });
    expect(answerBody(REQUEST_ACTIONS.CANCEL, view, "")).toEqual({ round: 1 });
    expect(answerBody(REQUEST_ACTIONS.CANCEL, view, "Sent by mistake")).toEqual({
      reason: "Sent by mistake",
      round: 1,
    });
    expect(acceptChanges(stored, RHEA, carloCtx).error).toBeUndefined();
    expect(
      declineChanges(stored, RHEA, answerBody(REQUEST_ACTIONS.DECLINE, view, "x"), carloCtx)
        .error,
    ).toBeUndefined();
    expect(
      cancelRequest(stored, RHEA, answerBody(REQUEST_ACTIONS.CANCEL, view, "x"), carloCtx)
        .error,
    ).toBeUndefined();
    expect(
      [REQUEST_ACTIONS.ACCEPT, REQUEST_ACTIONS.DECLINE, REQUEST_ACTIONS.CANCEL].map((action) =>
        requestUrl(action, view),
      ),
    ).toEqual([
      `/api/pay-changes/${view._id}/accept-changes`,
      `/api/pay-changes/${view._id}/decline-changes`,
      `/api/pay-changes/${view._id}/cancel`,
    ]);
  });

  test("the done window: the server's message, then the warnings", () => {
    expect(
      requestDoneMessage({
        message: "Pay change sent for approval.",
        warnings: [MESSAGES.largeChange],
      }),
    ).toBe("Pay change sent for approval. The change is more than 50%.");
    expect(requestDoneMessage({ message: "Pay change sent for approval again." })).toBe(
      "Pay change sent for approval again.",
    );
  });
});

describe("R8: the returned line, on both sides", () => {
  test("Returned by Maricel Santos (HR head) with ₱25,500.00 from Dec 21, 2026. Note: ...", () => {
    const stored = carloReturned();
    const line =
      "Returned by Maricel Santos (HR head) with ₱25,500.00 from Dec 21, 2026. Note: HANDTEST C5 budget cap";
    expect(returnedLine(senderView(stored, carloCtx))).toBe(line);

    // The approver's Decided card (decision 2(a)), through payCardLines
    const approverCard = viewFor(stored, carloCtx, maricel);
    expect(payCardLines(approverCard, TODAY).at(-1)).toEqual({ key: "returned", text: line });
    expect(payCardLines(approverCard, TODAY).map((one) => one.text).join("\n")).not.toContain(
      "Admin Demo",
    );
  });

  test("only while the current round is returned", () => {
    const stored = carloReturned();
    const round2 = after(stored, acceptChanges(stored, RHEA, carloCtx));
    expect(returnedLine(senderView(round2, carloCtx))).toBe("");
    expect(payCardLines(viewFor(round2, carloCtx, maricel), TODAY).at(-1).key).toBe("round");
    expect(returnedLine(senderView(carloSent(), carloCtx))).toBe("");
  });

  test("the Accept, Decline and Cancel windows' words (choice h)", () => {
    const view = senderView(carloReturned(), carloCtx);
    expect(answerWindow(REQUEST_ACTIONS.ACCEPT, view)).toMatchObject({
      question:
        "Send it for approval again with ₱25,500.00 from Dec 21, 2026? It starts again at the HR head.",
      confirm: "Accept changes",
      field: "",
    });
    expect(answerWindow(REQUEST_ACTIONS.DECLINE, view)).toMatchObject({
      question: "Decline the changes? The request is cancelled.",
      field: "Note",
      danger: true,
    });
    expect(answerWindow(REQUEST_ACTIONS.CANCEL, view)).toMatchObject({
      question: "Cancel this pay change? Nothing changes in the pay.",
      confirm: "Cancel request",
      field: "Reason",
    });
  });

  test("the sender's card: the open request, its buttons, the history and earlier requests", () => {
    const card = cardFor(angelicaCtx, [angelicaSent()]);
    expect(card.open.status).toBe("Pending");
    expect(openRequestLines(card.open, TODAY).map((line) => line.text)).toEqual([
      "₱22,000.00 → ₱24,000.00 (+9.09%)",
      "From Oct 11, 2026 (Backdated)",
      "Reason: HANDTEST C4 annual review",
      "13th month 2026: ₱22,000.00 → ₱22,446.97",
      "Sent by Admin Demo on Dec 14",
    ]);
    expect(texts(card.open)).toEqual(["Waiting: Maricel Santos", "Vice President", "President"]);
    expect(cardActions(card, true)).toEqual([REQUEST_ACTIONS.CANCEL]);
    expect(cardActions(card, false)).toEqual([]);
    expect(cardActions(cardFor(angelicaCtx), true)).toEqual([REQUEST_ACTIONS.SEND]);
    expect(cardActions(cardFor(carloCtx, [carloReturned()]), true)).toEqual([
      REQUEST_ACTIONS.ACCEPT,
      REQUEST_ACTIONS.RESEND,
      REQUEST_ACTIONS.DECLINE,
    ]);

    const history = [
      { amount: 22000, effectiveFrom: day("2025-09-01"), source: "Baseline" },
      { amount: 24000, effectiveFrom: day("2026-10-11"), source: "Approved" },
    ];
    expect(historyLines(cardFor({ ...angelicaCtx, history }))).toEqual([
      "₱22,000.00 from Sep 1, 2025 until Oct 10, 2026 (starting pay)",
      "₱24,000.00 from Oct 11, 2026",
    ]);

    const stored = angelicaSent();
    const cancelled = after(stored, cancelRequest(stored, RHEA, {}, angelicaCtx));
    const closed = cardFor(angelicaCtx, [cancelled]);
    expect(closed.open).toBeNull();
    expect(earlierRequests(closed).map(earlierLine)).toEqual([
      "Cancelled · ₱22,000.00 → ₱24,000.00 (+9.09%) · From Oct 11, 2026",
    ]);
  });
});

describe("R9: Edit Employee's pay box and Department note", () => {
  const angelicaJob = { basicPay: 22000, department: "HR" };

  test("the pay as text; one status line while a request is open", () => {
    expect(editPayLine(angelicaJob, cardFor(angelicaCtx))).toBe("₱22,000.00");
    expect(editPayLine(angelicaJob, null)).toBe("₱22,000.00");

    const open = cardFor(angelicaCtx, [angelicaSent()]);
    expect(editPayLine({ ...angelicaJob, openPayChange: "Change" }, open)).toBe(
      "₱22,000.00. Pay change open: waiting for Maricel Santos (HR head).",
    );
    expect(editPayLine({ basicPay: 24000, openPayChange: "Change" }, cardFor(carloCtx, [carloReturned()]))).toBe(
      "₱24,000.00. Returned with changes: answer it on the Basic pay card.",
    );
    // Without the card (no tick): from openPayChange alone
    expect(editPayLine({ ...angelicaJob, openPayChange: "Change" }, null)).toBe(
      "₱22,000.00. Pay change open.",
    );
    // A first basic salary waiting
    const piaOpen = cardFor(piaCtx, [sent(piaCtx, { amount: 22000, reason: "Hired" })]);
    expect(
      editPayLine({ basicPay: 0, payNotSet: true, openPayChange: "First" }, piaOpen),
    ).toBe("Not set. Pay change open: waiting for Maricel Santos (HR head).");
    // With no HR head now, the step in words
    const noHead = {
      ...angelicaCtx,
      dropdown: { ...DROPDOWN, departmentHeads: { Procurement: arnel.userId } },
    };
    expect(editPayLine(angelicaJob, cardFor(noHead, [angelicaSent()]))).toBe(
      "₱22,000.00. Pay change open: waiting for the HR head.",
    );
  });

  test("Department greyed with the server's lock message while open; the card wins once loaded", () => {
    const open = cardFor(angelicaCtx, [angelicaSent()]);
    const note = departmentNote({ ...angelicaJob, openPayChange: "Change" }, open, "Angelica Ramos");
    expect(note).toBe(
      "Angelica Ramos's department can't change while a pay change is open. Wait for it to be decided, or cancel it.",
    );
    expect(note).toBe(MESSAGES.departmentLocked("Angelica Ramos"));
    expect(note).toBe(
      lockRefusal({ name: "Angelica Ramos", hasOpenRequest: true }, { movedFrom: "HR" }).error,
    );
    expect(departmentNote({ ...angelicaJob, openPayChange: "Change" }, null, "Angelica Ramos")).toBe(
      note,
    );
    expect(departmentNote(angelicaJob, cardFor(angelicaCtx), "Angelica Ramos")).toBe("");
    // Cancelled meanwhile: the reloaded card says nothing is open
    expect(
      departmentNote({ ...angelicaJob, openPayChange: "Change" }, cardFor(angelicaCtx), "Angelica Ramos"),
    ).toBe("");
    expect(REQUEST_TEXT.needsTick).toBe("Changing basic pay needs the Pay Changes tick.");
  });
});

describe("R10: the Pay awaiting approval badge", () => {
  test("while a first basic salary is open, instead of Pay needs an update", () => {
    const rowena = { basicPay: null, payNotSet: true, openPayChange: "First" };
    expect(PAY_AWAITING_LABEL).toBe("Pay awaiting approval");
    expect(PAY_NOT_SET_LABEL).toBe("Pay needs an update");
    expect(isPayAwaiting(rowena)).toBe(true);
    expect(isPayNotSet(rowena)).toBe(false);

    const notSent = { basicPay: null, payNotSet: true };
    expect(isPayAwaiting(notSent)).toBe(false);
    expect(isPayNotSet(notSent)).toBe(true);

    // An ordinary open change gets no badge; hidden pay never shows one
    expect(isPayAwaiting({ basicPay: 22000, openPayChange: "Change" })).toBe(false);
    expect(isPayAwaiting({ payHidden: true, openPayChange: "First" })).toBe(false);
  });

  test("the Dashboard count and the filter leave them out; the profile badge is never on your own record", () => {
    const rows = [
      { basicPay: null, payNotSet: true, openPayChange: "First" },
      { basicPay: null, payNotSet: true },
      { basicPay: 22000 },
    ];
    expect(rows.filter(isPayNotSet)).toHaveLength(1);
    expect(rows.filter(isPayAwaiting)).toHaveLength(1);
    const rowena = rows[0];
    expect(showsPayAwaitingBadge(rowena, "owner", "viewer")).toBe(true);
    expect(showsPayAwaitingBadge(rowena, "owner", "owner")).toBe(false);
    expect(showsPayNotSetBadge(rowena, "owner", "viewer")).toBe(false);
  });

  test("the list and the profile place it", () => {
    const read = (file) =>
      fs.readFileSync(path.join(__dirname, "../../frontend/src", file), "utf8");
    expect(read("pages/AdminPage/Employees.jsx")).toContain(
      "isPayAwaiting(employee.jobDescription) && (",
    );
    expect(read("components/Profile/ProfileView.jsx")).toContain("<PayNotSetBadge awaiting />");
  });
});

describe("R11: Edit Employee sends no basic pay", () => {
  const read = (file) =>
    fs.readFileSync(path.join(__dirname, "../../frontend/src", file), "utf8");

  test("no basicPay in its form or its request, and the pay shown as text", () => {
    const modal = read("components/Modals/EditEmployee/EditEmployeeModal.jsx");
    expect(modal).not.toMatch(/basicPay\s*:/);
    expect(modal).not.toContain('name="basicPay"');
    expect(modal).not.toContain("isPayChanged");
    expect(modal).toContain("editPayLine(employee.jobDescription, payCard)");
    expect(modal).toContain('<p className="pay-text-box">{payLine}</p>');
  });

  test("the pay windows are inside the page: no browser pop-up", () => {
    for (const file of [
      "components/Modals/PayChange/PayChangeModal.jsx",
      "components/Profile/BasicPayCard.jsx",
    ]) {
      expect(read(file)).not.toMatch(/\b(alert|confirm|prompt)\(/);
    }
  });
});

// ======== C6: the Pay Changes page (rules P1 to P12) ========

// The rows are the requester's lists (GET /api/pay-changes?view=returned|open|decided,
// routes/payChanges.js requesterViews) and the main account's To approve list (GET
// /api/pay-changes/approvals?view=pending, approverView), built by the server's own
// requestView and passed through JSON. The figures are the brief's worked examples
// (section 4), with the real thirteenthMonth(). The routes are proved in
// payChangeApi.test.js (B3, B4 and the lists) and payChangeAccess.test.js (N1 to N4).
const { DECLINED_REASON, DELETED_REASON } = require("../utils/payChange");
const { toDateKey } = require("../utils/leaveCredits");

const readFrontend = (file) =>
  fs.readFileSync(path.join(__dirname, "../../frontend/src", file), "utf8");

// The hand test's day (Tue Dec 15, 2026): everything is sent and closed that morning
const C6_TODAY = "2026-12-15";
const DEC_15 = at(C6_TODAY);
const c6Change = (amount, effectiveFrom, reason) => ({
  amount,
  effectiveFrom,
  reason: `HANDTEST C6 ${reason}`,
});

// Names as the requester's lists give them: Rhea's account "Admin Demo", the main
// account "admin" (its username, choice u)
const C6_NAMES = new Map([...SENDER_NAMES, [String(MAIN._id), "admin"]]);
const c6Names = (userId) => C6_NAMES.get(String(userId)) ?? null;

// Who opens the page
const MAIN_USER = { _id: String(MAIN._id), role: "Super Admin" };
const DEMO_ADMIN = {
  _id: String(RHEA._id),
  role: "Admin",
  allowedPages: ["employees", "thirteenth-month", PAY_CHANGES_TICK],
};

// The examples' contexts on Dec 15; Gregorio (AC-001) at ₱150,000 since Jan 6, 2025
const c6Ctx = (who) => contextFor(who, { todayKey: C6_TODAY, now: DEC_15 });
const angelicaC6 = c6Ctx(angelica);
const carloC6 = c6Ctx(carlo);
const lizaC6 = c6Ctx(liza);
const gregorioC6 = (() => {
  const context = c6Ctx(gregorio);
  return {
    ...context,
    employee: {
      ...context.employee,
      employeeId: "AC-001",
      job: { ...context.employee.job, basicPay: 150000, startDate: day("2025-01-06") },
    },
  };
})();

const sentBy = (sender, context, body) => {
  const result = sendRequest(sender, body, context);
  expect(result.error).toBeUndefined();
  return { _id: id(), ...result.fields };
};

// A row of Returned to you, Open or Decided; `thirteenth` is the 13th month tick
const pageView = (request, context, { thirteenth = true } = {}) =>
  asJson(
    requestView(request, context, {
      forAdmin: true,
      nameOf: c6Names,
      withThirteenth: thirteenth,
    }),
  );

// A row of the main account's To approve
const toApproveView = (request, context) =>
  asJson(
    requestView(request, context, {
      forAdmin: true,
      nameOf: c6Names,
      caller: MAIN,
      withThirteenth: true,
    }),
  );

// GET /api/pay-changes/employee/:userId as the route answers now: the card, its
// employee with startDate and resignationDate as day keys or null (C6 choice k)
const pageCardFor = (context, requests = []) => {
  const card = cardFor(context, requests);
  const { job } = context.employee;
  return asJson({
    ...card,
    employee: {
      ...card.employee,
      startDate: toDateKey(job.startDate) || null,
      resignationDate: toDateKey(job.resignationDate) || null,
    },
  });
};

// The hand test's requests
const angelicaPendingC6 = () =>
  sentBy(RHEA, angelicaC6, c6Change(24000, "2026-10-11", "annual review"));
const returnedBy = (stored, context, amount, note) =>
  after(
    stored,
    returnRequest(stored, asCaller(maricel), { amount, note }, context),
  );
const carloReturnedC6 = () =>
  returnedBy(
    sentBy(RHEA, carloC6, c6Change(26000, "2026-12-21", "end of probation")),
    carloC6,
    25500,
    "HANDTEST C6 budget cap",
  );
const lizaReturnedC6 = () =>
  returnedBy(
    sentBy(RHEA, lizaC6, c6Change(19200, "2026-10-12", "salary review")),
    lizaC6,
    19000,
    "HANDTEST C6 cap",
  );
const gregorioPendingC6 = (sender = MAIN) =>
  sentBy(sender, gregorioC6, c6Change(160000, "2026-12-21", "board review"));
const lineTexts = (request, today = C6_TODAY) =>
  openRequestLines(request, today).map((line) => line.text);

describe("P1: the page is wired to its tick", () => {
  test("main.jsx: /pay-changes for Admin accounts with the pay-changes tick", () => {
    expect(readFrontend("main.jsx")).toMatch(
      /path="pay-changes"\s*element=\{\s*<PrivateRoute\s*allowedRoles=\{\["Admin"\]\}\s*pageKey="pay-changes"\s*>\s*<MainLayout>\s*<PayChanges \/>/,
    );
  });

  test("Sidebar.jsx: Pay Changes in HR right after Employees, with its icon and count", () => {
    const sidebar = readFrontend("components/Sidebar.jsx");
    const keys = [...sidebar.matchAll(/key: "([^"]+)"/g)].map((match) => match[1]);
    const hr = keys.indexOf("hr");
    expect(hr).toBeGreaterThan(-1);
    expect(keys.slice(hr + 1, hr + 4)).toEqual(["employees", "pay-changes", "deductions"]);
    expect(sidebar).toMatch(
      /name: "Pay Changes",\s*key: "pay-changes",\s*path: "\/pay-changes",\s*icon: <IconReportMoney stroke=\{1\.75\} \/>,\s*count: sidebarPayCount\(userData\),/,
    );
  });

  test("Header.jsx: the admin titles list Pay Changes after Employees; the employee titles don't", () => {
    const header = readFrontend("components/Header.jsx");
    const adminTitles = header.match(/const adminMenuTitles = \[([\s\S]*?)\];/)[1];
    expect(adminTitles).toMatch(
      /name: "Employees",\s*path: "\/employees",\s*\},\s*\{\s*name: "Pay Changes",\s*path: "\/pay-changes",/,
    );
    const employeeTitles = header.match(/const userMenuTitles = \[([\s\S]*?)\];/)[1];
    expect(employeeTitles).not.toContain("/pay-changes");
  });

  test("the page: the Approvals look, its own styles, no browser pop-up, no send button", () => {
    const page = readFrontend("pages/AdminPage/PayChanges.jsx");
    expect(page).toContain('className="main-content approvals-page pay-changes-page"');
    expect(page).toContain('import "../../styles/UserCSS/Approvals.css";');
    expect(page).toContain('import "../../styles/AdminCSS/PayChanges.css";');
    expect(page).not.toMatch(/\b(alert|confirm|prompt)\(/);
    expect(page).not.toContain("REQUEST_ACTIONS.SEND");
    expect(page).not.toMatch(/type="search"|placeholder="Search/);
    // C5's and C4's windows, unchanged (choices j and l)
    expect(page).toContain("<PayChangeModal");
    expect(page).toContain("job={asking.card?.employee}");
    expect(page).toContain("<DecidePayChangeModal");
  });
});

describe("P2: the tabs", () => {
  test("an Admin with the tick: Returned to you, Open, Decided", () => {
    expect(pageTabs(DEMO_ADMIN)).toEqual([
      { key: "returned", label: "Returned to you" },
      { key: "open", label: "Open" },
      { key: "decided", label: "Decided" },
    ]);
    expect(initialTabs(DEMO_ADMIN)).toEqual(["returned", "open"]);
  });

  test("the main account: To approve as well", () => {
    expect(pageTabs(MAIN_USER).map((tab) => tab.label)).toEqual([
      "Returned to you",
      "Open",
      "Decided",
      "To approve",
    ]);
    expect(initialTabs(MAIN_USER)).toEqual(["returned", "open", "toApprove"]);
    expect(pageTabs(null).map((tab) => tab.key)).toEqual(["returned", "open", "decided"]);
  });
});

describe("P3: where the page opens", () => {
  test("Returned to you when it has any; else To approve (main account); else Open", () => {
    const returned = [pageView(carloReturnedC6(), carloC6)];
    const toApprove = [toApproveView(gregorioPendingC6(), gregorioC6)];
    expect(toApprove[0].canDecide).toBe(true);

    expect(openingTab(MAIN_USER, { returned, toApprove })).toBe(PAGE_TABS.RETURNED);
    expect(openingTab(MAIN_USER, { returned: [], toApprove })).toBe(PAGE_TABS.TO_APPROVE);
    expect(openingTab(MAIN_USER, { returned: [], toApprove: [] })).toBe(PAGE_TABS.OPEN);
    // An Admin has no To approve tab
    expect(openingTab(DEMO_ADMIN, { returned: [], toApprove })).toBe(PAGE_TABS.OPEN);
    expect(openingTab(DEMO_ADMIN, { returned })).toBe(PAGE_TABS.RETURNED);
    expect(openingTab(DEMO_ADMIN)).toBe(PAGE_TABS.OPEN);
  });
});

describe("P4: the counts", () => {
  test("Returned to you is its list's length; To approve the ones the main account can decide", () => {
    const returned = [pageView(carloReturnedC6(), carloC6), pageView(lizaReturnedC6(), lizaC6)];
    const can = toApproveView(gregorioPendingC6(), gregorioC6);
    // Angelica waits on Maricel: not the main account's to decide
    const cannot = toApproveView(angelicaPendingC6(), angelicaC6);
    expect(cannot.canDecide).toBe(false);
    const lists = { returned, toApprove: [can, cannot] };
    expect(tabCount(PAGE_TABS.RETURNED, lists)).toBe(2);
    expect(tabCount(PAGE_TABS.TO_APPROVE, lists)).toBe(1);
    expect(tabCount(PAGE_TABS.OPEN, lists)).toBe(0);
    expect(tabCount(PAGE_TABS.DECIDED, lists)).toBe(0);
    expect(tabCount(PAGE_TABS.RETURNED, {})).toBe(0);
  });

  test("decision 1(a): the sidebar's number", () => {
    // demo.admin with Carlo's and Liza's returned: 2 (pendingPayApprovals is not its)
    expect(sidebarPayCount({ ...DEMO_ADMIN, returnedPayChanges: 2, pendingPayApprovals: 1 })).toBe(2);
    // The main account while Gregorio's change also waits on its step: 3
    expect(sidebarPayCount({ ...MAIN_USER, returnedPayChanges: 2, pendingPayApprovals: 1 })).toBe(3);
    // After Accept changes on Carlo: 1
    expect(sidebarPayCount({ ...DEMO_ADMIN, returnedPayChanges: 1 })).toBe(1);
    // 0 shows no number; missing counts as 0
    expect(sidebarPayCount({ ...MAIN_USER, returnedPayChanges: 0, pendingPayApprovals: 0 })).toBe(0);
    expect(sidebarPayCount({ ...MAIN_USER })).toBe(0);
    expect(sidebarPayCount({ ...MAIN_USER, pendingPayApprovals: 1 })).toBe(1);
    expect(sidebarPayCount({ ...DEMO_ADMIN, returnedPayChanges: "2" })).toBe(0);
    expect(sidebarPayCount(null)).toBe(0);
  });
});

describe("P5: the list addresses", () => {
  test("the four lists of section 2; Decided with the year picked; the card for Edit and resend", () => {
    expect(listUrl(PAGE_TABS.RETURNED)).toBe("/api/pay-changes?view=returned");
    expect(listUrl(PAGE_TABS.OPEN)).toBe("/api/pay-changes?view=open");
    expect(listUrl(PAGE_TABS.DECIDED, "2026")).toBe("/api/pay-changes?view=decided&year=2026");
    expect(listUrl(PAGE_TABS.TO_APPROVE)).toBe("/api/pay-changes/approvals?view=pending");
    const view = pageView(lizaReturnedC6(), lizaC6);
    expect(cardUrl(view)).toBe(`/api/pay-changes/employee/${liza.userId}`);
  });
});

describe("P6: the rows (the brief's worked examples)", () => {
  test("Angelica Pending on Open", () => {
    const view = pageView(angelicaPendingC6(), angelicaC6);
    expect(employeeLine(view)).toBe("Angelica Ramos (AC-008)");
    expect(jobLine(view)).toBe("HR · HR Staff");
    expect(statusText(view)).toBe("Pending");
    expect(lineTexts(view)).toEqual([
      "₱22,000.00 → ₱24,000.00 (+9.09%)",
      "From Oct 11, 2026 (Backdated)",
      "Reason: HANDTEST C6 annual review",
      "13th month 2026: ₱22,000.00 → ₱22,446.97",
      "Sent by Admin Demo on Dec 15",
    ]);
    expect(texts(view)).toEqual(["Waiting: Maricel Santos", "Vice President", "President"]);
    expect(outcomeLine(view, C6_TODAY)).toBe("");
  });

  test("Carlo Returned: the returned line, and the 13th month as sent, 9,909.09 → 9,977.27", () => {
    const view = pageView(carloReturnedC6(), carloC6);
    expect(employeeLine(view)).toBe("Carlo Mercado (AC-012)");
    expect(jobLine(view)).toBe("Procurement · Procurement Staff");
    expect(statusText(view)).toBe("Returned with changes");
    expect(lineTexts(view)).toEqual([
      "₱24,000.00 → ₱26,000.00 (+8.33%)",
      "From Dec 21, 2026 (Future)",
      "Reason: HANDTEST C6 end of probation",
      "13th month 2026: ₱9,909.09 → ₱9,977.27",
      "Sent by Admin Demo on Dec 15",
      "Returned by Maricel Santos (HR head) with ₱25,500.00 from Dec 21, 2026. Note: HANDTEST C6 budget cap",
    ]);
    expect(texts(view)).toEqual(["↩ Maricel Santos"]);
  });

  test("Carlo after Accept changes: round 2, ₱25,500.00 (+6.25%), 9,909.09 → 9,960.23", () => {
    const stored = carloReturnedC6();
    const round2 = after(stored, acceptChanges(stored, RHEA, carloC6));
    const view = pageView(round2, carloC6);
    expect(lineTexts(view)).toEqual([
      "₱24,000.00 → ₱25,500.00 (+6.25%)",
      "From Dec 21, 2026 (Future)",
      "Reason: HANDTEST C6 end of probation",
      "13th month 2026: ₱9,909.09 → ₱9,960.23",
      "Sent by Admin Demo on Dec 15",
      "Sent again after changes (round 2)",
    ]);
    expect(texts(view)).toEqual(["Waiting: Maricel Santos", "Vice President", "President"]);
  });

  test("Liza resent at ₱19,100: round 2, +6.11%, 6,875.00 → 6,897.92", () => {
    const stored = lizaReturnedC6();
    const row = pageView(stored, lizaC6);
    const body = resendBody(row, {
      ...payFormStart(REQUEST_ACTIONS.RESEND, row),
      amount: "19,100",
    });
    const resent = after(stored, resendRequest(stored, RHEA, body, lizaC6));
    const view = pageView(resent, lizaC6);
    expect(view.round).toBe(2);
    expect(amountLine(view)).toBe("₱18,000.00 → ₱19,100.00 (+6.11%)");
    expect(thirteenthLine(view)).toBe("13th month 2026: ₱6,875.00 → ₱6,897.92");
    expect(roundLine(view)).toBe("Sent again after changes (round 2)");
  });

  test("Gregorio on To approve: +6.67%, 13th month 150,000.00 → 150,340.91 (worked by hand in the brief)", () => {
    const view = toApproveView(gregorioPendingC6(), gregorioC6);
    expect(employeeLine(view)).toBe("Gregorio Esguerra (AC-001)");
    expect(jobLine(view)).toBe("Board · President");
    expect(statusText(view)).toBe("Pending");
    expect(lineTexts(view)).toEqual([
      "₱150,000.00 → ₱160,000.00 (+6.67%)",
      "From Dec 21, 2026 (Future)",
      "Reason: HANDTEST C6 board review",
      "13th month 2026: ₱150,000.00 → ₱150,340.91",
      "Sent by admin on Dec 15",
    ]);
    expect(texts(view, { you: true })).toEqual(["Waiting: you"]);
  });

  test("an Admin without the 13th month tick gets no 13th month line", () => {
    for (const [stored, context] of [
      [angelicaPendingC6(), angelicaC6],
      [carloReturnedC6(), carloC6],
    ]) {
      const view = pageView(stored, context, { thirteenth: false });
      expect(view).not.toHaveProperty("thirteenthMonth");
      expect(openRequestLines(view, C6_TODAY).map((line) => line.key)).not.toContain(
        "thirteenth",
      );
    }
  });
});

describe("P7: the outcome line", () => {
  test("approved by a person, with their step's title; no 13th month line once closed", () => {
    let stored = angelicaPendingC6();
    for (const who of [maricel, celia, gregorio]) stored = approve(stored, who, angelicaC6);
    const view = pageView(stored, angelicaC6);
    expect(view.status).toBe("Approved");
    expect(outcomeLine(view, C6_TODAY)).toBe(
      "Approved by Gregorio Esguerra (President) on Dec 15",
    );
    expect(lineTexts(view)).toEqual([
      "₱22,000.00 → ₱24,000.00 (+9.09%)",
      "From Oct 11, 2026",
      "Reason: HANDTEST C6 annual review",
      "Sent by Admin Demo on Dec 15",
    ]);
  });

  test("approved by the main account; sent and approved by the main account (N5)", () => {
    const fromRhea = gregorioPendingC6(RHEA);
    const byMain = after(fromRhea, approveRequest(fromRhea, MAIN, {}, gregorioC6));
    expect(outcomeLine(pageView(byMain, gregorioC6), C6_TODAY)).toBe(
      "Approved by the main account on Dec 15",
    );

    const fromMain = gregorioPendingC6();
    const both = after(fromMain, approveRequest(fromMain, MAIN, {}, gregorioC6));
    const view = pageView(both, gregorioC6);
    expect(view.sentAndApprovedBySameAccount).toBe(true);
    expect(outcomeLine(view, C6_TODAY)).toBe(
      "Sent and approved by the main account on Dec 15",
    );
    expect(texts(view)).toEqual(["✓ Main account"]);
    expect(dateLine(view)).toBe("From Dec 21, 2026");
  });

  test("rejected, with the rejecting step's note as the reason", () => {
    const stored = angelicaPendingC6();
    const rejected = after(
      stored,
      rejectRequest(stored, asCaller(maricel), { reason: "HANDTEST C6 over budget" }, angelicaC6),
    );
    expect(outcomeLine(pageView(rejected, angelicaC6), C6_TODAY)).toBe(
      "Rejected by Maricel Santos (HR head) on Dec 15. Reason: HANDTEST C6 over budget",
    );
  });

  test("cancelled with its reason, a decline's, and a deleted employee's", () => {
    const stored = angelicaPendingC6();
    const cancelled = after(
      stored,
      cancelRequest(stored, RHEA, { reason: "HANDTEST C6 no longer needed" }, angelicaC6),
    );
    const view = pageView(cancelled, angelicaC6);
    expect(outcomeLine(view, C6_TODAY)).toBe(
      "Cancelled by Admin Demo on Dec 15. Reason: HANDTEST C6 no longer needed",
    );
    // No reason typed: the line stops at the day
    const plain = after(stored, cancelRequest(stored, RHEA, {}, angelicaC6));
    expect(outcomeLine(pageView(plain, angelicaC6), C6_TODAY)).toBe(
      "Cancelled by Admin Demo on Dec 15",
    );

    const returned = carloReturnedC6();
    const declined = after(
      returned,
      declineChanges(returned, RHEA, { note: "Too low" }, carloC6),
    );
    expect(DECLINED_REASON).toBe("Declined the returned changes");
    expect(outcomeLine(pageView(declined, carloC6), C6_TODAY)).toBe(
      "Cancelled by Admin Demo on Dec 15. Reason: Declined the returned changes",
    );

    const deleted = after(
      stored,
      cancelRequest(stored, MAIN, { reason: DELETED_REASON }, angelicaC6),
    );
    expect(outcomeLine(pageView(deleted, angelicaC6), C6_TODAY)).toBe(
      "Cancelled by admin on Dec 15. Reason: The employee was deleted",
    );
  });

  test("a day in an earlier year shows the year; an open request has no outcome line", () => {
    const stored = angelicaPendingC6();
    const cancelled = after(
      stored,
      cancelRequest(stored, RHEA, { reason: "HANDTEST C6 no longer needed" }, angelicaC6),
    );
    // The same row read in 2027
    expect(outcomeLine(pageView(cancelled, angelicaC6), "2027-01-05")).toBe(
      "Cancelled by Admin Demo on Dec 15, 2026. Reason: HANDTEST C6 no longer needed",
    );
    expect(outcomeLine(pageView(stored, angelicaC6), C6_TODAY)).toBe("");
    expect(outcomeLine(pageView(carloReturnedC6(), carloC6), C6_TODAY)).toBe("");
  });
});

describe("P8: the row buttons", () => {
  test("Returned: Accept changes, Edit and resend, Decline; Pending: Cancel request; closed: none", () => {
    const returned = pageView(carloReturnedC6(), carloC6);
    expect(rowActions(returned, PAGE_TABS.RETURNED, DEMO_ADMIN)).toEqual({
      buttons: [REQUEST_ACTIONS.ACCEPT, REQUEST_ACTIONS.RESEND, REQUEST_ACTIONS.DECLINE],
      note: "",
    });
    // The same on Open, and for the main account (it is also a requester)
    expect(rowActions(returned, PAGE_TABS.OPEN, MAIN_USER).buttons).toEqual([
      REQUEST_ACTIONS.ACCEPT,
      REQUEST_ACTIONS.RESEND,
      REQUEST_ACTIONS.DECLINE,
    ]);
    const pending = pageView(angelicaPendingC6(), angelicaC6);
    expect(rowActions(pending, PAGE_TABS.OPEN, DEMO_ADMIN)).toEqual({
      buttons: [REQUEST_ACTIONS.CANCEL],
      note: "",
    });
    const stored = angelicaPendingC6();
    const closed = pageView(after(stored, cancelRequest(stored, RHEA, {}, angelicaC6)), angelicaC6);
    expect(rowActions(closed, PAGE_TABS.DECIDED, DEMO_ADMIN)).toEqual({ buttons: [], note: "" });
    expect(
      [REQUEST_ACTIONS.ACCEPT, REQUEST_ACTIONS.RESEND, REQUEST_ACTIONS.DECLINE, REQUEST_ACTIONS.CANCEL].map(
        (action) => ACTION_WORDS[action],
      ),
    ).toEqual(["Accept changes", "Edit and resend", "Decline", "Cancel request"]);
  });

  test("an Admin's own linked employee: no buttons, and the own-record note", () => {
    const linked = { ...DEMO_ADMIN, linkedEmployeeId: String(angelica.userId) };
    const pending = pageView(angelicaPendingC6(), angelicaC6);
    expect(rowActions(pending, PAGE_TABS.OPEN, linked)).toEqual({
      buttons: [],
      note: "This is your own record. Another Admin makes changes to it.",
    });
    expect(PAGE_TEXT.ownRecord).toBe(OWN_RECORD_NOTE);
    // Someone else's row keeps its buttons
    const carloRow = pageView(carloReturnedC6(), carloC6);
    expect(rowActions(carloRow, PAGE_TABS.RETURNED, linked).buttons).toHaveLength(3);
  });

  test("To approve: Reject, Change and return, Approve only with canDecide; else C4's reason", () => {
    const can = toApproveView(gregorioPendingC6(), gregorioC6);
    expect(rowActions(can, PAGE_TABS.TO_APPROVE, MAIN_USER)).toEqual({
      buttons: [PAY_ACTIONS.REJECT, PAY_ACTIONS.RETURN, PAY_ACTIONS.APPROVE],
      note: "",
    });
    expect(
      [PAY_ACTIONS.REJECT, PAY_ACTIONS.RETURN, PAY_ACTIONS.APPROVE].map(
        (action) => ACTION_WORDS[action],
      ),
    ).toEqual(["Reject", "Change and return", "Approve"]);

    const cannot = toApproveView(angelicaPendingC6(), angelicaC6);
    expect(cannot.canDecide).toBe(false);
    expect(cannot.cannotDecide).toBeTruthy();
    expect(rowActions(cannot, PAGE_TABS.TO_APPROVE, MAIN_USER)).toEqual({
      buttons: [],
      note: cannot.cannotDecide,
    });
  });

  test("the name links to the profile only with the Employees tick (choice m)", () => {
    const view = pageView(angelicaPendingC6(), angelicaC6);
    expect(profilePath(view, DEMO_ADMIN)).toBe(`/employees/${angelica.userId}`);
    expect(profilePath(view, MAIN_USER)).toBe(`/employees/${angelica.userId}`);
    expect(
      profilePath(view, { ...DEMO_ADMIN, allowedPages: [PAY_CHANGES_TICK] }),
    ).toBe("");
  });
});

describe("P9: Edit and resend from the page", () => {
  test("the card reply as the server builds it, its employee as the window's job", () => {
    const stored = lizaReturnedC6();
    const card = pageCardFor(lizaC6, [stored]);
    expect(card.employee).toEqual({
      userId: String(liza.userId),
      name: "Liza Fernandez",
      employeeId: "AC-013",
      status: "Resigned",
      startDate: "2026-06-01",
      resignationDate: "2026-10-16",
    });
    // The date picker: Jun 1 to Oct 16, 2026
    expect(payDateRange(card.employee, card.employee.status, C6_TODAY)).toEqual({
      min: "2026-06-01",
      max: "2026-10-16",
    });
    // Angelica: started Sep 1, 2025, no last day: up to 6 months from today
    const angelicaCard = pageCardFor(angelicaC6);
    expect(angelicaCard.employee.startDate).toBe("2025-09-01");
    expect(angelicaCard.employee.resignationDate).toBeNull();
    expect(
      payDateRange(angelicaCard.employee, angelicaCard.employee.status, C6_TODAY),
    ).toEqual({ min: "2025-09-01", max: addMonthsKey(C6_TODAY, 6) });
  });

  test("the window opens with the returned figures and sends the round", () => {
    const stored = lizaReturnedC6();
    const row = pageView(stored, lizaC6);
    const card = pageCardFor(lizaC6, [stored]);
    const start = payFormStart(REQUEST_ACTIONS.RESEND, row);
    expect(start).toEqual({
      amount: "19,000.00",
      effectiveFrom: "2026-10-12",
      reason: "HANDTEST C6 salary review",
    });
    const typed = { ...start, amount: "19,100" };
    const lines = payFormLines(REQUEST_ACTIONS.RESEND, card, typed, { today: C6_TODAY });
    expect(lines.title).toBe("Edit and resend: Liza Fernandez (AC-013)");
    expect(lines.tag).toBe("Backdated");
    expect(lines.change).toBe("₱18,000.00 → ₱19,100.00 (+₱1,100.00, +6.11%)");
    expect(canSendPay(REQUEST_ACTIONS.RESEND, card, typed)).toBe(true);
    const body = resendBody(row, typed);
    expect(body).toEqual({ amount: 19100, effectiveFrom: "2026-10-12", round: 1 });
    expect(resendRequest(stored, RHEA, body, lizaC6).error).toBeUndefined();
    expect(requestUrl(REQUEST_ACTIONS.RESEND, row)).toBe(`/api/pay-changes/${row._id}/resend`);
  });

  test("Accept, Decline and Cancel pass the row as the card and send C5's bodies (R7)", () => {
    const stored = carloReturnedC6();
    const row = pageView(stored, carloC6);
    expect(rowCard(row)).toEqual({ employee: row.employee, kind: "Change" });
    expect(answerBody(REQUEST_ACTIONS.ACCEPT, row)).toEqual({ round: 1 });
    expect(answerBody(REQUEST_ACTIONS.DECLINE, row, " Too low ")).toEqual({
      note: "Too low",
      round: 1,
    });
    expect(acceptChanges(stored, RHEA, carloC6).error).toBeUndefined();
    expect(
      declineChanges(stored, RHEA, answerBody(REQUEST_ACTIONS.DECLINE, row, "x"), carloC6)
        .error,
    ).toBeUndefined();
    expect(answerWindow(REQUEST_ACTIONS.ACCEPT, row).question).toBe(
      "Send it for approval again with ₱25,500.00 from Dec 21, 2026? It starts again at the HR head.",
    );

    const pending = angelicaPendingC6();
    const pendingRow = pageView(pending, angelicaC6);
    const cancelBody = answerBody(REQUEST_ACTIONS.CANCEL, pendingRow, "HANDTEST C6 no longer needed");
    expect(cancelBody).toEqual({ reason: "HANDTEST C6 no longer needed", round: 1 });
    expect(cancelRequest(pending, RHEA, cancelBody, angelicaC6).error).toBeUndefined();
    expect(requestUrl(REQUEST_ACTIONS.CANCEL, pendingRow)).toBe(
      `/api/pay-changes/${pendingRow._id}/cancel`,
    );
  });
});

describe("P10: the year picker", () => {
  test("2026 to this year, newest first, this year selected (the Reports page's list)", () => {
    const options = decidedYearOptions();
    expect(options).toEqual(getThirteenthMonthYearOptions());
    const years = options.map((option) => Number(option.value));
    expect(years[0]).toBe(Math.max(currentManilaYear(), 2026));
    expect(years.at(-1)).toBe(2026);
    expect([...years].sort((a, b) => b - a)).toEqual(years);
    expect(options.every((option) => option.label === option.value)).toBe(true);
    expect(defaultDecidedYear()).toBe(options[0].value);
  });
});

describe("P11: the empty and failed texts", () => {
  test("one per tab, Decided with its year; C4's failed text", () => {
    expect(emptyText(PAGE_TABS.RETURNED, "2026")).toBe("No pay change is returned to you.");
    expect(emptyText(PAGE_TABS.OPEN, "2026")).toBe("No pay change is open.");
    expect(emptyText(PAGE_TABS.DECIDED, "2026")).toBe("No pay change decided in 2026.");
    expect(emptyText(PAGE_TABS.TO_APPROVE, "2026")).toBe("No pay change is waiting for you.");
    expect(PAGE_TEXT.loadFailed).toBe("Could not load the pay changes.");
    expect(PAGE_TEXT.loadFailed).toBe(PAY_TEXT.loadFailed);
  });
});

describe("P12: the counts refresh", () => {
  test("the page refreshes both count names when it opens and after each action", () => {
    const page = readFrontend("pages/AdminPage/PayChanges.jsx");
    expect(page).toContain(
      'refreshDataSection(["returnedPayChanges", "pendingPayApprovals"])',
    );
    // On open (the first load's effect) and after an action (reloadAll)
    const opening = page.match(/\/\/ On open:[\s\S]*?\}, \[role, loadList, refreshCounts\]\);/);
    expect(opening).not.toBeNull();
    expect(opening[0]).toContain("refreshCounts();");
    const afterAction = page.match(/const reloadAll = useCallback\([\s\S]*?\}, \[[^\]]*\]\);/);
    expect(afterAction).not.toBeNull();
    expect(afterAction[0]).toContain("refreshCounts();");
    expect(page).toMatch(/const handleDone = async \(message\) => \{[\s\S]*?await reloadAll\(\);/);
  });
});

// ======== SA2: the main account's Pay changes tab (Super Admin brief, PR SA2) ========
// Its "To decide" is GET /api/pay-changes/approvals?view=all (SA1 rule 4, proved in
// superAdminApprovals.test.js): every Pending request, `canDecide` on its own step only.

describe("SA2: the main account's Pay changes tab", () => {
  const MAIN_ONLY = { toDecide: true, mainAccount: true };
  // Angelica's at the HR head, Liza's at the Vice President, Gregorio's at the main
  // account, as view=all gives them to the main account
  const angelicaAll = () => viewFor(angelicaSent(), angelicaCtx, MAIN);
  const lizaAll = () => viewFor(lizaAtVp(), lizaCtx, MAIN);
  const gregorioAll = () => viewFor(gregorioPendingC6(), gregorioC6, MAIN);

  test("its lists: view=all to decide, view=decided as everyone's", () => {
    expect(payApprovalsUrls({ role: "Super Admin" })).toEqual({
      toDecide: "/api/pay-changes/approvals?view=all",
      decided: "/api/pay-changes/approvals?view=decided",
    });
    expect(payApprovalsUrls({ role: "Admin" }).toDecide).toBe(
      "/api/pay-changes/approvals?view=pending",
    );
    expect(payApprovalsUrls(null).toDecide).toBe(
      "/api/pay-changes/approvals?view=pending",
    );
  });

  test("a request waiting on someone else: no buttons, \"Waiting on Maricel Santos\"", () => {
    const angelica = angelicaAll();
    expect(angelica.canDecide).toBe(false);
    expect(payCardActions(angelica, { waitsOnYou: true, mainAccount: true })).toEqual({
      buttons: false,
      reason: "Waiting on Maricel Santos",
    });
    expect(payWaitsOnYou(angelica, MAIN_ONLY)).toBe(false);
    expect(texts(angelica, { you: payWaitsOnYou(angelica, MAIN_ONLY) })).toEqual([
      "Waiting: Maricel Santos",
      "Vice President",
      "President",
    ]);

    const liza = lizaAll();
    expect(payCardActions(liza, { waitsOnYou: true, mainAccount: true })).toEqual({
      buttons: false,
      reason: "Waiting on Celia Navarro",
    });
    expect(texts(liza, { you: payWaitsOnYou(liza, MAIN_ONLY) })).toEqual([
      "✓ Maricel Santos",
      "Waiting: Celia Navarro",
      "President",
    ]);
  });

  test("its own step (the President's change): the buttons, and \"Waiting: you\"", () => {
    const gregorio = gregorioAll();
    expect(gregorio.canDecide).toBe(true);
    expect(payCardActions(gregorio, { waitsOnYou: true, mainAccount: true })).toEqual({
      buttons: true,
      reason: "",
    });
    expect(payWaitsOnYou(gregorio, MAIN_ONLY)).toBe(true);
    expect(texts(gregorio, { you: true })).toEqual(["Waiting: you"]);
    // The tab's count is what it can decide: Gregorio's only
    expect(payTabCount([angelicaAll(), lizaAll(), gregorio])).toBe(1);
  });

  test("waitingOnLine: the first holder, else the step; its own step refused shows the server's reason", () => {
    const noHrHead = {
      status: "Pending",
      canDecide: false,
      waiting: { step: 1, stage: "HrHead", label: "HR head", holders: [] },
    };
    expect(waitingOnLine(noHrHead)).toBe("Waiting on the HR head");
    expect(payCardActions(noHrHead, { waitsOnYou: true, mainAccount: true }).reason).toBe(
      "Waiting on the HR head",
    );
    expect(waitingOnLine({ status: "Approved", waiting: null })).toBe("");
    const ownRefused = {
      status: "Pending",
      canDecide: false,
      cannotDecide: "You can't decide this.",
      waiting: { step: 1, stage: "SuperAdmin", label: "Main account", holders: [] },
    };
    expect(payCardActions(ownRefused, { waitsOnYou: true, mainAccount: true })).toEqual({
      buttons: false,
      reason: "You can't decide this.",
    });
  });

  test("its Decided list and everyone else's tab are as they were", () => {
    const angelica = angelicaAll();
    // Decided: no line where the buttons would be, the trail as anyone's
    expect(payCardActions(angelica, { waitsOnYou: false, mainAccount: true })).toEqual({
      buttons: false,
      reason: "",
    });
    expect(payWaitsOnYou(angelica, { toDecide: false, mainAccount: true })).toBe(false);
    // Maricel's To decide: "Waiting: you", and the server's reason when she can't
    const forMaricel = viewFor(angelicaSent(), angelicaCtx, maricel);
    expect(payWaitsOnYou(forMaricel, { toDecide: true })).toBe(true);
    expect(payCardActions(forMaricel, { waitsOnYou: true })).toEqual(
      payCardActions(forMaricel, { waitsOnYou: true, mainAccount: false }),
    );
  });

  test("the words: \"No pay change is waiting.\" for its empty To decide", () => {
    expect(PAY_TEXT.emptyAll).toBe("No pay change is waiting.");
    expect(PAY_TEXT.emptyPending).toBe("No pay change is waiting for you.");
  });
});
