// Admin Calendar: the holidays on the month grid and the Events card (Friday follow-up
// batch, Group 3). The screen reads its rows from holidaysInMonth, its day labels from
// holidayDayLabel, and its empty line from NO_HOLIDAYS_THIS_MONTH, all in
// frontend/src/utils/holidays.js. GET /api/holidays sends each date as its "YYYY-MM-DD"
// key (the Manila day of the stored 00:00 UTC date), and the helpers read the key itself
// with Date.UTC, so the PC's time zone can't move a day.
import {
  NO_HOLIDAYS_THIS_MONTH,
  formatHolidayDate,
  holidayDayLabel,
  holidayDayName,
  holidaysByDate,
  holidaysInMonth,
} from "../../frontend/src/utils/holidays";

const DECEMBER = 11;
const JANUARY = 0;

// Out of date order on purpose, as no list should be trusted to be sorted
const LIST = [
  { id: "h5", date: "2027-01-01", name: "New Year's Day", type: "Regular" },
  { id: "h3", date: "2026-12-30", name: "Rizal Day", type: "Regular" },
  {
    id: "h1",
    date: "2026-12-08",
    name: "Feast of the Immaculate Conception",
    type: "Special Non-Working",
  },
  {
    id: "h4",
    date: "2026-12-31",
    name: "Last Day of the Year",
    type: "Special Non-Working",
  },
  { id: "h2", date: "2026-12-25", name: "Christmas Day", type: "Regular" },
];

const ids = (rows) => rows.map(({ id }) => id);

describe("holidaysInMonth: the Events card's rows for the grid's month", () => {
  test("December 2026 gives its four holidays, in date order", () => {
    const rows = holidaysInMonth(LIST, 2026, DECEMBER);
    expect(ids(rows)).toEqual(["h1", "h2", "h3", "h4"]);
  });

  test("January 2027 gives New Year's Day only", () => {
    expect(ids(holidaysInMonth(LIST, 2027, JANUARY))).toEqual(["h5"]);
  });

  test("the same month of another year gives nothing", () => {
    expect(holidaysInMonth(LIST, 2025, DECEMBER)).toEqual([]);
    expect(holidaysInMonth(LIST, 2026, JANUARY)).toEqual([]);
  });

  test("each row shows the date, the day and the name as the Events card does", () => {
    const rows = holidaysInMonth(LIST, 2026, DECEMBER).map((holiday) => [
      formatHolidayDate(holiday.date),
      holidayDayName(holiday.date),
      holiday.name,
    ]);
    expect(rows).toEqual([
      ["12/08/26", "Tuesday", "Feast of the Immaculate Conception"],
      ["12/25/26", "Friday", "Christmas Day"],
      ["12/30/26", "Wednesday", "Rizal Day"],
      ["12/31/26", "Thursday", "Last Day of the Year"],
    ]);
  });

  test.each([
    ["a day that doesn't exist", "2026-12-32"],
    ["February 30", "2026-02-30"],
    ["text", "not a date"],
    ["an empty date", ""],
    ["no date", undefined],
    ["a date without its zeros", "2026-12-9"],
  ])("a holiday with %s is skipped", (_label, date) => {
    const list = [...LIST, { id: "bad", date, name: "Bad", type: "Regular" }];
    expect(ids(holidaysInMonth(list, 2026, DECEMBER))).toEqual([
      "h1",
      "h2",
      "h3",
      "h4",
    ]);
  });

  test("a null entry in the list is skipped, not a crash", () => {
    expect(ids(holidaysInMonth([null, ...LIST], 2026, DECEMBER))).toEqual([
      "h1",
      "h2",
      "h3",
      "h4",
    ]);
  });

  test("a date with a time part is read by its date (cut at the T)", () => {
    const list = [
      {
        id: "iso",
        date: "2026-12-25T00:00:00.000Z",
        name: "Christmas Day",
        type: "Regular",
      },
    ];
    expect(ids(holidaysInMonth(list, 2026, DECEMBER))).toEqual(["iso"]);
  });

  test("the list passed in is not reordered", () => {
    const list = [...LIST];
    holidaysInMonth(list, 2026, DECEMBER);
    expect(list).toEqual(LIST);
  });

  test("an empty list, or no list, gives no rows, so the card shows its empty line", () => {
    expect(holidaysInMonth([], 2026, DECEMBER)).toEqual([]);
    expect(holidaysInMonth(undefined, 2026, DECEMBER)).toEqual([]);
    expect(holidaysInMonth(null, 2026, DECEMBER)).toEqual([]);
    expect(NO_HOLIDAYS_THIS_MONTH).toBe("No holidays this month.");
  });
});

describe("holidayDayLabel: a holiday day's label on the grid", () => {
  const christmas = LIST.find(({ id }) => id === "h2");

  test("Dec 25, 2026 reads its date, then the holiday's name and type", () => {
    expect(holidayDayLabel("2026-12-25", christmas)).toBe(
      "Friday, December 25, 2026: Christmas Day, Regular Holiday",
    );
  });

  test("the grid finds the holiday by the day's key and labels it", () => {
    const byDate = holidaysByDate(LIST);
    expect(holidayDayLabel("2026-12-08", byDate["2026-12-08"])).toBe(
      "Tuesday, December 8, 2026: Feast of the Immaculate Conception, Special Non-Working Holiday",
    );
    expect(byDate["2026-12-24"]).toBeUndefined();
  });

  test("a holiday with no name or type keeps the date alone", () => {
    expect(holidayDayLabel("2026-12-25", {})).toBe("Friday, December 25, 2026");
  });

  test("a key that is not a date gives no label", () => {
    expect(holidayDayLabel("2026-02-30", christmas)).toBe("");
    expect(holidayDayLabel("", christmas)).toBe("");
  });
});
