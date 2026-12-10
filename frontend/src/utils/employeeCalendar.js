// The employee Calendar's Absent mark and its "Total Absent" (Friday follow-up batch,
// Group 3). Dates are "YYYY-MM-DD" keys compared as strings.

import { isWeekendKey } from "./dateFormatter";

// A weekday with no attendance record is marked Absent when it is before today and on
// or after the start date (`hireDateKey`: the job description's start date, the
// account's creation date when there is none). Saturdays and Sundays never are. With no
// start date at all ("") only today limits it.
// Example: start date 2026-12-02 and today 2026-12-11: Dec 1 is not, Dec 2 is, Dec 11 is
// not (today), Sat Dec 5 is not.
export const countsAsAbsent = (dayKey, startKey, todayKey) =>
  Boolean(dayKey) &&
  !isWeekendKey(dayKey) &&
  dayKey < todayKey &&
  !(startKey && dayKey < startKey);

// Every day of a month as "YYYY-MM-DD" (monthIndex 0 to 11)
export const monthDayKeys = (year, monthIndex) => {
  const days = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const month = String(monthIndex + 1).padStart(2, "0");
  return Array.from(
    { length: days },
    (_, i) => `${year}-${month}-${String(i + 1).padStart(2, "0")}`,
  );
};

// The month's days with no record that count as Absent (the part of "Total Absent"
// that no Absent row covers). `recordKeys` is a Set of the days that have a record.
// Example: start date 2026-12-02, today 2026-12-11, no records in December: 7 (Dec 2
// to 4 and 7 to 10).
export const missingAbsentDays = (
  year,
  monthIndex,
  recordKeys,
  startKey,
  todayKey,
) =>
  monthDayKeys(year, monthIndex).filter(
    (dayKey) =>
      !recordKeys.has(dayKey) && countsAsAbsent(dayKey, startKey, todayKey),
  ).length;
