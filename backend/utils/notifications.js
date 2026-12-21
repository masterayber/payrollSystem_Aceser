// The notification bell in the top bar (plan "notification bell", 2026-12-18, PR N1). Its
// panel has two parts (decision 1):
// - "Waiting on you": what the person may act on now, counted fresh on each read and
//   never stored (decision 3, rules 4 to 8). The counts reuse the reads the pages use
//   (choice b), so they match: the Approvals page's `canDecide` rows (approvalsEntry),
//   the sidebar's pay change badges (loadPayBadges), the Admin Filing page's filings
//   nobody can act on (nobodyCanAct) and the sign-ups list (`pending-users`).
// - "Updates": decisions made for the person, stored once (models/notification.js,
//   decision 2, rules 1 to 3): a filing's final answer for its filer, and a pay change's
//   return, approval or rejection for whoever sent that round. A middle step, the
//   employee whose pay changed and the reliever get none.
// The badge is the waiting counts plus the unread updates (rule 9). The rules come first
// as plain functions; the reads and the one save are under "Database". Storing an update
// never fails or undoes the decision it is about: storeUpdate only logs its own errors.
const Notification = require("../models/notification");
const User = require("../models/authUsers");
const LeaveApplication = require("../models/leaveApplication");
const OvertimeApplication = require("../models/overtimeApplication");
const { REQUEST_STATUS } = require("../config/approvals");
const { isSuperAdmin, isPlainAdmin } = require("../config/roles");
const { canUseAdminPage } = require("./pageAccess");
const { VISIBLE_ROLE, hiddenUserIds } = require("./hiddenAccounts");
const { toDateKey } = require("./leaveCredits");
const {
  approvalCounts,
  loadFiler,
  loadDecisionContext,
} = require("./filingApproval");
const { PAY_CHANGES_KEY, loadPayBadges } = require("./payChangeRecords");

const { UPDATE_KINDS } = Notification;

// The newest updates the panel lists (decision 6, rule 11)
const LIST_SIZE = 20;

// The Admin ticks that show a waiting count (rules 6 and 7)
const EMPLOYEES_PAGE = "employees";
const FILING_PAGE = "admin-filing";

// The pages a row opens, on the right tab (decision 5, choice i)
const LINKS = {
  filing: "/filing",
  approvalsLeave: "/approvals?tab=leave",
  approvalsOvertime: "/approvals?tab=overtime",
  approvalsPay: "/approvals?tab=pay",
  // The main account decides its own pay step on Pay Changes, "To approve" (C2 choice 11)
  payToApprove: "/pay-changes?tab=toApprove",
  payReturned: "/pay-changes?tab=returned",
  payDecided: "/pay-changes?tab=decided",
  adminFiling: "/admin-filing",
  // The sign-ups waiting are listed on the Admin Dashboard
  signUps: "/admin-dashboard",
};

// The rows of "Waiting on you", in the order the panel shows them
const WAITING_KINDS = {
  LEAVE: "waiting.leave",
  OVERTIME: "waiting.overtime",
  PAY_CHANGE: "waiting.payChange",
  RETURNED: "waiting.returned",
  NOBODY_CAN_ACT: "waiting.nobodyCanAct",
  SIGN_UP: "waiting.signUp",
};

// "1 leave request waits", "2 leave requests wait"
const many = (count, one, more) => `${count} ${count === 1 ? one : more}`;

const WAITING_TEXT = {
  [WAITING_KINDS.LEAVE]: (n) =>
    `${many(n, "leave request waits", "leave requests wait")} for your approval`,
  [WAITING_KINDS.OVERTIME]: (n) =>
    `${many(n, "overtime request waits", "overtime requests wait")} for your approval`,
  [WAITING_KINDS.PAY_CHANGE]: (n) =>
    `${many(n, "pay change waits", "pay changes wait")} for your approval`,
  [WAITING_KINDS.RETURNED]: (n) =>
    `${many(n, "pay change", "pay changes")} returned to you`,
  [WAITING_KINDS.NOBODY_CAN_ACT]: (n) =>
    `${many(n, "filing", "filings")} nobody can approve`,
  [WAITING_KINDS.SIGN_UP]: (n) =>
    `${many(n, "sign-up waits", "sign-ups wait")} for approval`,
};

const sameId = (a, b) => a != null && b != null && String(a) === String(b);

// ---- Updates (rules 1 to 3) ----

// A stored day (00:00 UTC of its Manila day) as the update says it: "Dec 28". The year
// is left out; the panel shows when the update was made.
const shortDay = (date) => {
  const key = toDateKey(date);
  if (!key) return "";
  return new Date(`${key}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
};

// The days a filing covers: "Dec 28", or "Dec 28 to Dec 29" for a leave of several days
const filingDays = (kind, filing) => {
  if (kind === "overtime") return shortDay(filing.selectedOvertime);
  const start = shortDay(filing.startDate);
  const end = shortDay(filing.endDate);
  return toDateKey(filing.startDate) === toDateKey(filing.endDate)
    ? start
    : `${start} to ${end}`;
};

const FILING_OUTCOMES = {
  Approved: { kind: UPDATE_KINDS.FILING_APPROVED, word: "approved" },
  Disapproved: { kind: UPDATE_KINDS.FILING_DISAPPROVED, word: "disapproved" },
};

// Rule 1: the update a decided "leave" or "overtime" filing stores for its filer, or
// null: still Pending (a middle step), or the filer made the decision (rule 3, choice c).
// { userId, kind, text, link, docType, docId }, e.g. "Your leave on Dec 28 to Dec 29
// was approved".
const filingUpdate = (kind, filing, deciderId) => {
  const outcome = FILING_OUTCOMES[filing?.status];
  if (!outcome || sameId(filing.userId, deciderId)) return null;
  return {
    userId: filing.userId,
    kind: outcome.kind,
    text: `Your ${kind} on ${filingDays(kind, filing)} was ${outcome.word}`,
    link: LINKS.filing,
    docType: kind,
    docId: filing._id,
  };
};

const PAY_OUTCOMES = {
  [REQUEST_STATUS.RETURNED]: {
    kind: UPDATE_KINDS.PAY_CHANGE_RETURNED,
    word: "returned with changes",
    link: LINKS.payReturned,
  },
  [REQUEST_STATUS.APPROVED]: {
    kind: UPDATE_KINDS.PAY_CHANGE_APPROVED,
    word: "approved",
    link: LINKS.payDecided,
  },
  [REQUEST_STATUS.REJECTED]: {
    kind: UPDATE_KINDS.PAY_CHANGE_REJECTED,
    word: "rejected",
    link: LINKS.payDecided,
  },
};

// Rule 2: the update a decided pay change request stores for whoever sent its current
// round (`startedBy` of the last round), or null: still Pending (approved at a middle
// step), or the sender made the decision (rule 3, choice c: the main account approving
// the President's change it sent). `employeeName` is whose pay it is, as now.
// e.g. "Your pay change for Angelica Ramos was approved"
const payChangeUpdate = (request, deciderId, employeeName) => {
  const outcome = PAY_OUTCOMES[request?.status];
  const rounds = request?.rounds || [];
  const sender = rounds[rounds.length - 1]?.startedBy;
  if (!outcome || sender == null || sameId(sender, deciderId)) return null;
  const forWhom = employeeName ? ` for ${employeeName}` : "";
  return {
    userId: sender,
    kind: outcome.kind,
    text: `Your pay change${forWhom} was ${outcome.word}`,
    link: outcome.link,
    docType: "payChange",
    docId: request._id,
  };
};

// Rule 3, choice d: only an Active account gets an update (anyone else can't sign in)
const receivesUpdates = (recipient) => recipient?.status === "Active";

// ---- Waiting on you (rules 6 to 9) ----

// Rule 6: sign-ups count for the main account and Admins with the Employees tick
const seesSignUps = (user) => canUseAdminPage(user, EMPLOYEES_PAGE);

// Rule 7: filings nobody can approve count for the main account and Admins with the
// Filing tick
const seesNobodyCanAct = (user) => canUseAdminPage(user, FILING_PAGE);

// Returned pay changes count for whoever answers them on Pay Changes (loadPayBadges)
const seesReturned = (user) => canUseAdminPage(user, PAY_CHANGES_KEY);

// The "Waiting on you" rows for `user` from the counts (a missing count is 0):
// { leave, overtime, payChange, returned, nobodyCanAct, signUp }. [{ kind, count, text,
// link }], in WAITING_KINDS order, without the rows at 0 and those `user` doesn't get:
// - leave, overtime: an Employee's only (rule 8: never the main account, whose Approvals
//   lists every Pending filing; an Admin approves nothing)
// - payChange: not an Admin's (it decides no step). The main account's opens Pay Changes
//   on "To approve" (its own step), an Employee's Approvals on "Pay changes".
// - returned: the main account's and an Admin's with the Pay Changes tick
// - nobodyCanAct (rule 7) and signUp (rule 6)
const waitingRows = (counts, user) => {
  const isEmployee = user?.role === "Employee";
  const rows = [
    [WAITING_KINDS.LEAVE, counts.leave, isEmployee, LINKS.approvalsLeave],
    [WAITING_KINDS.OVERTIME, counts.overtime, isEmployee, LINKS.approvalsOvertime],
    [
      WAITING_KINDS.PAY_CHANGE,
      counts.payChange,
      Boolean(user) && !isPlainAdmin(user.role),
      isSuperAdmin(user?.role) ? LINKS.payToApprove : LINKS.approvalsPay,
    ],
    [WAITING_KINDS.RETURNED, counts.returned, seesReturned(user), LINKS.payReturned],
    [
      WAITING_KINDS.NOBODY_CAN_ACT,
      counts.nobodyCanAct,
      seesNobodyCanAct(user),
      LINKS.adminFiling,
    ],
    [WAITING_KINDS.SIGN_UP, counts.signUp, seesSignUps(user), LINKS.signUps],
  ];
  return rows
    .filter(([, count, shown]) => shown && count > 0)
    .map(([kind, count, , link]) => ({
      kind,
      count,
      text: WAITING_TEXT[kind](count),
      link,
    }));
};

// Rule 9: the badge is every waiting count plus the unread updates
const badgeOf = (waiting, unread) =>
  waiting.reduce((sum, row) => sum + row.count, 0) + (unread || 0);

// An update as the panel reads it
const updateView = (doc) => ({
  _id: doc._id,
  kind: doc.kind,
  text: doc.text,
  link: doc.link,
  createdAt: doc.createdAt,
  read: doc.readAt != null,
});

// The `upTo` of "seen" as a Date, or null when it is missing or not a date
const readUpTo = (value) => {
  if (typeof value !== "string" || value.trim() === "") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

// ---- Database ----

// Saves an update (filingUpdate's or payChangeUpdate's) when its account is Active
// (rule 3). Answers the saved update, or null: none to save, not Active, or the save
// failed. Never throws: the decision it is about is already saved and stays so.
const storeUpdate = async (update) => {
  if (!update) return null;
  try {
    const recipient = await User.findById(update.userId).select("status").lean();
    if (!receivesUpdates(recipient)) return null;
    return (await Notification.create(update)).toObject();
  } catch (err) {
    console.error("Decision saved, but its notification was not:", err);
    return null;
  }
};

// The fields the counts read of a Pending filing
const COUNT_FIELDS = {
  leave: "_id userId leaveType startDate endDate status relieverId steps step",
  overtime: "_id userId selectedOvertime status steps step",
};
const NO_FILINGS = { leave: 0, overtime: 0, nobodyCanAct: 0 };

// approvalCounts over the Pending filings the Approvals page reads for `user` (not their
// own, no hidden account), with the same context (loadDecisionContext)
const loadFilingCounts = async (user) => {
  const mine = {
    status: "Pending",
    userId: { $ne: user._id, $nin: await hiddenUserIds() },
  };
  const [leaves, overtime] = await Promise.all([
    LeaveApplication.find(mine).select(COUNT_FIELDS.leave).lean(),
    OvertimeApplication.find(mine).select(COUNT_FIELDS.overtime).lean(),
  ]);
  if (leaves.length + overtime.length === 0) return NO_FILINGS;

  const context = await loadDecisionContext();
  const filers = new Map();
  const filerOf = async (userId) => {
    const key = String(userId);
    if (!filers.has(key)) filers.set(key, await loadFiler(userId, context.people));
    return filers.get(key);
  };
  const filings = [];
  for (const [kind, list] of [
    ["leave", leaves],
    ["overtime", overtime],
  ]) {
    for (const stored of list) {
      filings.push({ kind, stored, filer: await filerOf(stored.userId) });
    }
  }
  return approvalCounts(filings, user, context);
};

// The "Waiting on you" rows for `user` (req.currentUser), counted now
const loadWaiting = async (user) => {
  const countsFilings = user.role === "Employee" || seesNobodyCanAct(user);
  const [pay, filings, signUp] = await Promise.all([
    loadPayBadges(user),
    countsFilings ? loadFilingCounts(user) : NO_FILINGS,
    seesSignUps(user)
      ? User.countDocuments({ status: "Pending", role: VISIBLE_ROLE })
      : 0,
  ]);
  return waitingRows(
    {
      ...filings,
      payChange: pay.pendingPayApprovals,
      returned: pay.returnedPayChanges,
      signUp,
    },
    user,
  );
};

// How many of the account's updates are unread
const countUnread = (userId) =>
  Notification.countDocuments({ userId, readAt: null });

// GET /api/notifications for `user`: { waiting, updates, unread, badge }. `updates` are
// the newest LIST_SIZE, newest first (rule 11); `unread` counts all of them.
const loadBell = async (user) => {
  const [waiting, docs, unread] = await Promise.all([
    loadWaiting(user),
    Notification.find({ userId: user._id })
      .sort({ createdAt: -1, _id: -1 })
      .limit(LIST_SIZE)
      .lean(),
    countUnread(user._id),
  ]);
  return {
    waiting,
    updates: docs.map(updateView),
    unread,
    badge: badgeOf(waiting, unread),
  };
};

// Rule 10: marks read the account's own unread updates made up to `upTo` (a later one
// stays unread). Answers how many are still unread.
const markSeen = async (userId, upTo, now = new Date()) => {
  await Notification.updateMany(
    { userId, readAt: null, createdAt: { $lte: upTo } },
    { $set: { readAt: now } },
  );
  return countUnread(userId);
};

module.exports = {
  LIST_SIZE,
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
  storeUpdate,
  loadWaiting,
  loadBell,
  markSeen,
};
