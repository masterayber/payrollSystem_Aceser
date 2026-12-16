// Basic pay history: which pay was in force on a day. Pure functions; the records live
// in models/basicPayChange.js.
// - A record is { amount, effectiveFrom }: the pay in force from that Manila day. Only
//   the final approval of a pay change request writes one (utils/payChange.js
//   applyApproval). Since the switch-over (C7a) Edit Employee saves no pay and records
//   nothing; the "recorded on the save day" rule it used is gone.
// - Records saved that old way, before approvals, may still be there. They carry no
//   `source` and are read like any other.
// - Two records on the same day: the later one wins (one record per day).
// - Days before the first record use its amount; with no history, the current basic pay.
// - An approved change may be dated earlier than the records there are, so it first needs
//   a record of the pay it starts from (baselineToRecord; used by utils/payChange.js).
// - The one-time tidy-up (C7b, scripts/migratePayHistory.js) works out what it writes
//   with payHistoryMigration: old records marked "Direct", and the same starting record
//   for everyone with a pay, with the 13th month totals before and after.

const { toDateKey } = require("./leaveCredits");

const isAmount = (value) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

// The pay history as [{ amount, effectiveFrom: "YYYY-MM-DD" }], oldest first. Records
// may carry effectiveFrom as a Date or a key; on the same day the later changedAt wins.
const sortHistory = (history = []) => {
  const byDay = new Map();
  [...history]
    .map((entry) => ({
      amount: entry.amount,
      effectiveFrom: toDateKey(entry.effectiveFrom),
      changedAt: entry.changedAt ? new Date(entry.changedAt).getTime() : 0,
    }))
    .filter((entry) => entry.effectiveFrom && isAmount(entry.amount))
    .sort((a, b) => a.changedAt - b.changedAt)
    .forEach((entry) => byDay.set(entry.effectiveFrom, entry));

  return [...byDay.values()]
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1))
    .map(({ amount, effectiveFrom }) => ({ amount, effectiveFrom }));
};

// A function giving the monthly basic pay in force on a "YYYY-MM-DD" day: the latest
// entry effective on or before it; before the first entry, the first entry's amount;
// with no history, the current basic pay.
const payInForce = (history, currentPay) => {
  const entries = sortHistory(history);
  if (!entries.length) return () => currentPay;

  return (dayKey) => {
    let pay = entries[0].amount;
    for (const entry of entries) {
      if (entry.effectiveFrom > dayKey) break;
      pay = entry.amount;
    }
    return pay;
  };
};

// The starting record ("Baseline") to add before an approved change, as { amount,
// effectiveFrom: "YYYY-MM-DD" }, or null when none is needed: there is already a record
// on or before the start date (or no start date or pay to record). It is the pay those
// first days already have: the earliest record's amount or, with no history, the saved
// pay. So adding it changes no day's pay. Only for someone with a real pay, never for a
// first pay.
const baselineToRecord = ({ history, savedPay, startDate }) => {
  const startKey = toDateKey(startDate);
  const [earliest] = sortHistory(history);
  if (!startKey || (earliest && earliest.effectiveFrom <= startKey)) return null;

  const amount = earliest ? earliest.amount : savedPay;
  return isAmount(amount) ? { amount, effectiveFrom: startKey } : null;
};

// ---- The one-time tidy-up (C7b, MG2 to MG6) ----

// The account statuses the tidy-up gives a starting record to (as the 13th month report)
const MIGRATED_STATUSES = ["Active", "Resigned"];

// A 13th month total in whole centavos (null stays null: a blocked row)
const totalInCentavos = (total) =>
  typeof total === "number" ? Math.round(total * 100) : null;

// What scripts/migratePayHistory.js writes, worked out without the database. `people`
// are every account with a pay history or a job: { userId, name, role, status, job,
// history }, `history` the account's records as stored ({ _id, amount, effectiveFrom,
// changedAt, source }). `totalOf({ job, status, history })` is the person's 13th month
// total for the year (null for no figure); the script passes the real 13th month
// function (it can't be required here: it reads this file).
// - MG2 `markDirect`: the ids of the records with no `source`, saved the old way.
// - MG3 `baselines`: { userId, name, amount, effectiveFrom: "YYYY-MM-DD" } for every
//   Active or Resigned Employee-role account with a real pay (0 included, as payKind
//   reads it) and no record on or before the start date: baselineToRecord's record, the
//   earliest record's amount, else the saved pay.
// - MG4: nobody on "Pay needs an update" or with no pay, nobody whose first record is on
//   or before the start date, no Admin, main account, Pending or Inactive account.
// - MG5 `noStartDate`: { userId, name } of those with a real pay but no start date; they
//   get nothing.
// - MG6 `totals`: { before, after } in pesos, the sums of totalOf before and after the
//   starting records, and `changed`: { userId, name, before, after } for every person
//   whose own total differs (compared in whole centavos). The script writes nothing
//   unless `changed` is empty.
const payHistoryMigration = ({ people = [], totalOf = () => null }) => {
  const markDirect = [];
  const baselines = [];
  const noStartDate = [];
  const changed = [];
  let before = 0;
  let after = 0;

  for (const person of people) {
    const { userId, name, role, status, job = {}, history = [] } = person;
    for (const record of history) {
      if (record.source == null) markDirect.push(record._id);
    }

    const counted = role === "Employee" && MIGRATED_STATUSES.includes(status);
    const hasPay = isAmount(job.basicPay) && job.payNotSet !== true;
    let baseline = null;
    if (counted && hasPay) {
      if (!toDateKey(job.startDate)) {
        noStartDate.push({ userId, name });
      } else {
        baseline = baselineToRecord({
          history,
          savedPay: job.basicPay,
          startDate: job.startDate,
        });
        if (baseline) baselines.push({ userId, name, ...baseline });
      }
    }

    if (role !== "Employee") continue;
    const totalBefore = totalOf({ job, status, history });
    const totalAfter = baseline
      ? totalOf({ job, status, history: [...history, baseline] })
      : totalBefore;
    before += totalInCentavos(totalBefore) ?? 0;
    after += totalInCentavos(totalAfter) ?? 0;
    if (totalInCentavos(totalBefore) !== totalInCentavos(totalAfter)) {
      changed.push({ userId, name, before: totalBefore, after: totalAfter });
    }
  }

  return {
    markDirect,
    baselines,
    noStartDate,
    totals: { before: before / 100, after: after / 100 },
    changed,
  };
};

module.exports = {
  sortHistory,
  payInForce,
  baselineToRecord,
  payHistoryMigration,
};
