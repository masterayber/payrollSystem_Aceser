// The employee Dashboard's counts and the employee Calendar's Absent mark (Friday
// follow-up batch, 2026-12-11, Group 3):
// - "Leaves Taken" (decision 1): Approved leave only, Monday to Friday, from Jan 1 of
//   this year up to and including today. frontend/src/utils/leave/summary.js
// - "Attendance This Week" (decision 2): weekdays from Monday to today with both a time
//   in and a time out. backend/utils/attendance/weeklySummary.js (the Dashboard imports it)
// - the Calendar: a weekday with no record before the start date is not Absent and is
//   not in "Total Absent". frontend/src/utils/employeeCalendar.js, with the start date
//   from hireDateKey (frontend/src/utils/employees.js)
// Leave dates come as the API sends them: the stored 00:00 UTC Date as an ISO string.
import { leavesTakenDays } from "../../frontend/src/utils/leave/summary";
import {
  calculateWeeklySummary,
  weekRange,
} from "../utils/attendance/weeklySummary";
import {
  countsAsAbsent,
  missingAbsentDays,
  monthDayKeys,
} from "../../frontend/src/utils/employeeCalendar";
import { hireDateKey } from "../../frontend/src/utils/employees";

const TODAY = "2026-12-11"; // a Friday
const DECEMBER = 11;

const day = (key) => `${key}T00:00:00.000Z`;
const leave = (leaveType, status, start, end = start) => ({
  leaveType,
  status,
  startDate: day(start),
  endDate: day(end),
});

describe("Leaves Taken (decision 1)", () => {
  test("Paolo's Pending LWOP on Dec 21 to 22 counts 0 days, not 2", () => {
    const leaves = [
      leave("Leave Without Pay (LWOP)", "Pending", "2026-12-21", "2026-12-22"),
    ];
    expect(leavesTakenDays(leaves, TODAY)).toBe(0);
  });

  test("a regular employee's four leaves count 6: last year's days, Disapproved and future leave are left out", () => {
    const leaves = [
      // Fri Dec 26, 2025 to Mon Jan 5, 2026: only Jan 1, 2 and 5 (Jan 1 is a holiday and still counts)
      leave("Vacation Leave", "Approved", "2025-12-26", "2026-01-05"),
      leave("Sick Leave", "Disapproved", "2026-12-03"),
      leave("Vacation Leave", "Approved", "2026-12-07", "2026-12-09"),
      leave("Sick Leave", "Approved", "2026-12-14"), // still to come
    ];
    expect(leavesTakenDays(leaves, TODAY)).toBe(6);
  });

  test("the hand test's four HANDTEST leaves for Paolo count 3 (Dec 7 to 9)", () => {
    const leaves = [
      leave("Vacation Leave", "Approved", "2026-12-07", "2026-12-09"),
      leave("Sick Leave", "Disapproved", "2026-12-03"),
      leave("Sick Leave", "Approved", "2026-12-14"),
      leave("Leave Without Pay (LWOP)", "Pending", "2026-12-21", "2026-12-22"),
    ];
    expect(leavesTakenDays(leaves, TODAY)).toBe(3);
  });

  test("a leave running past today counts up to today, weekends left out", () => {
    const leaves = [
      leave("Leave Without Pay (LWOP)", "Approved", "2026-12-10", "2026-12-15"),
    ];
    expect(leavesTakenDays(leaves, "2026-12-11")).toBe(2);
    expect(leavesTakenDays(leaves, "2026-12-13")).toBe(2); // Sunday adds nothing
    expect(leavesTakenDays(leaves, "2026-12-15")).toBe(4);
  });

  test("today counts", () => {
    expect(
      leavesTakenDays([leave("Sick Leave", "Approved", TODAY)], TODAY),
    ).toBe(1);
  });

  test("an Approved weekend-only leave counts 0", () => {
    expect(
      leavesTakenDays(
        [leave("Vacation Leave", "Approved", "2026-12-05", "2026-12-06")],
        TODAY,
      ),
    ).toBe(0);
  });

  test("a new year starts again at 0", () => {
    const leaves = [
      leave("Vacation Leave", "Approved", "2026-12-07", "2026-12-09"),
    ];
    expect(leavesTakenDays(leaves, "2027-01-04")).toBe(0);
  });

  test("plain YYYY-MM-DD dates read the same day", () => {
    const leaves = [
      {
        leaveType: "Vacation Leave",
        status: "Approved",
        startDate: "2026-12-07",
        endDate: "2026-12-09",
      },
    ];
    expect(leavesTakenDays(leaves, TODAY)).toBe(3);
  });

  test("no list, no today or a leave with no dates counts 0", () => {
    expect(leavesTakenDays(undefined, TODAY)).toBe(0);
    expect(leavesTakenDays([], TODAY)).toBe(0);
    expect(
      leavesTakenDays([leave("Vacation Leave", "Approved", TODAY)], ""),
    ).toBe(0);
    expect(
      leavesTakenDays([{ status: "Approved", startDate: null }], TODAY),
    ).toBe(0);
  });
});

describe("Attendance This Week (decision 2)", () => {
  // The week of Dec 7: On-Time Monday, Late Tuesday, nothing Wednesday, an Absent row
  // Thursday, and Friday a 10:00 time in with no time out yet
  const week = [
    { date: "2026-12-07", timeIn: "07:55:00", timeOut: "17:02:00", behavior: "On-Time" },
    { date: "2026-12-08", timeIn: "08:20:00", timeOut: "17:05:00", behavior: "Late" },
    { date: "2026-12-10", timeIn: null, timeOut: null, behavior: "Absent" },
    { date: "2026-12-11", timeIn: "10:00:00", timeOut: null, behavior: "Late" },
  ];

  test("counts 2 days worked, where the old sum of records read 4", () => {
    const summary = calculateWeeklySummary(week, TODAY);
    expect(summary.daysWorked).toBe(2);
    expect(summary.onTime + summary.late + summary.absent).toBe(4);
  });

  test("counts 3 once Friday has a time out", () => {
    const timedOut = week.map((record) =>
      record.date === "2026-12-11" ? { ...record, timeOut: "17:00:00" } : record,
    );
    expect(calculateWeeklySummary(timedOut, TODAY).daysWorked).toBe(3);
  });

  test("last week's days and two rows on one day don't add", () => {
    const records = [
      ...week,
      { date: "2026-12-04", timeIn: "08:00:00", timeOut: "17:00:00", behavior: "On-Time" },
      { date: "2026-12-07", timeIn: "13:00:00", timeOut: "17:30:00", behavior: "On-Time" },
    ];
    expect(calculateWeeklySummary(records, TODAY).daysWorked).toBe(2);
  });

  test("a day after today isn't counted", () => {
    expect(calculateWeeklySummary(week, "2026-12-07").daysWorked).toBe(1);
  });

  test("on Saturday and Sunday the week is still Monday to Friday", () => {
    expect(weekRange("2026-12-12")).toEqual({ from: "2026-12-07", to: "2026-12-11" });
    expect(weekRange("2026-12-13")).toEqual({ from: "2026-12-07", to: "2026-12-11" });
    expect(weekRange("2026-12-09")).toEqual({ from: "2026-12-07", to: "2026-12-09" });
    const withSaturday = [
      ...week,
      { date: "2026-12-12", timeIn: "08:00:00", timeOut: "12:00:00", behavior: "On-Time" },
    ];
    expect(calculateWeeklySummary(withSaturday, "2026-12-12").daysWorked).toBe(2);
  });

  test("a week across two months", () => {
    expect(weekRange("2027-01-01")).toEqual({ from: "2026-12-28", to: "2027-01-01" });
  });

  test("no records counts 0", () => {
    expect(calculateWeeklySummary([], TODAY)).toEqual({
      onTime: 0,
      late: 0,
      absent: 0,
      daysWorked: 0,
    });
  });
});

describe("Calendar: no Absent before the start date", () => {
  const START = "2026-12-02";

  test("a weekday with no record before the start date is not Absent; the start date is", () => {
    expect(countsAsAbsent("2026-12-01", START, TODAY)).toBe(false);
    expect(countsAsAbsent("2026-12-02", START, TODAY)).toBe(true);
    expect(countsAsAbsent("2026-12-10", START, TODAY)).toBe(true);
  });

  test("Saturday, today and later days are never Absent", () => {
    expect(countsAsAbsent("2026-12-05", START, TODAY)).toBe(false);
    expect(countsAsAbsent(TODAY, START, TODAY)).toBe(false);
    expect(countsAsAbsent("2026-12-14", START, TODAY)).toBe(false);
  });

  test("with no start date every past weekday is Absent, as before", () => {
    expect(countsAsAbsent("2026-12-01", "", TODAY)).toBe(true);
  });

  test("Total Absent for December reads 7 (Dec 2 to 4 and 7 to 10), not 8", () => {
    expect(missingAbsentDays(2026, DECEMBER, new Set(), START, TODAY)).toBe(7);
    expect(missingAbsentDays(2026, DECEMBER, new Set(), "", TODAY)).toBe(8);
  });

  test("a day with a record is not counted again", () => {
    const records = new Set(["2026-12-07", "2026-12-08"]);
    expect(missingAbsentDays(2026, DECEMBER, records, START, TODAY)).toBe(5);
  });

  test("a month before the start date has no Absent days", () => {
    expect(missingAbsentDays(2026, 10, new Set(), START, TODAY)).toBe(0);
  });

  test("monthDayKeys lists every day of the month", () => {
    expect(monthDayKeys(2026, DECEMBER)).toHaveLength(31);
    expect(monthDayKeys(2026, DECEMBER)[0]).toBe("2026-12-01");
    expect(monthDayKeys(2026, 1)).toHaveLength(28);
    expect(monthDayKeys(2028, 1)).toHaveLength(29);
  });

  test("the start date is the job description's, then the account's creation day (Manila)", () => {
    const withStart = {
      createdAt: "2026-12-05T02:00:00.000Z",
      settings: { general: { jobDescription: { startDate: day(START) } } },
    };
    expect(hireDateKey(withStart)).toBe(START);

    // 01:00 on Dec 2 in Manila is still Dec 1 in UTC
    const noStart = {
      createdAt: "2026-12-01T17:00:00.000Z",
      settings: { general: { jobDescription: {} } },
    };
    expect(hireDateKey(noStart)).toBe(START);
    expect(countsAsAbsent("2026-12-01", hireDateKey(noStart), TODAY)).toBe(false);

    expect(hireDateKey({})).toBe("");
  });
});
