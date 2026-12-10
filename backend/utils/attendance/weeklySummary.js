// The employee Dashboard's week: Monday of today's week up to today, never past Friday.
// Dates are "YYYY-MM-DD" keys compared as strings; the weekday is read with Date.UTC, so
// the PC's time zone can't move a day.

const pad = (n) => String(n).padStart(2, "0");

// Today on this PC as "YYYY-MM-DD" (the Dashboard passes its own today)
const localTodayKey = () => {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

const shiftKey = (dateKey, days) => {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

// { from, to }: Monday of the week and the earlier of today and that Friday. A Sunday
// belongs to the week that ends on it (Monday six days back), as before.
export const weekRange = (todayKey) => {
  const [y, m, d] = todayKey.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const from = shiftKey(todayKey, weekday === 0 ? -6 : 1 - weekday);
  const friday = shiftKey(from, 4);
  return { from, to: todayKey < friday ? todayKey : friday };
};

// onTime, late, absent: the week's records by behavior (as before).
// daysWorked (Friday follow-up batch, decision 2): the weekdays from Monday to today
// with both a time in and a time out, the rule "Attendance This Month" uses. An Absent
// row, a day with no record and a day still waiting for its time out don't count; two
// rows on one day count once.
export const calculateWeeklySummary = (
  attendance = [],
  todayKey = localTodayKey(),
) => {
  let onTime = 0;
  let late = 0;
  let absent = 0;
  const workedDays = new Set();

  const { from, to } = weekRange(todayKey);

  attendance.forEach((record) => {
    const dateKey = String(record?.date || "").split("T")[0];
    if (!dateKey || dateKey < from || dateKey > to) return;

    if (record.behavior === "On-Time") onTime++;
    else if (record.behavior === "Late") late++;
    else if (record.behavior === "Absent") absent++;

    if (record.timeIn && record.timeOut) workedDays.add(dateKey);
  });

  return {
    onTime,
    late,
    absent,
    daysWorked: workedDays.size,
  };
};
