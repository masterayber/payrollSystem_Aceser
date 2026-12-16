// One-time tidy-up of the basic pay history (C7b; brief of 2026-12-15, section 7). Since
// the switch-over every basic pay comes through an approved request, and the approval
// writes the history. This gives the people already in the portal the same starting
// point:
// - a pay history record saved the old way (no `source`) is marked "Direct" (MG2);
// - everyone with a real pay and no record on or before their start date gets one
//   starting record ("Baseline") on the start date, of the earliest record's amount, else
//   the saved pay, so no day's pay changes (MG3; Active and Resigned alike);
// - nobody else does (MG4), and someone with a pay but no start date is only listed (MG5);
// - it works out this year's 13th month total before and after with the real 13th month
//   function, and writes nothing if any person's total would change (MG6).
// The rules are utils/basicPayHistory.js payHistoryMigration (pure, no database).
//
// Run from the project root (it reads MONGO_URI from the root .env):
//   node backend/scripts/migratePayHistory.js           -> dry run, only prints
//   node backend/scripts/migratePayHistory.js --apply   -> writes the records
//
// Safe to run more than once: after the first --apply there is nothing left to write
// (MG7). Each starting record is written insert-only, so a record already on that day is
// never replaced.

const mongoose = require("mongoose");

const User = require("../models/authUsers");
const Employee = require("../models/employees");
const Settings = require("../models/settings");
const BasicPayChange = require("../models/basicPayChange");
const { PAY_SOURCES } = require("../config/approvals");
const { manilaToday } = require("../utils/leaveCredits");
// Read through the module (not destructured), so a test can make a total differ (MG6)
const thirteenth = require("../utils/thirteenthMonth");
const { payHistoryMigration } = require("../utils/basicPayHistory");
const { personName } = require("../utils/activityLog");

const toDay = (dayKey) => new Date(`${dayKey}T00:00:00Z`);

// "₱22,000.00"
const peso = (amount) =>
  `₱${Number(amount).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

// Every account with a job description or a pay history, as payHistoryMigration reads
// them. The Admin and main accounts are read too, so a stray record of theirs is still
// marked "Direct"; the rules give them nothing else.
const loadPeople = async () => {
  const [settings, records] = await Promise.all([
    Settings.find().select("userId general.jobDescription").lean(),
    BasicPayChange.find()
      .select("userId amount effectiveFrom changedAt source")
      .lean(),
  ]);
  const ids = [
    ...new Set(
      [...settings, ...records]
        .map(({ userId }) => userId)
        .filter((id) => id != null)
        .map(String),
    ),
  ];
  const [accounts, employees] = await Promise.all([
    User.find({ _id: { $in: ids } })
      .select("username firstName lastName role status")
      .lean(),
    Employee.find({ userId: { $in: ids } })
      .select("userId firstName lastName employeeId")
      .lean(),
  ]);
  const byUser = (docs) => new Map(docs.map((doc) => [String(doc.userId), doc]));
  const accountOf = new Map(accounts.map((doc) => [String(doc._id), doc]));
  const employeeOf = byUser(employees);
  const settingsOf = byUser(settings);
  const historyOf = new Map();
  for (const record of records) {
    const id = String(record.userId);
    historyOf.set(id, [...(historyOf.get(id) || []), record]);
  }

  return ids.map((id) => {
    const account = accountOf.get(id);
    return {
      userId: id,
      name: personName(employeeOf.get(id), account),
      role: account?.role ?? null,
      status: account?.status ?? null,
      job: settingsOf.get(id)?.general?.jobDescription || {},
      history: historyOf.get(id) || [],
    };
  });
};

// The 13th month total for `year` as the report shows it: null for someone the report
// doesn't list or whose row is blocked
const totalFor =
  (year, todayKey) =>
  ({ job, status, history }) =>
    thirteenth.isListed({ role: "Employee", status }, job, year)
      ? thirteenth.thirteenthMonth(job, { year, todayKey, status, history }).total
      : null;

// Writes the plan: the "Direct" marks, then each starting record, insert-only. Answers
// how many records were marked and how many starting records were added.
const writePlan = async ({ markDirect, baselines }, now) => {
  const marked =
    markDirect.length === 0
      ? 0
      : (
          await BasicPayChange.updateMany(
            { _id: { $in: markDirect }, source: null },
            { $set: { source: PAY_SOURCES.DIRECT } },
          )
        ).modifiedCount;

  let added = 0;
  for (const { userId, amount, effectiveFrom } of baselines) {
    const result = await BasicPayChange.updateOne(
      { userId, effectiveFrom: toDay(effectiveFrom) },
      {
        $setOnInsert: {
          amount,
          source: PAY_SOURCES.BASELINE,
          changedAt: now,
        },
      },
      { upsert: true },
    );
    added += result.upsertedCount;
  }
  return { marked, added };
};

// The work, on the open connection. `apply` writes; otherwise nothing is written.
// `log` prints one line. Answers { plan, year, written, marked, added }: `written` is
// false on a dry run, when there is nothing to write, or when a total would change.
const migratePayHistory = async ({
  apply = false,
  todayKey = manilaToday(),
  log = console.log,
} = {}) => {
  const year = Number(todayKey.slice(0, 4));
  const people = await loadPeople();
  const plan = payHistoryMigration({
    people,
    totalOf: totalFor(year, todayKey),
  });
  const { markDirect, baselines, noStartDate, totals, changed } = plan;

  log(`Pay history tidy-up, ${apply ? "--apply" : "dry run"}, as of ${todayKey}`);
  log(`Records saved the old way, to mark "Direct": ${markDirect.length}`);
  log(`Starting records to add: ${baselines.length}`);
  for (const { name, amount, effectiveFrom } of baselines) {
    log(`  ${name}: ${peso(amount)} from ${effectiveFrom} (starting pay)`);
  }
  if (noStartDate.length > 0) {
    log(`With a basic pay but no start date (nothing added): ${noStartDate.length}`);
    for (const { name } of noStartDate) log(`  ${name}`);
  }
  log(`${year} 13th month total before: ${peso(totals.before)}`);
  log(`${year} 13th month total after:  ${peso(totals.after)}`);

  const result = { plan, year, written: false, marked: 0, added: 0 };
  if (changed.length > 0) {
    log("The totals differ, so nothing is written. People whose total would change:");
    for (const one of changed) {
      log(`  ${one.name}: ${one.before ?? "none"} -> ${one.after ?? "none"}`);
    }
    return result;
  }
  if (markDirect.length === 0 && baselines.length === 0) {
    log("Nothing to write.");
    return result;
  }
  if (!apply) {
    log("Dry run: nothing written. Re-run with --apply to write them.");
    return result;
  }

  const { marked, added } = await writePlan(plan, new Date());
  log(`Written: ${marked} marked "Direct", ${added} starting record(s) added.`);
  return { ...result, written: true, marked, added };
};

module.exports = { migratePayHistory };

if (require.main === module) {
  const path = require("path");
  require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

  const main = async () => {
    if (!process.env.MONGO_URI) {
      console.error("MONGO_URI is not set. Check the root .env file.");
      process.exit(1);
    }
    await mongoose.connect(process.env.MONGO_URI);
    const { plan } = await migratePayHistory({
      apply: process.argv.includes("--apply"),
    });
    await mongoose.disconnect();
    if (plan.changed.length > 0) process.exitCode = 1;
  };

  main().catch(async (err) => {
    console.error("Migration failed:", err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
