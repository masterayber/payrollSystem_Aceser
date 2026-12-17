// The words of the filing approval chain on screen (approvers and roles plan, PR F2,
// section 2.6; frontend/src/utils/filingApprovals.js), in the short one-line wording
// (Ayber, Dec 7): the step trail ("✓ Ramon Domingo › Waiting: you › Vice President") and
// its tooltips, "for <holder> (on leave until <day>)" in the decide window, "Waiting:
// <name> (step N of M)" on the filer's list, the Admin Filing page's trail and when it
// shows the buttons, "Reliever: ...", the leave form's reliever picker and hint line,
// the decide window and the message after a decision.
// The filings are built, decided and read by the server's own pure functions
// (utils/filingChain.js, utils/filingApproval.js) and passed through JSON, so the helpers
// get entries shaped as the routes send them. The routes are proved in
// filingApprovers.test.js and relieverApi.test.js.
import {
  APPROVALS_TEXT,
  APPROVAL_TABS,
  FILING_TEXT,
  MAIN_ACCOUNT_TEXT,
  RELIEVER_HINTS,
  RELIEVER_TEXT,
  STAGE_LABELS,
  actingForText,
  approvalsTrail,
  approvedAtStep,
  canEditFiling,
  dayText,
  decideWindow,
  decidedMessage,
  editLockText,
  endsChainText,
  filedBy,
  filerLines,
  filerStepLine,
  filingPageView,
  filingWhat,
  isMainAccountView,
  manilaDayKey,
  relieverActs,
  relieverBody,
  relieverChoices,
  relieverHint,
  relieverLine,
  showsApprovals,
  splitApprovals,
  stageLabel,
  trailSteps,
  trailText,
  waitingWho,
} from "../../frontend/src/utils/filingApprovals";

const mongoose = require("mongoose");
const approvals = require("../config/approvals");
const { buildFilingChain, decideFilingStep } = require("../utils/filingChain");
const {
  MESSAGES,
  firstApprovedStep,
  waitingName,
  filingPageDecision,
  relieverOptions,
  leaveFormInfo,
  filingRead,
  approvalsEntry,
  filingPageEntry,
} = require("../utils/filingApproval");

const id = () => new mongoose.Types.ObjectId();

// ---- The plan's sample company (section 2.7) ----

const person = (name, department, position, extra = {}) => ({
  userId: id(),
  name,
  department,
  position,
  approverId: null,
  relieverId: null,
  ...extra,
});
const gregorio = person("Gregorio Esguerra", "Board", "President");
const celia = person("Celia Navarro", "Board", "Vice President");
const maricel = person("Maricel Santos", "HR", "HR Head");
const angelica = person("Angelica Ramos", "HR", "HR Staff");
const paolo = person("Paolo Garcia", "HR", "HR Staff");
const ramon = person("Ramon Domingo", "Operations", "Project In-Charge");
const rowena = person("Rowena Aquino", "Operations", "Foreman");
const oscar = person("Oscar Lim", "Operations", "Foreman");
const PEOPLE = [
  gregorio,
  celia,
  maricel,
  angelica,
  paolo,
  ramon,
  rowena,
  oscar,
];
const DROPDOWN = {
  departments: ["HR", "Operations", "Board"],
  departmentHeads: { HR: maricel.userId, Operations: ramon.userId },
};

// The Admin with the Filing tick, and the main account
const RHEA = { _id: id(), role: "Admin" };
const MAIN = { _id: id(), role: "Super Admin" };

// The day the screens are read on, and two moments decisions are made at (Manila
// mornings of Dec 3 and Dec 8)
const TODAY = "2026-12-08";
const DEC_3 = new Date("2026-12-03T02:00:00.000Z");
const DEC_8 = new Date("2026-12-08T03:00:00.000Z");

const contextFor = (extra = {}) => ({
  people: PEOPLE,
  dropdown: DROPDOWN,
  leaves: [],
  todayKey: TODAY,
  now: DEC_8,
  ...extra,
});
const onDec3 = (extra = {}) =>
  contextFor({ todayKey: "2026-12-03", now: DEC_3, ...extra });

// An Approved VL of `who`, Dec 7 to 9 (the plan's "Maricel's leave")
const awayLeave = (who, relieverId) => ({
  _id: id(),
  userId: who.userId,
  status: "Approved",
  startDate: new Date("2026-12-07T00:00:00.000Z"),
  endDate: new Date("2026-12-09T00:00:00.000Z"),
  appliedAt: new Date("2026-12-01T01:00:00.000Z"),
  ...(relieverId ? { relieverId } : {}),
});
// Dec 8 with Maricel on leave: naming Paolo, or naming nobody
const maricelAway = (reliever = paolo) =>
  contextFor({ leaves: [awayLeave(maricel, reliever?.userId)] });

const replace = (people, ...changed) =>
  people.map(
    (one) => changed.find((other) => other.userId === one.userId) ?? one,
  );

// ---- Filings as stored, decided by the server's own functions ----

const leaveOf = (filer, context = onDec3(), extra = {}) => ({
  _id: id(),
  userId: filer.userId,
  leaveType: "Vacation Leave",
  leaveDetails: "Family trip",
  startDate: new Date("2026-12-14T00:00:00.000Z"),
  endDate: new Date("2026-12-16T00:00:00.000Z"),
  status: "Pending",
  appliedAt: new Date("2026-12-02T01:00:00.000Z"),
  ...buildFilingChain(filer, context),
  ...extra,
});
const overtimeOf = (filer, context = onDec3(), extra = {}) => ({
  _id: id(),
  userId: filer.userId,
  selectedOvertime: new Date("2026-12-01T00:00:00.000Z"),
  start: "18:00",
  end: "20:00",
  overtimeDetails: "Concrete pour",
  status: "Pending",
  appliedAt: new Date("2026-12-02T01:00:00.000Z"),
  ...buildFilingChain(filer, context),
  ...extra,
});

// A decision on the Approvals page (decideFilingStep), saved on the filing
const decide = (filing, filer, decider, context, decision = "Approved") => {
  const decided = decideFilingStep(
    filing,
    filer,
    { _id: decider.userId },
    decision,
    context,
  );
  expect(decided).not.toBeNull();
  const { steps, step, status } = decided;
  return { ...filing, steps, step, status };
};
// A decision on the Filing page or by the main account (filingPageDecision)
const decideOnFilingPage = (
  filing,
  caller,
  context,
  decision = "Approved",
) => ({
  ...filing,
  ...filingPageDecision(filing, caller, decision, context.now),
});

// ---- The same filings as the routes send them ----

const asJson = (value) => JSON.parse(JSON.stringify(value));

// GET /api/filing/approvals, one entry, for `viewer`
const onApprovals = (kind, stored, filer, viewer, context) => {
  const entry = approvalsEntry(
    kind,
    stored,
    filer,
    { _id: viewer.userId },
    context,
  );
  return entry
    ? asJson({ ...stored, employeeName: filer.name ?? null, ...entry })
    : null;
};
// GET /api/filing/user-leave-requests and /user-overtime-requests, one entry
const onOwnList = (kind, stored, filer, context) =>
  asJson({ ...stored, ...filingRead(kind, stored, filer, context) });
// GET /api/filing and /api/filing/overtime, one entry, for `caller`
const onFilingPage = (kind, { userId, ...stored }, filer, caller, context) => {
  const [employeeFirstName, employeeLastName] = filer.name.split(" ");
  return asJson({
    ...stored,
    employeeFirstName,
    employeeLastName,
    ...filingPageEntry(
      kind,
      { ...stored, userId },
      stored.status === "Pending" ? filer : null,
      caller,
      context,
    ),
  });
};

const texts = (filing, options) =>
  trailSteps(filing, { today: TODAY, ...options }).map((step) => step.text);
const states = (filing, options) =>
  trailSteps(filing, { today: TODAY, ...options }).map((step) => step.state);
// The tooltips: the day a step was decided (none on a step not decided yet)
const titles = (filing, options) =>
  trailSteps(filing, { today: TODAY, ...options }).map((step) => step.title);
// The Admin Filing page's view of an entry, read on TODAY
const pageView = (entry) => filingPageView(entry, { today: TODAY });
const pageTexts = (entry) => pageView(entry).steps.map((step) => step.text);

// Rowena's leave after Ramon approved it on Dec 3 (example 1, at step 2)
const rowenaAtStep2 = () => decide(leaveOf(rowena), rowena, ramon, onDec3());

describe("the words on screen", () => {
  test("the stages are named as the server names them", () => {
    expect(STAGE_LABELS).toEqual(approvals.STAGE_LABELS);
    expect(stageLabel("HrHead")).toBe("HR head");
    expect(stageLabel("Head")).toBe("Department head");
    expect(stageLabel("VicePresident")).toBe("Vice President");
  });

  test("the plan's texts, word for word", () => {
    expect(RELIEVER_HINTS).toEqual({
      recommended: "Recommended: pick a reliever to cover your work.",
      alsoApproves:
        "Your reliever also approves for you while you're on leave.",
      withoutReliever: "Without a reliever, filings wait until you're back.",
    });
    expect(FILING_TEXT).toMatchObject({
      waitingFilingPage: "Waiting: the Filing page",
      noChainDecide: "No approval steps: decide here",
      relieverGone: "Reliever: no longer active",
      editLocked: "Can't be edited after an approval.",
      trailSeparator: " › ",
    });
    // The long wording is gone
    const words = [FILING_TEXT, APPROVALS_TEXT, APPROVAL_TABS, RELIEVER_HINTS];
    expect(JSON.stringify(words)).not.toMatch(
      /decides for the chain|not reached|skipped|Decided by you|Reliever: none/,
    );
    expect(JSON.stringify(words)).not.toMatch(/Details|waiting for your/i);
    // The same words as the server's refusals
    expect(FILING_TEXT.filingPage).toBe(MESSAGES.filingPage);
    expect(RELIEVER_TEXT.label).toBe("Reliever");
  });

  test("the Approvals page has a Leave and an Overtime tab only", () => {
    expect(APPROVAL_TABS.map((tab) => [tab.key, tab.label])).toEqual([
      ["leave", "Leave"],
      ["overtime", "Overtime"],
    ]);
    expect(APPROVALS_TEXT).toMatchObject({
      title: "Approvals",
      waitingHeading: "To decide",
      decidedHeading: "Decided",
      approve: "Approve",
      disapprove: "Disapprove",
      loadFailed: "Could not load the approvals.",
    });
    // No sentence under the heading; one pair of empty texts for both tabs
    expect("intro" in APPROVALS_TEXT).toBe(false);
    expect(APPROVALS_TEXT.emptyWaiting).toBe("Nothing is waiting for you.");
    expect(APPROVALS_TEXT.emptyDecided).toBe("Nothing decided yet.");
    for (const tab of APPROVAL_TABS) {
      expect(Object.keys(tab)).toEqual(["key", "label"]);
    }
    // Approvers never edit a filing (Ayber, Dec 7)
    expect(JSON.stringify(APPROVALS_TEXT)).not.toMatch(/edit/i);
  });
});

describe("days are read in Manila time", () => {
  test("a day key reads as it is; a moment as the Manila day it fell on", () => {
    expect(dayText("2026-12-09", TODAY)).toBe("Dec 9");
    expect(dayText("2026-12-03T02:00:00.000Z", TODAY)).toBe("Dec 3");
    // 00:30 on Dec 8 in Manila is still Dec 7 in UTC
    expect(manilaDayKey("2026-12-07T16:30:00.000Z")).toBe("2026-12-08");
    expect(dayText("2026-12-07T16:30:00.000Z", TODAY)).toBe("Dec 8");
    expect(dayText("2026-12-07T15:59:00.000Z", TODAY)).toBe("Dec 7");
  });

  test("a day of another year says its year; a missing or bad day is blank", () => {
    expect(dayText("2025-12-09", TODAY)).toBe("Dec 9, 2025");
    expect(dayText("2026-12-31T16:00:00.000Z", TODAY)).toBe("Jan 1, 2027");
    expect(dayText(null, TODAY)).toBe("");
    expect(dayText("not a day", TODAY)).toBe("");
  });
});

describe("the step trail", () => {
  test("the plan's example: ✓ Ramon Domingo › Waiting: you › Vice President", () => {
    const entry = onApprovals(
      "leave",
      rowenaAtStep2(),
      rowena,
      maricel,
      contextFor(),
    );
    expect(entry.canDecide).toBe(true);
    expect(trailText(entry, { you: entry.canDecide, today: TODAY })).toBe(
      "✓ Ramon Domingo › Waiting: you › Vice President",
    );
    expect(states(entry, { you: true })).toEqual([
      "approved",
      "yours",
      "later",
    ]);
    // No step numbers, no days and no "approved" in the line: the day is the tooltip
    expect(titles(entry, { you: true })).toEqual([
      "Approved Dec 3",
      undefined,
      undefined,
    ]);
    expect(actingForText(entry.waiting, TODAY)).toBe("");
  });

  test("a new filing, for its step holder: Waiting: you, then the stages", () => {
    const entry = onApprovals(
      "leave",
      leaveOf(rowena),
      rowena,
      ramon,
      onDec3(),
    );
    expect(texts(entry, { you: entry.canDecide })).toEqual([
      "Waiting: you",
      "HR head",
      "Vice President",
    ]);
    expect(states(entry, { you: entry.canDecide })).toEqual([
      "yours",
      "later",
      "later",
    ]);
  });

  test("a waiting step that is someone else's names who it waits for", () => {
    // Ramon keeps Rowena's leave on his page after his approval
    const forRamon = onApprovals(
      "leave",
      rowenaAtStep2(),
      rowena,
      ramon,
      contextFor(),
    );
    expect(forRamon.canDecide).toBe(false);
    expect(texts(forRamon, { you: forRamon.canDecide })).toEqual([
      "✓ Ramon Domingo",
      "Waiting: Maricel Santos",
      "Vice President",
    ]);
    expect(states(forRamon)).toEqual(["approved", "waiting", "later"]);

    // The plan's hand check: Angelica's leave, approved by Maricel, shows step 2 with
    // Celia Navarro
    const leave = decide(leaveOf(angelica), angelica, maricel, onDec3());
    const forMaricel = onApprovals(
      "leave",
      leave,
      angelica,
      maricel,
      contextFor(),
    );
    expect(
      trailText(forMaricel, { you: forMaricel.canDecide, today: TODAY }),
    ).toBe("✓ Maricel Santos › Waiting: Celia Navarro");
  });

  test("a reliever acting: Waiting: you (for Maricel Santos); for the others Waiting: Paolo Garcia (for Maricel Santos)", () => {
    const context = maricelAway(paolo);
    const stored = rowenaAtStep2();
    const forPaolo = onApprovals("leave", stored, rowena, paolo, context);
    expect(forPaolo.canDecide).toBe(true);
    expect(actingForText(forPaolo.waiting, TODAY)).toBe(
      "for Maricel Santos (on leave until Dec 9)",
    );
    expect(texts(forPaolo, { you: forPaolo.canDecide })).toEqual([
      "✓ Ramon Domingo",
      "Waiting: you (for Maricel Santos)",
      "Vice President",
    ]);
    expect(relieverActs(forPaolo.waiting)).toBe(true);

    // Everyone else reads who decides it
    const forRamon = onApprovals("leave", stored, rowena, ramon, context);
    expect(texts(forRamon, { you: forRamon.canDecide })[1]).toBe(
      "Waiting: Paolo Garcia (for Maricel Santos)",
    );
    // Maricel herself, on leave, does not have it on her page
    expect(onApprovals("leave", stored, rowena, maricel, context)).toBeNull();
  });

  test("after the reliever's decision: ✓ Paolo Garcia (for Maricel Santos)", () => {
    const context = maricelAway(paolo);
    const stored = decide(rowenaAtStep2(), rowena, paolo, context);
    const forPaolo = onApprovals("leave", stored, rowena, paolo, context);
    expect(forPaolo.canDecide).toBe(false);
    expect(texts(forPaolo, { you: forPaolo.canDecide })).toEqual([
      "✓ Ramon Domingo",
      "✓ Paolo Garcia (for Maricel Santos)",
      "Waiting: Celia Navarro",
    ]);
    expect(trailText(forPaolo, { today: TODAY })).toBe(
      "✓ Ramon Domingo › ✓ Paolo Garcia (for Maricel Santos) › Waiting: Celia Navarro",
    );
    expect(titles(forPaolo)).toEqual([
      "Approved Dec 3",
      "Approved Dec 8",
      undefined,
    ]);
    // The filer's list and the Filing page read the same trail
    expect(texts(onOwnList("leave", stored, rowena, context))).toEqual(
      texts(forPaolo),
    );
    expect(texts(onFilingPage("leave", stored, rowena, RHEA, context))).toEqual(
      texts(forPaolo),
    );
  });

  test("a step decided late in the UTC day reads as the next Manila day", () => {
    // 00:30 on Dec 8 in Manila
    const context = contextFor({ now: new Date("2026-12-07T16:30:00.000Z") });
    const stored = decide(rowenaAtStep2(), rowena, maricel, context);
    const entry = onApprovals("leave", stored, rowena, maricel, context);
    expect(entry.steps[1].decidedAt).toBe("2026-12-07T16:30:00.000Z");
    expect(texts(entry)[1]).toBe("✓ Maricel Santos");
    expect(titles(entry)[1]).toBe("Approved Dec 8");
  });

  test("a disapproval ends the filing: the later steps are not shown", () => {
    // Example 2: Ramon disapproves Rowena's overtime
    const stored = decide(
      overtimeOf(rowena),
      rowena,
      ramon,
      onDec3(),
      "Disapproved",
    );
    const entry = onApprovals("overtime", stored, rowena, ramon, contextFor());
    expect([entry.status, entry.canDecide, entry.waiting]).toEqual([
      "Disapproved",
      false,
      null,
    ]);
    expect(entry.steps).toHaveLength(3);
    expect(texts(entry, { you: entry.canDecide })).toEqual(["✗ Ramon Domingo"]);
    expect(states(entry)).toEqual(["disapproved"]);
    expect(titles(entry)).toEqual(["Disapproved Dec 3"]);
  });

  test("decided on the Filing page or by the main account: ✓ Filing page, ✗ Main account; the skipped steps are not shown", () => {
    // Example 7: Maricel away with no reliever, an Admin decides on the Filing page
    const context = maricelAway(null);
    const stored = decideOnFilingPage(rowenaAtStep2(), RHEA, context);
    const entry = onFilingPage("leave", stored, rowena, RHEA, context);
    expect(entry.steps.map((step) => step.status)).toEqual([
      "Approved",
      "Approved",
      "Skipped",
    ]);
    expect(texts(entry)).toEqual(["✓ Ramon Domingo", "✓ Filing page"]);
    expect(states(entry)).toEqual(["approved", "approved"]);
    // The tooltip keeps the day, and which step was decided there
    expect(titles(entry)).toEqual([
      "Approved Dec 3",
      "Approved Dec 8 (HR head step)",
    ]);

    // The main account disapproves at step 1
    const byMain = decideOnFilingPage(
      overtimeOf(rowena),
      MAIN,
      contextFor(),
      "Disapproved",
    );
    const ownEntry = onOwnList("overtime", byMain, rowena, contextFor());
    expect(texts(ownEntry)).toEqual(["✗ Main account"]);
    expect(titles(ownEntry)).toEqual([
      "Disapproved Dec 8 (Department head step)",
    ]);
    // The main account approves at step 1
    const approvedByMain = decideOnFilingPage(
      overtimeOf(rowena),
      MAIN,
      contextFor(),
    );
    expect(
      texts(onOwnList("overtime", approvedByMain, rowena, contextFor())),
    ).toEqual(["✓ Main account"]);
    // An Admin disapproves on the Filing page
    const refused = decideOnFilingPage(
      rowenaAtStep2(),
      RHEA,
      context,
      "Disapproved",
    );
    const refusedEntry = onFilingPage("leave", refused, rowena, RHEA, context);
    expect(texts(refusedEntry)).toEqual(["✓ Ramon Domingo", "✗ Filing page"]);
  });

  test("one person approving two steps in one action: same person, in the tooltip", () => {
    // Example 18: Angelica's approver is Paolo, who is also the reliever on Maricel's leave
    const withApprover = { ...angelica, approverId: paolo.userId };
    const context = contextFor({
      people: replace(PEOPLE, withApprover),
      leaves: [awayLeave(maricel, paolo.userId)],
    });
    const stored = decide(
      leaveOf(withApprover, context),
      withApprover,
      paolo,
      context,
    );
    const entry = onApprovals("leave", stored, withApprover, paolo, context);
    expect(texts(entry, { you: entry.canDecide })).toEqual([
      "✓ Paolo Garcia",
      "✓ Paolo Garcia (for Maricel Santos)",
      "Waiting: Celia Navarro",
    ]);
    expect(titles(entry)).toEqual([
      "Approved Dec 8",
      "Approved Dec 8 (same person)",
      undefined,
    ]);
  });

  test("the President deciding for a Vice President on leave is not called a reliever", () => {
    // Example 9 with Celia away: Ramon's own leave goes to the VP only
    const context = contextFor({ leaves: [awayLeave(celia, angelica.userId)] });
    const stored = leaveOf(ramon, context);
    const forGregorio = onApprovals("leave", stored, ramon, gregorio, context);
    expect(forGregorio.canDecide).toBe(true);
    expect(relieverActs(forGregorio.waiting)).toBe(false);
    expect(actingForText(forGregorio.waiting, TODAY)).toBe(
      "for Celia Navarro (on leave until Dec 9)",
    );
    expect(texts(forGregorio, { you: true })).toEqual([
      "Waiting: you (for Celia Navarro)",
    ]);
    expect(filerStepLine(onOwnList("leave", stored, ramon, context))).toBe(
      "Waiting: Gregorio Esguerra, for Celia Navarro (step 1 of 1)",
    );
    const page = onFilingPage("leave", stored, ramon, RHEA, context);
    expect(pageTexts(page)).toEqual([
      "Waiting: Gregorio Esguerra (for Celia Navarro)",
    ]);
    expect(JSON.stringify([texts(page), pageView(page)])).not.toMatch(
      /reliever/i,
    );

    const decided = decide(stored, ramon, gregorio, context);
    expect(texts(onOwnList("leave", decided, ramon, context))).toEqual([
      "✓ Gregorio Esguerra (for Celia Navarro)",
    ]);
  });

  test("a step nobody can act on names its holder, else the Filing page", () => {
    // Example 7: Maricel away, no reliever
    const away = maricelAway(null);
    const stuck = onOwnList("leave", rowenaAtStep2(), rowena, away);
    expect(stuck.waiting).toMatchObject({ actor: null, actingFor: null });
    expect(texts(stuck)[1]).toBe("Waiting: Maricel Santos");

    // Operations has no head: nobody holds step 1
    const headless = contextFor({
      dropdown: { ...DROPDOWN, departmentHeads: { HR: maricel.userId } },
    });
    const noHolder = onOwnList("overtime", overtimeOf(oscar), oscar, headless);
    expect(noHolder.waiting).toMatchObject({ holder: null, actor: null });
    expect(texts(noHolder)[0]).toBe("Waiting: the Filing page");
    expect(states(noHolder)).toEqual(["waiting", "later", "later"]);
    // As the server's refusals name them: who acts, else the holder, else the Filing page
    for (const entry of [stuck, noHolder]) {
      expect(waitingWho(entry.waiting)).toBe(waitingName(entry.waiting));
    }
    expect(
      waitingWho({ step: 1, stage: "HrHead", holder: { name: null } }),
    ).toBe("the HR head");
  });

  test("someone no longer active is named by the stage", () => {
    // Ramon approved, then resigned: his name is no longer sent
    const withoutRamon = contextFor({
      people: PEOPLE.filter((one) => one !== ramon),
    });
    const entry = onOwnList("leave", rowenaAtStep2(), rowena, withoutRamon);
    expect(entry.steps[0].decidedByName).toBeNull();
    expect(texts(entry)[0]).toBe("✓ Department head");
    expect(titles(entry)[0]).toBe("Approved Dec 3");

    // Paolo decided for Maricel, who then resigned
    const decided = decide(rowenaAtStep2(), rowena, paolo, maricelAway(paolo));
    const withoutMaricel = contextFor({
      people: PEOPLE.filter((one) => one !== maricel),
    });
    const later = onOwnList("leave", decided, rowena, withoutMaricel);
    expect(later.steps[1].actingForName).toBeNull();
    expect(texts(later)[1]).toBe("✓ Paolo Garcia (for the HR head)");
  });

  test("a filing with no chain has no trail", () => {
    const own = onOwnList("leave", leaveOf(gregorio), gregorio, contextFor());
    expect([own.steps, own.step, own.waiting]).toEqual([[], 0, null]);
    expect(trailSteps(own)).toEqual([]);
    expect(trailText(own)).toBe("");
    expect(trailSteps(null)).toEqual([]);
  });
});

describe("the employee Filing list", () => {
  test("Waiting: the step holder (step 1 of 3), then (step 2 of 3)", () => {
    const first = onOwnList("leave", leaveOf(rowena), rowena, onDec3());
    expect(filerStepLine(first)).toBe("Waiting: Ramon Domingo (step 1 of 3)");
    const second = onOwnList("leave", rowenaAtStep2(), rowena, contextFor());
    expect(filerStepLine(second)).toBe(
      "Waiting: Maricel Santos (step 2 of 3)",
    );
    // The plan's hand check: Angelica's leave has two steps
    const hr = onOwnList("leave", leaveOf(angelica), angelica, onDec3());
    expect(filerStepLine(hr)).toBe("Waiting: Maricel Santos (step 1 of 2)");
    const overtime = onOwnList(
      "overtime",
      overtimeOf(rowena),
      rowena,
      onDec3(),
    );
    expect(filerStepLine(overtime)).toBe(
      "Waiting: Ramon Domingo (step 1 of 3)",
    );
  });

  test("while a reliever acts: Waiting: Paolo Garcia, for Maricel Santos (step 2 of 3)", () => {
    const entry = onOwnList(
      "leave",
      rowenaAtStep2(),
      rowena,
      maricelAway(paolo),
    );
    expect(filerStepLine(entry)).toBe(
      "Waiting: Paolo Garcia, for Maricel Santos (step 2 of 3)",
    );
  });

  test("with nobody able to act: the holder, else the Filing page", () => {
    const stuck = onOwnList(
      "leave",
      rowenaAtStep2(),
      rowena,
      maricelAway(null),
    );
    expect(filerStepLine(stuck)).toBe("Waiting: Maricel Santos (step 2 of 3)");

    const headless = contextFor({
      dropdown: { ...DROPDOWN, departmentHeads: { HR: maricel.userId } },
    });
    const noHolder = onOwnList("leave", leaveOf(oscar), oscar, headless);
    expect(filerStepLine(noHolder)).toBe("Waiting: the Filing page");
  });

  test("a filing with no chain waits for the Filing page; a decided one has no line", () => {
    const own = onOwnList("leave", leaveOf(gregorio), gregorio, contextFor());
    expect(filerStepLine(own)).toBe("Waiting: the Filing page");

    const disapproved = decide(
      leaveOf(rowena),
      rowena,
      ramon,
      onDec3(),
      "Disapproved",
    );
    expect(
      filerStepLine(onOwnList("leave", disapproved, rowena, contextFor())),
    ).toBe("");
    expect(filerStepLine(null)).toBe("");
  });

  test("Reliever: the name, or no longer active; no line with none picked, or for overtime", () => {
    const named = leaveOf(rowena, onDec3(), { relieverId: oscar.userId });
    expect(relieverLine(onOwnList("leave", named, rowena, contextFor()))).toBe(
      "Reliever: Oscar Lim",
    );
    expect(
      relieverLine(onOwnList("leave", leaveOf(rowena), rowena, contextFor())),
    ).toBe("");
    const withoutOscar = contextFor({
      people: PEOPLE.filter((one) => one !== oscar),
    });
    expect(relieverLine(onOwnList("leave", named, rowena, withoutOscar))).toBe(
      "Reliever: no longer active",
    );
    expect(
      relieverLine(
        onOwnList("overtime", overtimeOf(rowena), rowena, contextFor()),
      ),
    ).toBe("");
    // The Approvals page and the Filing page read the same line
    expect(
      relieverLine(onApprovals("leave", named, rowena, ramon, onDec3())),
    ).toBe("Reliever: Oscar Lim");
    expect(
      relieverLine(
        onFilingPage("leave", leaveOf(rowena), rowena, RHEA, onDec3()),
      ),
    ).toBe("");
  });

  test("the lines under a row, in order: the step, the reliever, why Edit is gone", () => {
    const named = leaveOf(rowena, onDec3(), { relieverId: oscar.userId });
    expect(filerLines(onOwnList("leave", named, rowena, onDec3()))).toEqual([
      { key: "step", text: "Waiting: Ramon Domingo (step 1 of 3)" },
      { key: "reliever", text: "Reliever: Oscar Lim" },
    ]);
    const atStep2 = decide(named, rowena, ramon, onDec3());
    expect(
      filerLines(onOwnList("leave", atStep2, rowena, contextFor())),
    ).toEqual([
      { key: "step", text: "Waiting: Maricel Santos (step 2 of 3)" },
      { key: "reliever", text: "Reliever: Oscar Lim" },
      { key: "lock", text: "Can't be edited after an approval." },
    ]);
    // With no reliever picked there is no reliever line
    expect(
      filerLines(onOwnList("leave", rowenaAtStep2(), rowena, contextFor())),
    ).toEqual([
      { key: "step", text: "Waiting: Maricel Santos (step 2 of 3)" },
      { key: "lock", text: "Can't be edited after an approval." },
    ]);
    // An approved leave keeps its reliever line; a disapproved one has no lines
    const approved = decide(
      leaveOf(ramon, onDec3(), { relieverId: rowena.userId }),
      ramon,
      celia,
      onDec3(),
    );
    expect(
      filerLines(onOwnList("leave", approved, ramon, contextFor())),
    ).toEqual([{ key: "reliever", text: "Reliever: Rowena Aquino" }]);
    const disapproved = decide(named, rowena, ramon, onDec3(), "Disapproved");
    expect(
      filerLines(onOwnList("leave", disapproved, rowena, contextFor())),
    ).toEqual([]);
    // Overtime has no reliever line
    expect(
      filerLines(onOwnList("overtime", overtimeOf(rowena), rowena, onDec3())),
    ).toEqual([
      { key: "step", text: "Waiting: Ramon Domingo (step 1 of 3)" },
    ]);
    expect(filerLines(null)).toEqual([]);
  });

  test("Edit shows only until a step approves the filing, as the server allows it", () => {
    const fresh = leaveOf(rowena);
    expect([canEditFiling(asJson(fresh)), editLockText(asJson(fresh))]).toEqual(
      [true, ""],
    );
    const approved = asJson(rowenaAtStep2());
    expect(approvedAtStep(approved)).toBe(firstApprovedStep(approved));
    expect(canEditFiling(approved)).toBe(false);
    expect(editLockText(approved)).toBe("Can't be edited after an approval.");
    expect(MESSAGES.editAfterApproval("leave", approvedAtStep(approved))).toBe(
      "This leave was already approved at step 1, so it can't be edited. Delete it and file again.",
    );
    // A decided filing has no Edit and no note; one stored without a chain can be edited
    const done = asJson(decide(leaveOf(ramon), ramon, celia, onDec3()));
    expect([done.status, canEditFiling(done), editLockText(done)]).toEqual([
      "Approved",
      false,
      "",
    ]);
    expect(canEditFiling({ status: "Pending" })).toBe(true);
  });
});

describe("the Admin Filing page", () => {
  test("while the holder can act: only the trail; no buttons for an Admin, the main account's on every Pending row", () => {
    const stored = leaveOf(rowena);
    const forAdmin = onFilingPage("leave", stored, rowena, RHEA, onDec3());
    expect(forAdmin.canDecide).toBe(false);
    expect(pageView(forAdmin)).toEqual({
      steps: [
        { place: 1, state: "waiting", text: "Waiting: Ramon Domingo" },
        { place: 2, state: "later", text: "HR head" },
        { place: 3, state: "later", text: "Vice President" },
      ],
      buttons: false,
    });
    const forMain = onFilingPage("leave", stored, rowena, MAIN, onDec3());
    expect(forMain.canDecide).toBe(true);
    expect(pageView(forMain)).toEqual({
      steps: pageView(forAdmin).steps,
      buttons: true,
    });
    // No separate "Waiting for ..." line and no mark next to the main account's buttons
    expect(Object.keys(pageView(forMain))).toEqual(["steps", "buttons"]);
    expect(JSON.stringify(pageView(forMain))).not.toMatch(/chain/i);
  });

  test("while a reliever acts: Waiting: Paolo Garcia (for Maricel Santos)", () => {
    const context = maricelAway(paolo);
    const stored = overtimeOf(rowena);
    const atStep2 = decide(stored, rowena, ramon, onDec3());
    const forAdmin = onFilingPage("overtime", atStep2, rowena, RHEA, context);
    expect(pageTexts(forAdmin)).toEqual([
      "✓ Ramon Domingo",
      "Waiting: Paolo Garcia (for Maricel Santos)",
      "Vice President",
    ]);
    expect(pageView(forAdmin).buttons).toBe(false);
    const forMain = onFilingPage("overtime", atStep2, rowena, MAIN, context);
    expect(pageTexts(forMain)).toEqual(pageTexts(forAdmin));
    expect(pageView(forMain).buttons).toBe(true);
  });

  test("a step nobody can act on: Maricel Santos can't act now: decide here, with the buttons", () => {
    const context = maricelAway(null);
    const stored = rowenaAtStep2();
    const forAdmin = onFilingPage("leave", stored, rowena, RHEA, context);
    expect(forAdmin.canDecide).toBe(true);
    expect(pageView(forAdmin)).toEqual({
      steps: [
        {
          place: 1,
          state: "approved",
          text: "✓ Ramon Domingo",
          title: "Approved Dec 3",
        },
        {
          place: 2,
          state: "stuck",
          text: "Maricel Santos can't act now: decide here",
        },
        { place: 3, state: "later", text: "Vice President" },
      ],
      buttons: true,
    });
    const forMain = onFilingPage("leave", stored, rowena, MAIN, context);
    expect(pageView(forMain)).toEqual(pageView(forAdmin));
    // Only the Filing page says "decide here": the Approvals page names the holder
    expect(texts(forAdmin)[1]).toBe("Waiting: Maricel Santos");
    // A caller with no buttons is not told to decide
    expect(pageTexts({ ...forAdmin, canDecide: false })[1]).toBe(
      "Maricel Santos can't act now",
    );

    // Nobody holds step 1
    const headless = contextFor({
      dropdown: { ...DROPDOWN, departmentHeads: { HR: maricel.userId } },
    });
    const noHolder = onFilingPage(
      "overtime",
      overtimeOf(oscar),
      oscar,
      RHEA,
      headless,
    );
    expect(pageTexts(noHolder)).toEqual([
      "Nobody can act: decide here",
      "HR head",
      "Vice President",
    ]);
    expect(pageView(noHolder).steps[0].state).toBe("stuck");
    expect(pageView(noHolder).buttons).toBe(true);
  });

  test("a filing with no chain (the President's own) is decided there", () => {
    const stored = leaveOf(gregorio);
    for (const caller of [RHEA, MAIN]) {
      const entry = onFilingPage(
        "leave",
        stored,
        gregorio,
        caller,
        contextFor(),
      );
      expect([entry.steps, entry.waiting, entry.canDecide]).toEqual([
        [],
        null,
        true,
      ]);
      expect(pageView(entry)).toEqual({
        steps: [
          { place: 1, state: "stuck", text: "No approval steps: decide here" },
        ],
        buttons: true,
      });
      // Only on the Filing page
      expect(trailSteps(entry)).toEqual([]);
    }
  });

  test("a decided filing with no stored steps has no line at all", () => {
    // Decided before filings had a chain
    const { steps, step, ...old } = leaveOf(rowena, onDec3(), {
      status: "Approved",
    });
    expect([steps.length, step]).toEqual([3, 1]);
    for (const caller of [RHEA, MAIN]) {
      const entry = onFilingPage("leave", old, rowena, caller, contextFor());
      expect("steps" in entry || "step" in entry).toBe(false);
      expect([entry.waiting, entry.canDecide]).toEqual([null, false]);
      expect(pageView(entry)).toEqual({ steps: [], buttons: false });
      expect(trailSteps(entry)).toEqual([]);
    }
    // The President's own, once decided there
    const own = decideOnFilingPage(leaveOf(gregorio), RHEA, contextFor());
    expect(
      pageView(onFilingPage("leave", own, gregorio, RHEA, contextFor())),
    ).toEqual({ steps: [], buttons: false });
  });

  test("a decided filing shows its trail and no buttons, for anyone", () => {
    const approved = decide(leaveOf(ramon), ramon, celia, onDec3());
    const disapproved = decide(
      overtimeOf(rowena),
      rowena,
      ramon,
      onDec3(),
      "Disapproved",
    );
    for (const caller of [RHEA, MAIN]) {
      const done = onFilingPage("leave", approved, ramon, caller, contextFor());
      expect(pageView(done).buttons).toBe(false);
      expect(pageTexts(done)).toEqual(["✓ Celia Navarro"]);
      const refused = onFilingPage(
        "overtime",
        disapproved,
        rowena,
        caller,
        contextFor(),
      );
      expect(pageView(refused).buttons).toBe(false);
      expect(pageTexts(refused)).toEqual(["✗ Ramon Domingo"]);
    }
  });
});

describe("the leave form's reliever picker", () => {
  // `stepHolder` as GET /api/filing/leave-form answers it
  const formOf = (who, context = contextFor()) =>
    asJson(leaveFormInfo(who, context));
  const picked = String(paolo.userId);

  test("the four hint cases (decision 13, decided ff): one short line at most", () => {
    const employee = formOf(rowena);
    const holder = formOf(maricel);
    expect([employee.stepHolder, holder.stepHolder]).toEqual([false, true]);

    // 1. Not a step holder, blank: the gentle hint
    expect(relieverHint({ ...employee, relieverId: "" })).toBe(
      "Recommended: pick a reliever to cover your work.",
    );
    // 2. Not a step holder, a reliever picked: nothing
    expect(relieverHint({ ...employee, relieverId: picked })).toBe("");
    // 3. A step holder, a reliever picked: what the reliever also does
    expect(relieverHint({ ...holder, relieverId: picked })).toBe(
      "Your reliever also approves for you while you're on leave.",
    );
    // 4. A step holder, blank: what waits without one (and not the gentle hint too)
    expect(relieverHint({ ...holder, relieverId: "" })).toBe(
      "Without a reliever, filings wait until you're back.",
    );
  });

  test("who is a step holder: a head, the HR head, an approver; not the VP or the President", () => {
    const withApprover = { ...angelica, approverId: paolo.userId };
    const context = contextFor({ people: replace(PEOPLE, withApprover) });
    expect(formOf(ramon).stepHolder).toBe(true);
    expect(formOf(paolo, context).stepHolder).toBe(true);
    for (const who of [celia, gregorio, angelica]) {
      expect(formOf(who).stepHolder).toBe(false);
      // Blank, they only get the gentle hint
      expect(relieverHint({ ...formOf(who), relieverId: "" })).toBe(
        RELIEVER_HINTS.recommended,
      );
    }
  });

  test("with nobody to pick, the picker does not recommend picking", () => {
    expect(
      relieverHint({ stepHolder: false, relieverId: "", hasOptions: false }),
    ).toBe("");
    expect(
      relieverHint({ stepHolder: true, relieverId: "", hasOptions: false }),
    ).toBe(RELIEVER_HINTS.withoutReliever);
    expect(relieverHint()).toBe(RELIEVER_HINTS.recommended);
  });

  test("the choices: None first, then the server's options, the default reliever first", () => {
    const withDefault = { ...rowena, relieverId: ramon.userId };
    const context = contextFor({ people: replace(PEOPLE, withDefault) });
    const options = asJson(relieverOptions(withDefault, context.people));
    expect(relieverChoices(options)).toEqual([
      { value: "", label: "None" },
      { value: String(ramon.userId), label: "Ramon Domingo" },
      { value: String(oscar.userId), label: "Oscar Lim" },
    ]);
    // The form prefills the default reliever, which is one of the choices
    expect(formOf(withDefault, context).defaultRelieverId).toBe(
      String(ramon.userId),
    );
    expect(relieverChoices(null)).toEqual([{ value: "", label: "None" }]);
  });

  test("on an edit, a stored reliever who is no longer an option stays as a choice", () => {
    const options = asJson(relieverOptions(rowena, PEOPLE));
    const gone = {
      relieverId: String(paolo.userId),
      relieverName: "Paolo Garcia",
    };
    expect(relieverChoices(options, gone)[1]).toEqual({
      value: String(paolo.userId),
      label: "Paolo Garcia (no longer available)",
    });
    expect(
      relieverChoices(options, { relieverId: String(paolo.userId) })[1].label,
    ).toBe("The reliever on this leave (no longer available)");
    // One who is still an option is listed once
    const still = {
      relieverId: String(oscar.userId),
      relieverName: "Oscar Lim",
    };
    expect(relieverChoices(options, still)).toEqual(relieverChoices(options));
  });

  test("what the form sends: a new leave its pick; an edit only a change, blank to clear", () => {
    expect(relieverBody(picked)).toEqual({ relieverId: picked });
    expect(relieverBody("")).toEqual({});
    expect(relieverBody(picked, { isEdit: true, stored: picked })).toEqual({});
    expect(relieverBody("", { isEdit: true, stored: "" })).toEqual({});
    expect(relieverBody("", { isEdit: true, stored: picked })).toEqual({
      relieverId: "",
    });
    expect(
      relieverBody(String(oscar.userId), { isEdit: true, stored: picked }),
    ).toEqual({ relieverId: String(oscar.userId) });
    expect(relieverBody(picked, { isEdit: true })).toEqual({
      relieverId: picked,
    });
  });
});

describe("the Approvals page", () => {
  test("each tab: the filings waiting for the caller first, then the ones they decided", () => {
    const waiting = onApprovals(
      "leave",
      leaveOf(rowena),
      rowena,
      ramon,
      contextFor(),
    );
    const decided = onApprovals(
      "leave",
      rowenaAtStep2(),
      rowena,
      ramon,
      contextFor(),
    );
    const split = splitApprovals([decided, waiting]);
    expect(split.waiting.map((entry) => entry._id)).toEqual([waiting._id]);
    expect(split.decided.map((entry) => entry._id)).toEqual([decided._id]);
    expect(splitApprovals(undefined)).toEqual({ waiting: [], decided: [] });
  });

  test("who filed it and what", () => {
    const leave = onApprovals(
      "leave",
      leaveOf(rowena),
      rowena,
      ramon,
      onDec3(),
    );
    expect(filedBy(leave)).toBe("Rowena Aquino");
    expect(filingWhat("leave", leave)).toBe("Vacation Leave, Dec 14–16, 2026");
    const overtime = onApprovals(
      "overtime",
      overtimeOf(rowena),
      rowena,
      ramon,
      onDec3(),
    );
    expect(filingWhat("overtime", overtime)).toBe(
      "Overtime on Dec 1, 2026, 18:00 to 20:00",
    );
    expect(filedBy({ employeeName: null })).toBe("Unknown employee");
  });

  test("the decide window names the filer and the filing", () => {
    const leave = onApprovals(
      "leave",
      leaveOf(rowena),
      rowena,
      ramon,
      onDec3(),
    );
    expect(decideWindow("leave", leave, "Approved", TODAY)).toEqual({
      title: "Approve Leave",
      question: "Approve this leave request filed by Rowena Aquino?",
      what: "Vacation Leave, Dec 14–16, 2026",
      actingFor: "",
      endsChain: "",
      confirm: "Approve",
      cancel: "Cancel",
    });
    const overtime = onApprovals(
      "overtime",
      overtimeOf(rowena),
      rowena,
      ramon,
      onDec3(),
    );
    expect(decideWindow("overtime", overtime, "Disapproved", TODAY)).toEqual({
      title: "Disapprove Overtime",
      question: "Disapprove this overtime request filed by Rowena Aquino?",
      what: "Overtime on Dec 1, 2026, 18:00 to 20:00",
      actingFor: "",
      endsChain: "",
      confirm: "Disapprove",
      cancel: "Cancel",
    });
  });

  test("the decide window of a reliever: for Maricel Santos (on leave until Dec 9)", () => {
    const entry = onApprovals(
      "leave",
      rowenaAtStep2(),
      rowena,
      paolo,
      maricelAway(paolo),
    );
    expect(decideWindow("leave", entry, "Approved", TODAY)).toMatchObject({
      title: "Approve Leave",
      question: "Approve this leave request filed by Rowena Aquino?",
      actingFor: "for Maricel Santos (on leave until Dec 9)",
    });
    expect(decideWindow("leave", entry, "Disapproved", TODAY).actingFor).toBe(
      "for Maricel Santos (on leave until Dec 9)",
    );
  });

  test("the message after a decision, from the decide route's reply", () => {
    // PATCH .../status answers { application, step, done }
    const reply = (stored) =>
      asJson({
        application: stored,
        step: stored.step,
        done: stored.status !== "Pending",
      });
    const atStep2 = rowenaAtStep2();
    expect(decidedMessage("Approved", reply(atStep2))).toBe(
      "Approved. Now at step 2 of 3.",
    );
    // Paolo approves step 2 for Maricel: it moves to the last step
    const atStep3 = decide(atStep2, rowena, paolo, maricelAway(paolo));
    expect(decidedMessage("Approved", reply(atStep3))).toBe(
      "Approved. Now at step 3 of 3.",
    );
    const last = decide(leaveOf(ramon), ramon, celia, onDec3());
    expect(decidedMessage("Approved", reply(last))).toBe(
      "Approved. That was the last step.",
    );
    const refused = decide(
      overtimeOf(rowena),
      rowena,
      ramon,
      onDec3(),
      "Disapproved",
    );
    expect(decidedMessage("Disapproved", reply(refused))).toBe("Disapproved.");
    // A reply without step figures
    expect(decidedMessage("Approved", {})).toBe("Approved.");
  });
});

// ---- The main account's Approvals (Super Admin brief, decision 1(b), PR SA2) ----
// GET /api/filing/approvals as the main account (SA1 rule 2, proved in
// superAdminApprovals.test.js): every Pending filing, `canDecide` while Pending, and the
// ones it decided. Its decision is the Filing page's (FC8), which ends the chain.

// One entry of the main account's list
const onMainApprovals = (kind, stored, filer, context) => {
  const entry = approvalsEntry(kind, stored, filer, MAIN, context);
  return entry
    ? asJson({ ...stored, employeeName: filer.name ?? null, ...entry })
    : null;
};
const mainTexts = (entry) =>
  approvalsTrail(entry, { mainAccount: true, today: TODAY }).map(
    (step) => step.text,
  );

describe("the main account's Approvals (SA2)", () => {
  test("who sees the page: the main account always, an employee with approves, never an Admin account", () => {
    expect(showsApprovals({ role: "Super Admin", approves: true })).toBe(true);
    // Its menu does not wait on the flag (decided ii: always shown)
    expect(showsApprovals({ role: "Super Admin" })).toBe(true);
    expect(showsApprovals({ role: "Employee", approves: true })).toBe(true);
    expect(showsApprovals({ role: "Employee", approves: false })).toBe(false);
    expect(showsApprovals({ role: "Employee" })).toBe(false);
    // An Admin account never, even with a true flag (decided i)
    expect(showsApprovals({ role: "Admin", approves: true })).toBe(false);
    expect(showsApprovals({ role: "Admin", approves: false })).toBe(false);
    expect(showsApprovals(null)).toBe(false);
    expect(isMainAccountView({ role: "Super Admin" })).toBe(true);
    expect(isMainAccountView({ role: "Admin" })).toBe(false);
    expect(isMainAccountView({ role: "Employee", approves: true })).toBe(false);
  });

  test("Rowena's leave at step 2: To decide, \"Waiting: Maricel Santos\" in the trail", () => {
    const entry = onMainApprovals("leave", rowenaAtStep2(), rowena, contextFor());
    expect(entry.canDecide).toBe(true);
    expect(splitApprovals([entry]).waiting).toHaveLength(1);
    expect(filedBy(entry)).toBe("Rowena Aquino");
    expect(mainTexts(entry)).toEqual([
      "✓ Ramon Domingo",
      "Waiting: Maricel Santos",
      "Vice President",
    ]);
    // Never "Waiting: you": the step is Maricel's
    expect(mainTexts(entry).join(" ")).not.toContain("you");
  });

  test("the decide window adds \"This ends the chain: the later steps are skipped.\"", () => {
    const entry = onMainApprovals("leave", rowenaAtStep2(), rowena, contextFor());
    expect(
      decideWindow("leave", entry, "Approved", TODAY, { mainAccount: true }),
    ).toEqual({
      title: "Approve Leave",
      question: "Approve this leave request filed by Rowena Aquino?",
      what: "Vacation Leave, Dec 14–16, 2026",
      actingFor: "",
      endsChain: "This ends the chain: the later steps are skipped.",
      confirm: "Approve",
      cancel: "Cancel",
    });
    expect(
      decideWindow("leave", entry, "Disapproved", TODAY, { mainAccount: true })
        .endsChain,
    ).toBe(MAIN_ACCOUNT_TEXT.endsChain);
    // An employee's window has no such line
    const forRamon = onApprovals("leave", leaveOf(rowena), rowena, ramon, onDec3());
    expect(decideWindow("leave", forRamon, "Approved", TODAY).endsChain).toBe("");
  });

  test("while Paolo acts for Maricel: his name in the trail, no \"for Maricel\" in the window", () => {
    const entry = onMainApprovals(
      "leave",
      rowenaAtStep2(),
      rowena,
      maricelAway(paolo),
    );
    expect(mainTexts(entry)).toEqual([
      "✓ Ramon Domingo",
      "Waiting: Paolo Garcia (for Maricel Santos)",
      "Vice President",
    ]);
    expect(
      decideWindow("leave", entry, "Approved", TODAY, { mainAccount: true }),
    ).toMatchObject({
      actingFor: "",
      endsChain: "This ends the chain: the later steps are skipped.",
    });
  });

  test("nobody can act, and the President's own filing: the Filing page's words", () => {
    const stuck = onMainApprovals(
      "leave",
      rowenaAtStep2(),
      rowena,
      maricelAway(null),
    );
    expect(mainTexts(stuck)).toEqual([
      "✓ Ramon Domingo",
      "Maricel Santos can't act now: decide here",
      "Vice President",
    ]);
    const own = onMainApprovals("leave", leaveOf(gregorio), gregorio, contextFor());
    expect(own.canDecide).toBe(true);
    expect(mainTexts(own)).toEqual(["No approval steps: decide here"]);
    // Nothing to skip: no chain
    expect(endsChainText(own)).toBe("");
  });

  test("at the last step there is nothing left to skip", () => {
    // Ramon's own leave waits on Celia, its only step
    const last = onMainApprovals("leave", leaveOf(ramon), ramon, onDec3());
    expect(last.canDecide).toBe(true);
    expect(mainTexts(last)).toEqual(["Waiting: Celia Navarro"]);
    expect(endsChainText(last)).toBe("");
    // Rowena's overtime at step 1 of 3: two steps to skip
    const overtime = onMainApprovals(
      "overtime",
      overtimeOf(rowena),
      rowena,
      onDec3(),
    );
    expect(endsChainText(overtime)).toBe(MAIN_ACCOUNT_TEXT.endsChain);
  });

  test("after its Approve: Decided, \"✓ Main account\", the later step left out", () => {
    const decided = decideOnFilingPage(rowenaAtStep2(), MAIN, contextFor());
    expect(decided.status).toBe("Approved");
    const entry = onMainApprovals("leave", decided, rowena, contextFor());
    expect(entry.canDecide).toBe(false);
    expect(splitApprovals([entry]).decided).toHaveLength(1);
    expect(mainTexts(entry)).toEqual(["✓ Ramon Domingo", "✓ Main account"]);
    expect(
      approvalsTrail(entry, { mainAccount: true, today: TODAY }).map(
        (step) => step.title,
      ),
    ).toEqual(["Approved Dec 3", "Approved Dec 8 (HR head step)"]);
    // The decide route answers the saved filing (the Filing page's shape), so the
    // message is the short one
    expect(decidedMessage("Approved", asJson(decided))).toBe("Approved.");
    expect(decidedMessage("Disapproved", asJson(decided))).toBe("Disapproved.");
  });

  test("an employee's trail is as it was", () => {
    const entry = onApprovals("leave", rowenaAtStep2(), rowena, maricel, contextFor());
    expect(approvalsTrail(entry, { today: TODAY })).toEqual(
      trailSteps(entry, { you: true, today: TODAY }),
    );
    expect(approvalsTrail(entry, { today: TODAY })[1].text).toBe("Waiting: you");
  });

  test("its words", () => {
    expect(MAIN_ACCOUNT_TEXT).toEqual({
      endsChain: "This ends the chain: the later steps are skipped.",
      emptyWaiting: "Nothing is waiting.",
    });
    // The employees' words are unchanged
    expect(APPROVALS_TEXT.emptyWaiting).toBe("Nothing is waiting for you.");
  });
});
