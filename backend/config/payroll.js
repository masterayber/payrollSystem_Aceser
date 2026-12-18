// Payroll constants: the only place these dates are spelled.

// The day the portal started recording basic pay changes (models/basicPayChange.js).
// No rule reads it any more: since C7 only an approved pay change request writes the
// history, from its effectivity date, with a "Baseline" record of the pay before it from
// the start date when needed (utils/basicPayHistory.js baselineToRecord). Kept for the
// tests that date old records with it.
const PAY_HISTORY_START = "2026-11-04";

// The first year the 13th month report can be shown for
const THIRTEENTH_MONTH_FIRST_YEAR = 2026;

module.exports = { PAY_HISTORY_START, THIRTEENTH_MONTH_FIRST_YEAR };
