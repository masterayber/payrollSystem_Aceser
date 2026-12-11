// Admin > Attendance and its Edit Attendance window (the pencil on a row): the day the
// page shows, what the two time boxes show, the check before a save and the message for
// a refused save. Plain functions, so the Jest suite can load them
// (backend/tests/attendanceEditBox.test.js).
import { formatKey } from "./reports/reportHelpers";

// ---- The day the page shows ----
// The page holds its day as a "YYYY-MM-DD" key: it opens on the Manila day
// (manilaToday in utils/cutoff.js), asks the server for that key, and the Edit window
// saves to it. A stored record's `date` is UTC midnight of its day; manilaDayKey
// (utils/filingApprovals.js) reads it back as the same day.

// The date picker's Date for a day key: local midnight of that calendar day, which is
// what the picker hands back when a day is clicked. "2026-12-11" gives Dec 11, 00:00.
export const pickerDateFor = (dayKey) => {
  const [year, month, day] = String(dayKey).split("-").map(Number);
  return new Date(year, month - 1, day);
};

// The day key of a Date the picker handed back: its own calendar day (not the UTC day,
// which in Manila is the day before). "" for none or an invalid date (the picker's text
// box cleared).
export const pickedDayKey = (date) =>
  date instanceof Date && !Number.isNaN(date.getTime()) ? formatKey(date) : "";

// ---- The Edit Attendance window ----

// The format message under the boxes (Time Out may stay empty)
export const TIME_FORMAT_MESSAGE =
  "Enter the times as HH:MM:SS, for example 07:55:00.";

// Time In left empty: it is the one time the save needs
export const TIME_IN_REQUIRED_MESSAGE =
  "Enter the Time In, for example 07:55:00.";

// A failed save with no words from the server (no answer at all, a reply with no message)
export const SAVE_FAILED_MESSAGE =
  "Could not save the attendance. Please try again.";

// A full time of day as the server takes it: HH:MM:SS, 00:00:00 to 23:59:59
export const isValidTime = (value) => {
  if (typeof value !== "string") return false;
  const match = value.match(/^(\d{2}):(\d{2}):(\d{2})$/);
  if (!match) return false;
  const [, h, m, s] = match;
  return Number(h) <= 23 && Number(m) <= 59 && Number(s) <= 59;
};

// The message before a save, "" when the boxes can go to the server. Time In is
// required; Time Out may be left empty (someone who forgot to time out), and the server
// then stores no time out. Whether Time Out is later than Time In is the server's check.
export const timeBoxesMessage = ({ timeIn, timeOut } = {}) => {
  if (!timeIn) return TIME_IN_REQUIRED_MESSAGE;
  if (!isValidTime(timeIn)) return TIME_FORMAT_MESSAGE;
  if (timeOut && !isValidTime(timeOut)) return TIME_FORMAT_MESSAGE;
  return "";
};

// What a time box opens with for a stored time. The server sends times as text
// ("07:55:00"), not as dates: "07:55:00" stays, "07:55" gets its seconds ("07:55:00"),
// and anything that is not a time of day (no record yet, "No Record", "--:--",
// "25:00:00") opens empty.
export const timeBoxValue = (value) => {
  if (typeof value !== "string") return "";
  const text = value.trim();
  const full = /^\d{2}:\d{2}$/.test(text) ? `${text}:00` : text;
  return isValidTime(full) ? full : "";
};

// What a time box holds after a key press: digits only, at most six, with the colons
// put in while typing ("0755" reads "07:55:"). `previous` is what the box held before;
// when the new text is shorter the user is deleting, so no colon is added back and
// Backspace can pass one ("07:" becomes "07", not "07:" again).
export const typedTimeValue = (value, previous = "") => {
  const text = String(value ?? "");
  const digits = text.replace(/\D/g, "").slice(0, 6);
  const isDeleting = text.length < String(previous ?? "").length;

  if (digits.length <= 2) {
    return digits.length === 2 && !isDeleting ? `${digits}:` : digits;
  }

  const hh = digits.slice(0, 2);
  const mm = digits.slice(2, 4);
  if (digits.length <= 4) {
    return mm.length === 2 && !isDeleting ? `${hh}:${mm}:` : `${hh}:${mm}`;
  }

  return `${hh}:${mm}:${digits.slice(4)}`;
};

// The message for a failed save: the server's own words when it sent any ("Time out
// must be later than Time in"), otherwise SAVE_FAILED_MESSAGE.
export const attendanceRefusalText = (error) => {
  const message = error?.response?.data?.message;
  return typeof message === "string" && message.trim()
    ? message
    : SAVE_FAILED_MESSAGE;
};
