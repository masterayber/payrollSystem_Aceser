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
//   have no server test yet (a follow-up for the Dec 18 batch).
import {
  attendanceRefusalText,
  isValidTime,
  timeBoxValue,
  typedTimeValue,
  SAVE_FAILED_MESSAGE,
  TIME_FORMAT_MESSAGE,
} from "../../frontend/src/utils/attendanceEdit";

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
      "Enter both times as HH:MM:SS, for example 07:55:00.",
    );
    expect(isValidTime("07:55:00")).toBe(true);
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
