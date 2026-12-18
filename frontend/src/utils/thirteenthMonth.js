// Display helpers for the 13th month pay the server sends (/api/thirteenth-month).
// Every amount is computed on the server; nothing here adds up or prorates pay.
import { MONTHS, manilaToday } from "./cutoff";

// The portal started counting 13th month pay in 2026
export const FIRST_THIRTEENTH_MONTH_YEAR = 2026;

export const FLAG_LABELS = {
  NO_BASIC_PAY: "Pay needs an update",
  // No pay yet, but a first-pay request is waiting for approval (decision 6)
  PAY_AWAITING: "Pay awaiting approval",
  NO_START_DATE: "Start date missing",
  NO_LAST_DAY: "Last working day missing",
};

export const flagLabels = (flags = []) =>
  flags.map((flag) => FLAG_LABELS[flag] || flag);

export const CUTOFF_NOTE =
  "Cut-offs run from the 11th to the 25th and from the 26th to the 10th of the next month; the one that crosses New Year is split at December 31, so January 1 to 10 and December 26 to 31 together make the year-end cut-off.";

export const currentManilaYear = () => Number(manilaToday().slice(0, 4));

// Year dropdown, newest first: the current Manila year down to 2026
export const getThirteenthMonthYearOptions = () => {
  const options = [];
  for (
    let year = Math.max(currentManilaYear(), FIRST_THIRTEENTH_MONTH_YEAR);
    year >= FIRST_THIRTEENTH_MONTH_YEAR;
    year -= 1
  ) {
    options.push({ label: String(year), value: String(year) });
  }
  return options;
};

// "2026-11-04" as "November 4, 2026" (month "long") or "Nov 4, 2026" (month "short")
export const formatDateKey = (key, month = "long") =>
  key
    ? new Date(`${key}T00:00:00Z`).toLocaleDateString("en-US", {
        month,
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      })
    : "";

export const asOfNote = (asOf) => `As of ${formatDateKey(asOf)}.`;

// Which basic pay the figures use, one text for the Reports card and the Excel sheet
// (pay change approval, PR C7a). It holds no date and takes no argument.
export const basisNote = () =>
  "Uses the approved basic pay in force on each working day; for days before the first recorded change, the earliest recorded pay. Absences are not deducted yet; deductions come with payroll.";

export const YEAR_END_NOTE =
  "1–10 and 26–31: the two parts of the year-end cut-off, worth one cut-off together.";

// The legend's projected line, one text for the Reports card and the Excel sheet. Only
// the first words differ: the screen greys a projected amount, the sheet shades it.
export const PROJECTED_LEAD = {
  screen: "Grey italics",
  sheet: "Shaded italics",
};
export const PROJECTED_RULE =
  "projected. An amount is final once its cut-off has ended or, for a resigned employee, once the last working day has passed. A total stays grey until its cut-off ends.";

// "Grey italics: projected. ..." (screen) or "Shaded italics: projected. ..." (sheet)
export const projectedLegend = (where = "screen") =>
  `${PROJECTED_LEAD[where]}: ${PROJECTED_RULE}`;

// Same rule as the server's `kind`: a cut-off is computed once it has ended (its last
// day is before the as-of date) and projected until then, including on its last day.
// Only used to style the totals row; each employee's cells use the server's `kind`.
export const isProjectedCutoff = (cutoff, asOf) => cutoff.end >= asOf;

// Column label: "1st" or "2nd", or the days of a year-end part ("1–10" in January,
// "26–31" in December)
export const cutoffColumnLabel = (cutoff) =>
  cutoff.half === "yearEnd"
    ? `${Number(cutoff.start.slice(8, 10))}–${Number(cutoff.end.slice(8, 10))}`
    : cutoff.half;

// The 25 cut-off columns grouped by month for the two-row header:
// [{ month, label, cutoffs }]; a month can have 2 or 3 columns
export const groupCutoffsByMonth = (cutoffs = []) =>
  cutoffs.reduce((groups, cutoff) => {
    const last = groups[groups.length - 1];
    if (last && last.month === cutoff.month) {
      last.cutoffs.push(cutoff);
    } else {
      groups.push({
        month: cutoff.month,
        label: MONTHS[Number(cutoff.month.slice(5, 7)) - 1],
        cutoffs: [cutoff],
      });
    }
    return groups;
  }, []);

export const incompleteNote = (count) =>
  `${count} incomplete, not in the totals`;

// "Totals (12 employees)"; `employees` is the number of complete rows counted
export const totalsLabel = (employees = 0) =>
  `Totals (${employees} ${employees === 1 ? "employee" : "employees"})`;
