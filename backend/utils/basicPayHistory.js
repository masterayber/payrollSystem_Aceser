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

module.exports = {
  sortHistory,
  payInForce,
  baselineToRecord,
};
