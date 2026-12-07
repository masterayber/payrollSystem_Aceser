// The daily pay job (pay change approval, PR C3; rule 27). The basic pay saved on the job
// description is a copy of the pay in force today; the pay history (models/
// basicPayChange.js) is what counts. An approved change dated in the future is in the
// history at once, but the copy must switch only on its day. So, every day at 00:00
// Manila and once when the server starts (to catch up after it was down), every saved
// pay is brought in line with the history:
// - a future-dated pay becomes the saved pay on its effectivity date;
// - a copy left behind by a failed save after a final approval is corrected;
// - a pay that was never approved (no pay, or "Pay needs an update") is never brought
//   back from older records (utils/payChange.js currentPayUpdates).
// Running it twice changes nothing the second time.
//
// server.js starts it once the database is connected. The tests load app.js, never
// server.js, and startPayScheduler does nothing under Jest; they call syncSavedPays
// themselves.
const cron = require("node-cron");

const BasicPayChange = require("../models/basicPayChange");
const Settings = require("../models/settings");
const { currentPayUpdates } = require("../utils/payChange");
const { manilaToday } = require("../utils/leaveCredits");

// Every day at 00:00, by the Manila clock whatever the server's own time zone
const SCHEDULE = "0 0 * * *";
const TIMEZONE = "Asia/Manila";

// Brings every saved pay in line with the pay in force on `todayKey` (today in Manila).
// Only people with pay history are read: with none, the saved pay is the pay. Answers
// { checked, updated }: the people looked at, and the saved pays changed.
const syncSavedPays = async (todayKey = manilaToday()) => {
  const records = await BasicPayChange.find()
    .select("userId amount effectiveFrom changedAt source")
    .lean();
  const historyOf = new Map();
  for (const record of records) {
    const key = String(record.userId);
    if (!historyOf.has(key)) historyOf.set(key, []);
    historyOf.get(key).push(record);
  }
  if (historyOf.size === 0) return { checked: 0, updated: 0 };

  const settings = await Settings.find({
    userId: { $in: [...historyOf.values()].map(([first]) => first.userId) },
  })
    .select(
      "userId general.jobDescription.basicPay general.jobDescription.payNotSet",
    )
    .lean();
  const rows = settings.map((doc) => ({
    userId: doc.userId,
    job: doc.general?.jobDescription || {},
    history: historyOf.get(String(doc.userId)),
  }));

  let updated = 0;
  for (const { userId, basicPay } of currentPayUpdates(rows, todayKey)) {
    const result = await Settings.updateOne(
      { userId },
      {
        $set: {
          "general.jobDescription.basicPay": basicPay,
          "general.jobDescription.payNotSet": false,
        },
      },
    );
    updated += result.modifiedCount;
  }
  return { checked: rows.length, updated };
};

// One run of the job. A failure is reported in the server console and never stops the
// server; the next run tries again.
const runSync = async (when) => {
  try {
    const { updated } = await syncSavedPays();
    if (updated > 0) {
      console.log(
        `Pay sync (${when}): ${updated} saved basic pay(s) brought in line with the pay history.`,
      );
    }
  } catch (err) {
    console.error(`Pay sync (${when}) failed:`, err);
  }
};

let task = null;

// Starts the job: one catch-up run now, then every day at 00:00 Manila. Call it once the
// database is connected. Starting it twice keeps the one job. Under Jest it does nothing
// and answers null.
const startPayScheduler = () => {
  if (process.env.JEST_WORKER_ID !== undefined) return null;
  if (task) return task;
  runSync("server start");
  task = cron.schedule(SCHEDULE, () => runSync("00:00"), { timezone: TIMEZONE });
  return task;
};

const stopPayScheduler = () => {
  if (task) task.stop();
  task = null;
};

module.exports = {
  SCHEDULE,
  TIMEZONE,
  syncSavedPays,
  startPayScheduler,
  stopPayScheduler,
};
