const mongoose = require("mongoose");
const { PAY_SOURCES } = require("../config/approvals");

// Basic pay history: one record per change of an employee's monthly basic pay. Only the
// final approval of a pay change request writes records (utils/payChangeRecords.js
// writeRecords): the approved pay and, when needed, a "Baseline" record of the pay the
// change starts from. Edit Employee saves no pay and writes none (C7a); records it
// saved before then are marked "Direct" (C7b, scripts/migratePayHistory.js). Kept apart
// from Settings so a write that replaces the job description can't wipe it. The pay in
// force on a day is the latest record effective on or before it
// (utils/basicPayHistory.js). One record per employee per day: a second change on the
// same day replaces the first.
const basicPayChangeSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Auth",
    required: true,
  },
  // Monthly basic pay in PHP
  amount: { type: Number, min: 0, required: true },
  // The Manila day the pay is in force from (an approved change's effectivity date; a
  // Baseline's is the start date), stored as that day at 00:00 UTC (the same way start
  // dates are stored); read it back with toDateKey
  effectiveFrom: { type: Date, required: true },
  changedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Auth" },
  changedAt: { type: Date, default: Date.now },
  // Where the record came from (config/approvals.js PAY_SOURCES): "Approved" or
  // "Baseline", written by a pay change approval, with the request it came from (and,
  // for "Approved", who gave the last approval); "Direct" for an old Edit Employee save
  // (C7b tidy-up). A record saved before the tidy-up ran may still have none.
  source: { type: String, enum: Object.values(PAY_SOURCES) },
  requestId: { type: mongoose.Schema.Types.ObjectId, ref: "PayChangeRequest" },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Auth" },
});

basicPayChangeSchema.index({ userId: 1, effectiveFrom: 1 }, { unique: true });

module.exports = mongoose.model(
  "BasicPayChange",
  basicPayChangeSchema,
  "basicpaychanges",
);
