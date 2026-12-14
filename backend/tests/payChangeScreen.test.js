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
import {
  MAX_PAY_TEXT,
  PAY_ACTIONS,
  PAY_TAB,
  PAY_TEXT,
  amountInput,
  amountLine,
  canConfirm,
  dateLine,
  decideBody,
  decideUrl,
  employeeLine,
  jobLine,
  newestFirst,
  payCardActions,
  payCardLines,
  payDoneMessage,
  payLists,
  payTabCount,
  payTrail,
  payWindow,
  percentText,
  reasonLine,
  returnFormStart,
  roundLine,
  sentLine,
  showsPayTab,
  statusText,
  thirteenthLine,
  warningLines,
} from "../../frontend/src/utils/payChange";
import { APPROVAL_TABS } from "../../frontend/src/utils/filingApprovals";

const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const { MAX_REASON } = require("../config/approvals");
const {
  MESSAGES,
  sendRequest,
  approveRequest,
  rejectRequest,
  returnRequest,
  acceptChanges,
  waitingStep,
  seenRefusal,
  requestView,
} = require("../utils/payChange");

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
    expect(page).toContain('"/api/pay-changes/approvals?view=pending"');
    expect(page).toContain('"/api/pay-changes/approvals?view=decided"');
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
  test('the employee titles list "Approvals" on /approvals', () => {
    const header = fs.readFileSync(
      path.join(__dirname, "../../frontend/src/components/Header.jsx"),
      "utf8",
    );
    const employeeTitles = header.match(/const userMenuTitles = \[([\s\S]*?)\];/);
    expect(employeeTitles).not.toBeNull();
    expect(employeeTitles[1]).toMatch(/name: "Approvals",\s*path: "\/approvals",/);
    const adminTitles = header.match(/const adminMenuTitles = \[([\s\S]*?)\];/);
    expect(adminTitles[1]).not.toContain("/approvals");
  });
});
