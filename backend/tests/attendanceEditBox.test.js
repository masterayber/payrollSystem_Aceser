// The Edit Attendance window's time boxes and its refusal message (Friday follow-up
// batch, 2026-12-11, Group 4). frontend/src/utils/attendanceEdit.js
// - timeBoxValue: the box opens with the stored time. The server sends "07:55:00" as
//   text; the window used to read it as a date, which is invalid, so both boxes opened
//   empty.
// - typedTimeValue: what a box holds after each key press, colons put in while typing.
//   Backspace right after a colon used to do nothing ("07:" stayed "07:").
// - attendanceRefusalText: the server's own words for a refused save, and one fixed
//   line when there are none. Of the route's refusals (backend/routes/attendance.js,
//   PUT /edit-attendance/:id), the bad date and the Employee's 403 are proved in
//   attendanceDay.test.js. A time out before the time in is only checked for its 400
//   (activityLogApi.test.js, rule 2), not its words, and the two time-format refusals
//   had no server test; Group 5 added all three to attendanceDay.test.js.
// Group 5 (same day):
// - timeBoxesMessage: Time In is required, Time Out may be left empty. The route's
//   refusals word for word and the empty Time Out save are in attendanceDay.test.js.
// - The page's day (AdminAttendance.jsx): today in Manila, the picker's day and a
//   record's day. It used to take the UTC day, so before 08:00 Manila it opened on and
//   saved to the day before.
import {
  attendanceRefusalText,
  isValidTime,
  pickedDayKey,
  pickerDateFor,
  timeBoxesMessage,
  timeBoxValue,
  typedTimeValue,
  SAVE_FAILED_MESSAGE,
  TIME_FORMAT_MESSAGE,
  TIME_IN_REQUIRED_MESSAGE,
} from "../../frontend/src/utils/attendanceEdit";
import { manilaToday } from "../../frontend/src/utils/cutoff";
import { manilaDayKey } from "../../frontend/src/utils/filingApprovals";
import { isWeekendKey } from "../../frontend/src/utils/dateFormatter";

// Each step's text as the browser hands it over: the box's text with one more key
// typed at the end, or with the last character removed by Backspace
const typeKeys = (start, keys) =>
  [...keys].reduce((box, key) => typedTimeValue(box + key, box), start);
const backspace = (start, times = 1) =>
  Array.from({ length: times }).reduce(
    (box) => typedTimeValue(box.slice(0, -1), box),
    start,
  );

describe("timeBoxValue: what the box opens with", () => {
  test("a stored 07:55:00 opens as 07:55:00", () => {
    expect(timeBoxValue("07:55:00")).toBe("07:55:00");
  });

  test("a time without seconds, 07:55, gets them: 07:55:00", () => {
    expect(timeBoxValue("07:55")).toBe("07:55:00");
  });

  test.each([
    ["an empty text", ""],
    ["null", null],
    ["undefined", undefined],
    ["a word, abc", "abc"],
    ["the table's No Record", "No Record"],
    ["the table's --:-- before the start date", "--:--"],
  ])("%s opens empty", (_label, value) => {
    expect(timeBoxValue(value)).toBe("");
  });

  test.each([
    ["hour 25", "25:00:00"],
    ["hour 24", "24:00:00"],
    ["minute 60", "07:60:00"],
    ["second 60", "07:55:60"],
    ["hour 25 without seconds", "25:00"],
  ])("a time out of range (%s) opens empty", (_label, value) => {
    expect(timeBoxValue(value)).toBe("");
  });

  test("the first and last second of the day are kept", () => {
    expect(timeBoxValue("00:00:00")).toBe("00:00:00");
    expect(timeBoxValue("23:59:59")).toBe("23:59:59");
  });

  test("spaces around the time are dropped", () => {
    expect(timeBoxValue(" 07:55:00 ")).toBe("07:55:00");
  });

  test.each([
    ["a one-digit hour", "7:55:00"],
    ["a full date and time", "2026-12-11T07:55:00.000Z"],
    ["a number", 75500],
    ["a Date", new Date("2026-12-11T07:55:00Z")],
  ])("%s is not a stored time and opens empty", (_label, value) => {
    expect(timeBoxValue(value)).toBe("");
  });
});

describe("isValidTime: a full HH:MM:SS the server accepts", () => {
  test("07:55:00 and 23:59:59 pass", () => {
    expect(isValidTime("07:55:00")).toBe(true);
    expect(isValidTime("23:59:59")).toBe(true);
  });

  test.each(["", "07:55", "07:55:", "07:5", "24:00:00", "07:60:00", "abc"])(
    "%p does not pass",
    (value) => {
      expect(isValidTime(value)).toBe(false);
    },
  );

  test("the format message names HH:MM:SS with an example that passes", () => {
    expect(TIME_FORMAT_MESSAGE).toBe(
      "Enter the times as HH:MM:SS, for example 07:55:00.",
    );
    expect(isValidTime("07:55:00")).toBe(true);
  });
});

describe("timeBoxesMessage: the check before Save", () => {
  test("Time In 07:50:00 with Time Out empty passes (Angelica forgot to time out)", () => {
    expect(timeBoxesMessage({ timeIn: "07:50:00", timeOut: "" })).toBe("");
  });

  test("both times filled in passes", () => {
    expect(timeBoxesMessage({ timeIn: "07:50:00", timeOut: "17:05:00" })).toBe(
      "",
    );
  });

  test("Time In empty asks for it, whatever Time Out holds", () => {
    expect(TIME_IN_REQUIRED_MESSAGE).toBe(
      "Enter the Time In, for example 07:55:00.",
    );
    expect(timeBoxesMessage({ timeIn: "", timeOut: "" })).toBe(
      TIME_IN_REQUIRED_MESSAGE,
    );
    expect(timeBoxesMessage({ timeIn: "", timeOut: "17:05:00" })).toBe(
      TIME_IN_REQUIRED_MESSAGE,
    );
    expect(timeBoxesMessage()).toBe(TIME_IN_REQUIRED_MESSAGE);
  });

  test.each([
    ["Time In half typed, 07:5", { timeIn: "07:5", timeOut: "" }],
    ["Time In 24:00:00", { timeIn: "24:00:00", timeOut: "" }],
    ["Time Out half typed, 17:05:", { timeIn: "07:50:00", timeOut: "17:05:" }],
    ["Time Out 17:60:00", { timeIn: "07:50:00", timeOut: "17:60:00" }],
  ])("%s shows the format message", (_label, boxes) => {
    expect(timeBoxesMessage(boxes)).toBe(TIME_FORMAT_MESSAGE);
  });

  test("a Time Out before the Time In is left to the server's check", () => {
    expect(timeBoxesMessage({ timeIn: "08:00:00", timeOut: "07:00:00" })).toBe(
      "",
    );
  });
});

describe("Admin Attendance's day is the Manila day", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  const setClock = (iso) => {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
    jest.setSystemTime(new Date(iso));
  };

  test("at 07:30 Manila on Fri Dec 11 (23:30 UTC on Dec 10) the page opens on 2026-12-11", () => {
    setClock("2026-12-10T23:30:00Z");
    expect(manilaToday()).toBe("2026-12-11");
    // The old reading, the UTC day, was the day before
    expect(new Date().toISOString().slice(0, 10)).toBe("2026-12-10");
  });

  test("at 23:59 Manila on Dec 11 (15:59 UTC) it is still Dec 11; at 00:00 Manila it is Dec 12", () => {
    setClock("2026-12-11T15:59:59Z");
    expect(manilaToday()).toBe("2026-12-11");
    setClock("2026-12-11T16:00:00Z");
    expect(manilaToday()).toBe("2026-12-12");
  });

  test("the day it opens on gives the picker Dec 11 and comes back as 2026-12-11", () => {
    setClock("2026-12-10T23:30:00Z");
    const picked = pickerDateFor(manilaToday());
    expect(picked.getFullYear()).toBe(2026);
    expect(picked.getMonth()).toBe(11);
    expect(picked.getDate()).toBe(11);
    expect(picked.getHours()).toBe(0);
    expect(pickedDayKey(picked)).toBe("2026-12-11");
  });

  test("a day clicked in the picker (local midnight) is that same day", () => {
    // What the picker hands back for a click on Dec 11
    expect(pickedDayKey(new Date(2026, 11, 11))).toBe("2026-12-11");
    expect(pickedDayKey(new Date(2026, 0, 1))).toBe("2026-01-01");
    expect(pickedDayKey(new Date(2025, 11, 31))).toBe("2025-12-31");
    // Late in a picked day is still that day
    expect(pickedDayKey(new Date(2026, 11, 11, 23, 59))).toBe("2026-12-11");
  });

  test.each(["2026-12-11", "2026-01-01", "2028-02-29", "2026-03-31"])(
    "the picker's day for %s comes back unchanged",
    (dayKey) => {
      expect(pickedDayKey(pickerDateFor(dayKey))).toBe(dayKey);
    },
  );

  test("a cleared picker (null) or an invalid date gives no day", () => {
    expect(pickedDayKey(null)).toBe("");
    expect(pickedDayKey(undefined)).toBe("");
    expect(pickedDayKey(new Date("not a date"))).toBe("");
    expect(pickedDayKey("2026-12-11")).toBe("");
  });

  test("a stored record (date at UTC midnight) is read as its own day", () => {
    expect(manilaDayKey("2026-12-11T00:00:00.000Z")).toBe("2026-12-11");
    expect(manilaDayKey(new Date("2026-12-11T00:00:00Z"))).toBe("2026-12-11");
    // A record stored at Manila midnight (16:00 UTC the day before) is that day too
    expect(manilaDayKey("2026-12-10T16:00:00.000Z")).toBe("2026-12-11");
  });

  test("at 07:30 Manila the Dec 11 record matches the page's day and Dec 10's does not", () => {
    setClock("2026-12-10T23:30:00Z");
    const day = manilaToday();
    expect(manilaDayKey("2026-12-11T00:00:00.000Z")).toBe(day);
    expect(manilaDayKey("2026-12-10T00:00:00.000Z")).not.toBe(day);
  });

  test("the future check: Dec 12 is after the Manila day at 07:30 on Dec 11, Dec 11 is not", () => {
    setClock("2026-12-10T23:30:00Z");
    const today = manilaToday();
    expect("2026-12-12" > today).toBe(true);
    expect("2026-12-11" > today).toBe(false);
    expect("2026-12-10" > today).toBe(false);
  });

  test("weekends by the day key: Sat Dec 12 and Sun Dec 13 2026, not Fri Dec 11", () => {
    expect(isWeekendKey("2026-12-11")).toBe(false);
    expect(isWeekendKey("2026-12-12")).toBe(true);
    expect(isWeekendKey("2026-12-13")).toBe(true);
    expect(isWeekendKey("2026-12-14")).toBe(false);
  });
});

describe("typedTimeValue: typing and Backspace in the box", () => {
  test("typing 075500 into an empty box puts the colons in", () => {
    expect(typeKeys("", "0")).toBe("0");
    expect(typeKeys("", "07")).toBe("07:");
    expect(typeKeys("", "075")).toBe("07:5");
    expect(typeKeys("", "0755")).toBe("07:55:");
    expect(typeKeys("", "07550")).toBe("07:55:0");
    expect(typeKeys("", "075500")).toBe("07:55:00");
  });

  test("Backspace on the pre-filled 07:55:00 goes down to 07:5, and retyping fills it again", () => {
    expect(backspace("07:55:00")).toBe("07:55:0");
    // the next Backspace takes the last second and the colon before it
    expect(backspace("07:55:00", 2)).toBe("07:55");
    expect(backspace("07:55:00", 3)).toBe("07:5");
    expect(typeKeys("07:5", "8")).toBe("07:58:");
    expect(typeKeys("07:5", "83")).toBe("07:58:3");
    expect(typeKeys("07:5", "830")).toBe("07:58:30");
  });

  test("Backspace empties the pre-filled box in eight presses or fewer", () => {
    expect(backspace("07:55:00", 8)).toBe("");
  });

  test("Backspace right after a colon removes it (07: used to stay 07:)", () => {
    expect(backspace("07:")).toBe("07");
    expect(backspace("07:55:")).toBe("07:55");
  });

  test("a wrong hour can be corrected: type 07, Backspace twice, type 08", () => {
    const typed = typeKeys("", "07");
    expect(typed).toBe("07:");
    const afterBackspaces = backspace(typed, 2);
    expect(afterBackspaces).toBe("0");
    expect(typeKeys(afterBackspaces, "8")).toBe("08:");
  });

  test("letters are dropped and a seventh digit is not taken", () => {
    expect(typedTimeValue("07:55:00a", "07:55:00")).toBe("07:55:00");
    expect(typedTimeValue("07:55:009", "07:55:00")).toBe("07:55:00");
    expect(typedTimeValue("ab", "a")).toBe("");
  });

  test("a time typed over the selected 07:55:00 replaces it", () => {
    expect(typedTimeValue("1", "07:55:00")).toBe("1");
    expect(typedTimeValue("083000", "07:55:00")).toBe("08:30:00");
    expect(typedTimeValue("08:30:00", "07:55:00")).toBe("08:30:00");
  });

  test("clearing the box leaves it empty", () => {
    expect(typedTimeValue("", "07:55:00")).toBe("");
  });

  test("a box with no earlier text is read as typing", () => {
    expect(typedTimeValue("07")).toBe("07:");
    expect(typedTimeValue("07", null)).toBe("07:");
  });
});

describe("attendanceRefusalText: the message for a failed save", () => {
  test("a refusal with the server's message shows that message", () => {
    const error = {
      response: {
        status: 400,
        data: { message: "Time out must be later than Time in" },
      },
    };
    expect(attendanceRefusalText(error)).toBe(
      "Time out must be later than Time in",
    );
  });

  test("the format refusal reads as the server wrote it", () => {
    const error = {
      response: { data: { message: "Time in must be in HH:MM:SS format" } },
    };
    expect(attendanceRefusalText(error)).toBe(
      "Time in must be in HH:MM:SS format",
    );
  });

  test.each([
    ["no response at all (the server is down)", new Error("Network Error")],
    ["a response with no body", { response: { status: 500 } }],
    ["a response with no message", { response: { status: 500, data: {} } }],
    ["an empty message", { response: { data: { message: "" } } }],
    ["a message of spaces", { response: { data: { message: "   " } } }],
    ["a message that is not text", { response: { data: { message: {} } } }],
    ["no error object", undefined],
  ])("%s shows the fixed line", (_label, error) => {
    expect(attendanceRefusalText(error)).toBe(
      "Could not save the attendance. Please try again.",
    );
    expect(attendanceRefusalText(error)).toBe(SAVE_FAILED_MESSAGE);
  });
});
