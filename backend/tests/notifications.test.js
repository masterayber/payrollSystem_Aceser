// The notification bell's rules on plain objects (plan "notification bell", 2026-12-18,
// PR N1; utils/notifications.js and approvalCounts in utils/filingApproval.js):
// - rule 1: a filing's final Approved or Disapproved stores one update for its filer; a
//   middle step none
// - rule 2: a pay change returned, approved or rejected stores one update for whoever
//   sent that round
// - rule 3: none for the person who decided (choice c) or an account not Active (d)
// - rules 6 and 7: sign-ups and filings nobody can approve, only with the right tick
// - rule 8: the main account's count never holds filings someone can act on
// - rule 9: the badge is the waiting counts plus the unread updates
// The routes, the reads and rules 4, 5, 10 and 11 are notificationsApi.test.js. The
// sample company is the plan's: Rowena Aquino files, Ramon Domingo heads Operations,
// Maricel Santos is the HR head, Celia Navarro the Vice President.
const mongoose = require("mongoose");

const { STAGES } = require("../config/approvals");
const { buildFilingChain } = require("../utils/filingChain");
const { approvalCounts } = require("../utils/filingApproval");
const {
  LINKS,
  WAITING_KINDS,
  shortDay,
  filingUpdate,
  payChangeUpdate,
  receivesUpdates,
  seesSignUps,
  seesNobodyCanAct,
  waitingRows,
  badgeOf,
  updateView,
  readUpTo,
} = require("../utils/notifications");

const id = () => new mongoose.Types.ObjectId();
const day = (key) => new Date(`${key}T00:00:00Z`);

const MAIN_ACCOUNT = { _id: id(), role: "Super Admin" };
const anAdmin = (pageAccess) => ({ _id: id(), role: "Admin", pageAccess });
const anEmployee = () => ({ _id: id(), role: "Employee" });

// ---- Rule 1 ----

describe("rule 1: a filing's final answer stores one update for its filer", () => {
  const rowena = id();
  const ramon = id();
  const leave = (status, extra = {}) => ({
    _id: id(),
    userId: rowena,
    status,
    startDate: day("2026-12-28"),
    endDate: day("2026-12-29"),
    ...extra,
  });

  it("an approved leave of two days: 'Your leave on Dec 28 to Dec 29 was approved', for the filer, opening Filing", () => {
    const filing = leave("Approved");
    expect(filingUpdate("leave", filing, ramon)).toEqual({
      userId: rowena,
      kind: "filing.approved",
      text: "Your leave on Dec 28 to Dec 29 was approved",
      link: "/filing",
      docType: "leave",
      docId: filing._id,
    });
  });

  it("a disapproved one-day leave names the day once", () => {
    const filing = leave("Disapproved", { endDate: day("2026-12-28") });
    expect(filingUpdate("leave", filing, ramon)).toMatchObject({
      kind: "filing.disapproved",
      text: "Your leave on Dec 28 was disapproved",
    });
  });

  it("an overtime names its day", () => {
    const filing = {
      _id: id(),
      userId: rowena,
      status: "Approved",
      selectedOvertime: day("2026-12-17"),
    };
    expect(filingUpdate("overtime", filing, ramon)).toMatchObject({
      kind: "filing.approved",
      text: "Your overtime on Dec 17 was approved",
      docType: "overtime",
    });
  });

  it("a middle step stores none: the filing is still Pending", () => {
    expect(filingUpdate("leave", leave("Pending", { step: 2 }), ramon)).toBeNull();
  });

  it("works on a saved document as well as a plain object (ids compared as text)", () => {
    const filing = leave("Approved");
    expect(
      filingUpdate("leave", { ...filing, userId: String(rowena) }, ramon)?.userId,
    ).toBe(String(rowena));
  });
});

// ---- Rule 2 ----

describe("rule 2: a pay change's outcome stores one update for the round's sender", () => {
  const boss = id();
  const rhea = id();
  const celia = id();
  const angelica = id();
  // Rhea sent round 1; the main account sent round 2 (the current one)
  const request = (status) => ({
    _id: id(),
    userId: angelica,
    status,
    requestedBy: rhea,
    rounds: [
      { number: 1, startedBy: rhea },
      { number: 2, startedBy: boss },
    ],
  });

  it("approved: for the sender of the last round, opening Pay Changes on Decided", () => {
    const saved = request("Approved");
    expect(payChangeUpdate(saved, celia, "Angelica Ramos")).toEqual({
      userId: boss,
      kind: "payChange.approved",
      text: "Your pay change for Angelica Ramos was approved",
      link: "/pay-changes?tab=decided",
      docType: "payChange",
      docId: saved._id,
    });
  });

  it("rejected: on Decided", () => {
    expect(payChangeUpdate(request("Rejected"), celia, "Angelica Ramos")).toMatchObject({
      kind: "payChange.rejected",
      text: "Your pay change for Angelica Ramos was rejected",
      link: LINKS.payDecided,
    });
  });

  it("returned: on Returned to you", () => {
    expect(payChangeUpdate(request("Returned"), celia, "Angelica Ramos")).toMatchObject({
      kind: "payChange.returned",
      text: "Your pay change for Angelica Ramos was returned with changes",
      link: "/pay-changes?tab=returned",
    });
  });

  it("approved at a middle step (still Pending) or cancelled: none", () => {
    expect(payChangeUpdate(request("Pending"), celia, "Angelica Ramos")).toBeNull();
    expect(payChangeUpdate(request("Cancelled"), celia, "Angelica Ramos")).toBeNull();
  });

  it("without the employee's name, the sentence leaves it out", () => {
    expect(payChangeUpdate(request("Approved"), celia, null).text).toBe(
      "Your pay change was approved",
    );
  });
});

// ---- Rule 3 ----

describe("rule 3: no update for the decider, nor for an account that is not Active", () => {
  it("choice c: the main account approving the President's change it sent itself stores none", () => {
    const boss = id();
    const request = {
      _id: id(),
      status: "Approved",
      rounds: [{ number: 1, startedBy: boss }],
    };
    expect(payChangeUpdate(request, String(boss), "Gregorio Esguerra")).toBeNull();
  });

  it("choice c: a filing decided by its own filer stores none", () => {
    const filer = id();
    const filing = {
      _id: id(),
      userId: filer,
      status: "Approved",
      selectedOvertime: day("2026-12-17"),
    };
    expect(filingUpdate("overtime", filing, filer)).toBeNull();
  });

  it("choice d: only an Active account receives updates", () => {
    expect(receivesUpdates({ status: "Active" })).toBe(true);
    for (const status of ["Pending", "Inactive", "Resigned"]) {
      expect(receivesUpdates({ status })).toBe(false);
    }
    expect(receivesUpdates(null)).toBe(false);
  });
});

// ---- Rules 6 to 8 ----

const ALL_ONE = {
  leave: 1,
  overtime: 1,
  payChange: 1,
  returned: 1,
  nobodyCanAct: 1,
  signUp: 1,
};
const kindsOf = (rows) => rows.map((row) => row.kind);

describe("rule 6: sign-ups count only for the main account and Admins with the Employees tick", () => {
  it("who sees them", () => {
    expect(seesSignUps(MAIN_ACCOUNT)).toBe(true);
    expect(seesSignUps(anAdmin(["employees"]))).toBe(true);
    expect(seesSignUps(anAdmin(["admin-filing"]))).toBe(false);
    expect(seesSignUps(anEmployee())).toBe(false);
  });

  it("the row: '2 sign-ups wait for approval', opening the Admin Dashboard", () => {
    expect(waitingRows({ signUp: 2 }, anAdmin(["employees"]))).toEqual([
      {
        kind: WAITING_KINDS.SIGN_UP,
        count: 2,
        text: "2 sign-ups wait for approval",
        link: "/admin-dashboard",
      },
    ]);
    expect(waitingRows({ signUp: 2 }, anAdmin([]))).toEqual([]);
  });
});

describe("rule 7: filings nobody can approve count only for the main account and Admins with the Filing tick", () => {
  it("who sees them", () => {
    expect(seesNobodyCanAct(MAIN_ACCOUNT)).toBe(true);
    expect(seesNobodyCanAct(anAdmin(["admin-filing"]))).toBe(true);
    expect(seesNobodyCanAct(anAdmin(["employees"]))).toBe(false);
    expect(seesNobodyCanAct(anEmployee())).toBe(false);
  });

  it("the row: '1 filing nobody can approve', opening Admin Filing", () => {
    expect(waitingRows({ nobodyCanAct: 1 }, MAIN_ACCOUNT)).toEqual([
      {
        kind: WAITING_KINDS.NOBODY_CAN_ACT,
        count: 1,
        text: "1 filing nobody can approve",
        link: "/admin-filing",
      },
    ]);
  });
});

describe("waitingRows: each account's rows, in order, without the ones at 0", () => {
  it("an Employee: leave, overtime and pay changes on Approvals; never returned, nobody-can-act or sign-ups", () => {
    const rows = waitingRows({ ...ALL_ONE, leave: 2, overtime: 3 }, anEmployee());
    expect(rows).toEqual([
      {
        kind: WAITING_KINDS.LEAVE,
        count: 2,
        text: "2 leave requests wait for your approval",
        link: "/approvals?tab=leave",
      },
      {
        kind: WAITING_KINDS.OVERTIME,
        count: 3,
        text: "3 overtime requests wait for your approval",
        link: "/approvals?tab=overtime",
      },
      {
        kind: WAITING_KINDS.PAY_CHANGE,
        count: 1,
        text: "1 pay change waits for your approval",
        link: "/approvals?tab=pay",
      },
    ]);
  });

  it("the main account (rule 8 and decision 3): its pay step on To approve, returned, nobody-can-act, sign-ups; no leave or overtime rows", () => {
    const rows = waitingRows({ ...ALL_ONE, returned: 2 }, MAIN_ACCOUNT);
    expect(kindsOf(rows)).toEqual([
      WAITING_KINDS.PAY_CHANGE,
      WAITING_KINDS.RETURNED,
      WAITING_KINDS.NOBODY_CAN_ACT,
      WAITING_KINDS.SIGN_UP,
    ]);
    expect(rows[0].link).toBe("/pay-changes?tab=toApprove");
    expect(rows[1]).toMatchObject({
      text: "2 pay changes returned to you",
      link: "/pay-changes?tab=returned",
    });
  });

  it("an Admin with every tick: returned, nobody-can-act and sign-ups; never a step to approve", () => {
    const admin = anAdmin(["employees", "admin-filing", "pay-changes"]);
    expect(kindsOf(waitingRows(ALL_ONE, admin))).toEqual([
      WAITING_KINDS.RETURNED,
      WAITING_KINDS.NOBODY_CAN_ACT,
      WAITING_KINDS.SIGN_UP,
    ]);
  });

  it("an Admin with no ticks: nothing", () => {
    expect(waitingRows(ALL_ONE, anAdmin([]))).toEqual([]);
  });

  it("counts at 0 or missing: no row", () => {
    expect(waitingRows({ leave: 0 }, anEmployee())).toEqual([]);
    expect(waitingRows({}, MAIN_ACCOUNT)).toEqual([]);
  });

  it("one and many: '1 leave request waits', '1 overtime request waits', '3 pay changes wait'", () => {
    const rows = waitingRows({ leave: 1, overtime: 1, payChange: 3 }, anEmployee());
    expect(rows.map((row) => row.text)).toEqual([
      "1 leave request waits for your approval",
      "1 overtime request waits for your approval",
      "3 pay changes wait for your approval",
    ]);
  });
});

// ---- approvalCounts (rules 4, 7, 8 on plain objects) ----

const person = (name, department, position) => ({
  userId: id(),
  name,
  department,
  position,
});
const celia = person("Celia Navarro", "Board", "Vice President");
const maricel = person("Maricel Santos", "HR", "HR Head");
const ramon = person("Ramon Domingo", "Operations", "Project In-Charge");
const rowena = person("Rowena Aquino", "Operations", "Foreman");
const oscar = person("Oscar Lim", "Operations", "Foreman");
const PEOPLE = [celia, maricel, ramon, rowena, oscar];
const contextFor = (heads = { HR: maricel.userId, Operations: ramon.userId }) => ({
  people: PEOPLE,
  dropdown: {
    departments: ["HR", "Operations", "Board"],
    departmentHeads: heads,
  },
  leaves: [],
  todayKey: "2026-12-21",
  now: new Date("2026-12-21T02:00:00Z"),
});
const filerOf = (who) => ({
  userId: who.userId,
  name: who.name,
  department: who.department,
  position: who.position,
});
const asCaller = (who) => ({ _id: who.userId, role: "Employee" });
// A Pending filing of `who` with its chain from step 1, as filed
const pendingOf = (kind, who, context) => ({
  kind,
  stored: {
    _id: id(),
    userId: who.userId,
    status: "Pending",
    ...buildFilingChain(filerOf(who), context),
  },
  filer: filerOf(who),
});

describe("approvalCounts (utils/filingApproval.js)", () => {
  it("rule 4: an Employee counts the filings waiting on their step, by kind", () => {
    const context = contextFor();
    const filings = [
      pendingOf("leave", rowena, context),
      pendingOf("leave", oscar, context),
      pendingOf("overtime", rowena, context),
    ];
    expect(filings[0].stored.steps[0].stage).toBe(STAGES.HEAD);
    expect(approvalCounts(filings, asCaller(ramon), context)).toEqual({
      leave: 2,
      overtime: 1,
      nobodyCanAct: 0,
    });
    // Not on Maricel's step yet
    expect(approvalCounts(filings, asCaller(maricel), context)).toEqual({
      leave: 0,
      overtime: 0,
      nobodyCanAct: 0,
    });
  });

  it("rule 8: the main account never counts a filing someone can act on", () => {
    const context = contextFor();
    const filings = [
      pendingOf("leave", rowena, context),
      pendingOf("overtime", oscar, context),
    ];
    expect(approvalCounts(filings, MAIN_ACCOUNT, context)).toEqual({
      leave: 0,
      overtime: 0,
      nobodyCanAct: 0,
    });
  });

  it("decision 3's example: with the Operations head post empty, the waiting filing counts as nobody can approve", () => {
    const built = contextFor();
    const filings = [
      pendingOf("leave", rowena, built),
      pendingOf("overtime", oscar, built),
    ];
    // The head leaves the post after they were filed
    const context = contextFor({ HR: maricel.userId });
    expect(approvalCounts(filings, MAIN_ACCOUNT, context)).toEqual({
      leave: 0,
      overtime: 0,
      nobodyCanAct: 2,
    });
    // Ramon no longer acts on them
    expect(approvalCounts(filings, asCaller(ramon), context)).toMatchObject({
      leave: 0,
      overtime: 0,
    });
  });

  it("an Admin approves nothing: only nobody-can-act is counted", () => {
    const context = contextFor();
    const filings = [pendingOf("leave", rowena, context)];
    expect(approvalCounts(filings, anAdmin(["admin-filing"]), context)).toEqual({
      leave: 0,
      overtime: 0,
      nobodyCanAct: 0,
    });
  });

  it("a decided filing is never counted", () => {
    const context = contextFor();
    const [filing] = [pendingOf("leave", rowena, context)];
    filing.stored.status = "Approved";
    expect(approvalCounts([filing], asCaller(ramon), context)).toEqual({
      leave: 0,
      overtime: 0,
      nobodyCanAct: 0,
    });
  });

  it("a Pending filing stored without a chain (FC12) reads with one from step 1", () => {
    const context = contextFor();
    const filing = {
      kind: "leave",
      stored: { _id: id(), userId: rowena.userId, status: "Pending" },
      filer: filerOf(rowena),
    };
    expect(approvalCounts([filing], asCaller(ramon), context).leave).toBe(1);
  });
});

// ---- Rule 9 ----

describe("rule 9: the badge is the waiting counts plus the unread updates", () => {
  it("decision 1's example: 2 leave requests and 1 unread update make 3", () => {
    const waiting = waitingRows({ leave: 2 }, anEmployee());
    expect(badgeOf(waiting, 1)).toBe(3);
  });

  it("nothing waiting and nothing unread: 0", () => {
    expect(badgeOf([], 0)).toBe(0);
  });

  it("all the rows together", () => {
    const waiting = waitingRows(
      { ...ALL_ONE, payChange: 2, returned: 4 },
      MAIN_ACCOUNT,
    );
    expect(badgeOf(waiting, 5)).toBe(2 + 4 + 1 + 1 + 5);
  });
});

// ---- Small parts ----

describe("the small parts", () => {
  it("shortDay: the stored day as 'Dec 28', a bad value as ''", () => {
    expect(shortDay(day("2026-12-28"))).toBe("Dec 28");
    expect(shortDay(day("2027-01-05"))).toBe("Jan 5");
    expect(shortDay(null)).toBe("");
  });

  it("updateView: read is whether readAt is set; nothing else of the row is sent", () => {
    const row = {
      _id: id(),
      userId: id(),
      kind: "filing.approved",
      text: "Your leave on Dec 28 was approved",
      link: "/filing",
      docType: "leave",
      docId: id(),
      readAt: null,
      createdAt: new Date("2026-12-21T02:00:00Z"),
    };
    expect(updateView(row)).toEqual({
      _id: row._id,
      kind: row.kind,
      text: row.text,
      link: row.link,
      createdAt: row.createdAt,
      read: false,
    });
    expect(updateView({ ...row, readAt: new Date() }).read).toBe(true);
  });

  it("readUpTo: an ISO date string is read; missing, blank, a number or nonsense is null", () => {
    expect(readUpTo("2026-12-21T02:00:00.000Z")).toEqual(
      new Date("2026-12-21T02:00:00.000Z"),
    );
    for (const bad of [undefined, null, "", "  ", "not a date", 1766282400000, {}]) {
      expect(readUpTo(bad)).toBeNull();
    }
  });
});
