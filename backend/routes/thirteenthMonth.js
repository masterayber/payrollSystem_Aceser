const express = require("express");
const mongoose = require("mongoose");

const { requireAdminPage } = require("../middleware/accessMiddleware");
const User = require("../models/authUsers");
const Employee = require("../models/employees");
const Settings = require("../models/settings");
const BasicPayChange = require("../models/basicPayChange");
const PayChangeRequest = require("../models/payChangeRequest");
const { KINDS } = require("../config/approvals");
const { manilaToday, toDateKey } = require("../utils/leaveCredits");
const {
  yearColumns,
  isListed,
  thirteenthMonth,
  reportTotals,
  checkYear,
} = require("../utils/thirteenthMonth");
const {
  EMPLOYEE_NOT_FOUND,
  THIRTEENTH_MONTH_KEY,
  payScope,
  canSeeThirteenthMonth,
  visibleThirteenthRows,
} = require("../utils/payVisibility");

// 13th month pay report, worked out for the whole calendar year. Admins only, and an
// Admin also needs the "thirteenth-month" tick. It shows basic pay, so both routes
// follow the caller's pay list (utils/payVisibility.js): the report leaves out the rows
// the caller may not see (its totals and counts cover only the rows shown), and one
// employee's row the caller may not see answers exactly as a missing employee. The
// Super Admin sees every row.
const router = express.Router();

const LISTED_STATUSES = ["Active", "Resigned"];

const HISTORY_FIELDS = "userId amount effectiveFrom changedAt";

// The open first-pay requests: a person with one and no pay yet is flagged PAY_AWAITING
// ("Pay awaiting approval") instead of NO_BASIC_PAY. An open "Change" changes no flag.
const OPEN_FIRST_PAY = { kind: KINDS.FIRST, open: true };

// What every response starts with: the year, today and the 25 column headers
const reportHeader = (year, todayKey) => ({
  year,
  asOf: todayKey,
  cutoffs: yearColumns(year),
});

// One report row from the account, its Employee record, its job description, its basic
// pay history and whether a first-pay request is open for it
const buildRow = (
  account,
  employee,
  job,
  history,
  year,
  todayKey,
  payAwaiting = false,
) => {
  const { status } = account;
  const name =
    [employee?.firstName, employee?.lastName].filter(Boolean).join(" ") ||
    account.username ||
    "";

  return {
    userId: account._id,
    employeeId: employee?.employeeId || "",
    name,
    employmentType: job.employmentType || "",
    status,
    startDate: toDateKey(job.startDate) || null,
    lastWorkingDay:
      status === "Resigned" ? toDateKey(job.resignationDate) || null : null,
    monthlyBasic: job.basicPay ?? null,
    ...thirteenthMonth(job, { year, todayKey, status, history, payAwaiting }),
  };
};

// Loads one Employee account's row with its job and pay history, or null when it isn't
// in the report for `year` (no account, an admin, Pending or Inactive, or not listed)
const loadRow = async (userId, year, todayKey) => {
  const account = await User.findById(userId)
    .select("username role status")
    .lean();
  if (
    !account ||
    account.role !== "Employee" ||
    !LISTED_STATUSES.includes(account.status)
  ) {
    return null;
  }

  const [employee, settings, history, firstPay] = await Promise.all([
    Employee.findOne({ userId }).select("firstName lastName employeeId").lean(),
    Settings.findOne({ userId }).select("general.jobDescription").lean(),
    BasicPayChange.find({ userId }).select(HISTORY_FIELDS).lean(),
    PayChangeRequest.exists({ userId, ...OPEN_FIRST_PAY }),
  ]);
  const job = settings?.general?.jobDescription || {};
  if (!isListed(account, job, year)) return null;

  return buildRow(
    account,
    employee,
    job,
    history,
    year,
    todayKey,
    Boolean(firstPay),
  );
};

// By Employee ID, numbers compared as numbers (AC-2 before AC-10), Active and Resigned
// mixed; rows with no Employee ID last, by name
const byEmployeeId = (a, b) => {
  const options = { numeric: true, sensitivity: "base" };
  if (a.employeeId && b.employeeId) {
    return a.employeeId.localeCompare(b.employeeId, "en", options);
  }
  if (a.employeeId) return -1;
  if (b.employeeId) return 1;
  return a.name.localeCompare(b.name, "en", options);
};

// GET /api/thirteenth-month?year=2026: every listed employee's 13th month for the year
// (Reports: the "reports" and "thirteenth-month" ticks; the Super Admin always). Missing
// either tick gives the usual 403 PAGE_ACCESS_DENIED: no person is involved.
const requireReport = requireAdminPage(["reports", THIRTEENTH_MONTH_KEY]);

router.get("/", requireReport, async (req, res) => {
  try {
    const todayKey = manilaToday();
    const checked = checkYear(req.query.year, Number(todayKey.slice(0, 4)));
    if (checked.error) {
      return res.status(400).json({ message: checked.error });
    }
    const { year } = checked;

    const accounts = await User.find({
      role: "Employee",
      status: { $in: LISTED_STATUSES },
    })
      .select("username role status")
      .lean();
    const ids = accounts.map((account) => account._id);

    const [employees, settings, changes, firstPays] = await Promise.all([
      Employee.find({ userId: { $in: ids } })
        .select("userId firstName lastName employeeId")
        .lean(),
      Settings.find({ userId: { $in: ids } })
        .select("userId general.jobDescription")
        .lean(),
      BasicPayChange.find({ userId: { $in: ids } })
        .select(HISTORY_FIELDS)
        .lean(),
      PayChangeRequest.find({ userId: { $in: ids }, ...OPEN_FIRST_PAY })
        .select("userId")
        .lean(),
    ]);
    const byUser = (docs) =>
      new Map(docs.map((doc) => [String(doc.userId), doc]));
    const employeeOf = byUser(employees);
    const settingsOf = byUser(settings);
    const payAwaitingIds = new Set(firstPays.map((one) => String(one.userId)));
    const historyOf = new Map();
    for (const change of changes) {
      const id = String(change.userId);
      historyOf.set(id, [...(historyOf.get(id) || []), change]);
    }

    const allRows = accounts
      .map((account) => {
        const id = String(account._id);
        const job = settingsOf.get(id)?.general?.jobDescription || {};
        if (!isListed(account, job, year)) return null;
        return buildRow(
          account,
          employeeOf.get(id),
          job,
          historyOf.get(id) || [],
          year,
          todayKey,
          payAwaitingIds.has(id),
        );
      })
      .filter(Boolean)
      .sort(byEmployeeId);
    const rows = visibleThirteenthRows(allRows, payScope(req.currentUser));

    const header = reportHeader(year, todayKey);
    res.status(200).json({
      ...header,
      rows,
      totals: reportTotals(rows, header.cutoffs.length),
      incomplete: rows.filter((row) => row.total === null).length,
    });
  } catch (err) {
    console.error("Error fetching 13th month pay:", err);
    res.status(500).json({ message: "Error fetching 13th month pay" });
  }
});

// GET /api/thirteenth-month/:userId?year=2026: one employee's row (the profile card:
// the "employees" tick)
router.get("/:userId", requireAdminPage("employees"), async (req, res) => {
  try {
    const { userId } = req.params;
    if (!mongoose.isValidObjectId(userId)) {
      return res.status(400).json({ message: "Invalid user ID." });
    }

    const todayKey = manilaToday();
    const checked = checkYear(req.query.year, Number(todayKey.slice(0, 4)));
    if (checked.error) {
      return res.status(400).json({ message: checked.error });
    }
    const { year } = checked;

    // No "thirteenth-month" tick or not on the pay list: the same 404 as an employee who
    // doesn't exist, an admin account (rule 24) or one not listed for the year, so the
    // reply reveals nothing. Checked before the lookup.
    if (!canSeeThirteenthMonth(req.currentUser, userId)) {
      return res.status(404).json(EMPLOYEE_NOT_FOUND);
    }
    const row = await loadRow(userId, year, todayKey);
    if (!row) {
      return res.status(404).json(EMPLOYEE_NOT_FOUND);
    }

    res.status(200).json({ ...reportHeader(year, todayKey), row });
  } catch (err) {
    console.error("Error fetching one employee's 13th month pay:", err);
    res.status(500).json({ message: "Error fetching 13th month pay" });
  }
});

module.exports = router;
