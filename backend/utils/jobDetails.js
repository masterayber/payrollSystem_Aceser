// Checks the basic pay, VL opening balance and regularization date an admin sends for an employee's job.
// `body` is the request body; `current` is the saved job description ({} for a new
// employee). Returns { error } or { fields } with only the fields that were sent,
// cleaned up ("" or null clears a field).
// Add Employee (checkNewEmployeeJob, C7b) reads its basic pay by the pay change rule
// instead: more than 0, at most 2 decimals, never rounded. That pay is sent for approval,
// never saved on the job.

const { MESSAGES: PAY_MESSAGES, isPayAmount } = require("./payChange");

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// Fields that, when sent, mean the employment details are being edited
const EMPLOYMENT_FIELDS = ["employmentType", "startDate", "regularizationDate"];

const isEmpty = (value) => value === "" || value === null;

// A saved Date or a "YYYY-MM-DD" string as "YYYY-MM-DD" ("" when missing or invalid)
const toDateKey = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toISOString().slice(0, 10)
    : "";
};

const checkJobDetails = (body, current = {}) => {
  const fields = {};

  if (body.basicPay !== undefined) {
    if (isEmpty(body.basicPay)) {
      fields.basicPay = null;
    } else {
      const pay = Number(body.basicPay);
      if (!Number.isFinite(pay) || pay < 0) {
        return { error: "Basic pay must be an amount of 0 or more." };
      }
      fields.basicPay = Math.round(pay * 100) / 100;
    }
  }

  if (body.vacationLeaveOpening !== undefined) {
    const days = isEmpty(body.vacationLeaveOpening)
      ? 0
      : Number(body.vacationLeaveOpening);
    if (!Number.isInteger(days) || days < 0) {
      return {
        error:
          "The VL opening balance must be a whole number of days, 0 or more.",
      };
    }
    fields.vacationLeaveOpening = days;
  }

  if (body.regularizationDate !== undefined) {
    if (isEmpty(body.regularizationDate)) {
      fields.regularizationDate = null;
    } else if (
      typeof body.regularizationDate !== "string" ||
      !DATE_PATTERN.test(body.regularizationDate) ||
      // A real calendar day: "2026-02-30" would roll over to March 2
      toDateKey(`${body.regularizationDate}T00:00:00Z`) !==
        body.regularizationDate
    ) {
      return { error: "Date of regularization must be a valid date." };
    } else {
      fields.regularizationDate = body.regularizationDate;
    }
  }

  // A personal-details edit doesn't need the employment rules below
  if (!EMPLOYMENT_FIELDS.some((field) => body[field] !== undefined)) {
    return { fields };
  }

  // The job as it will be after the save
  const employmentType = body.employmentType ?? current.employmentType;
  const startDate = toDateKey(body.startDate ?? current.startDate);
  const regularizationDate = toDateKey(
    fields.regularizationDate !== undefined
      ? fields.regularizationDate
      : current.regularizationDate,
  );

  if (employmentType === "Regular" && !regularizationDate) {
    return { error: "A regular employee needs a date of regularization." };
  }
  if (regularizationDate && startDate && regularizationDate < startDate) {
    return {
      error: "The date of regularization can't be before the start date.",
    };
  }

  return { fields };
};

const BASIC_PAY_REQUIRED = "Basic pay is required.";

// Missing, null, "" and spaces only: no basic pay entered
const isBlankPay = (value) =>
  value === undefined ||
  value === null ||
  (typeof value === "string" && value.trim() === "");

// A basic pay as typed: a number, or digits with up to 2 decimals (spaces around them
// allowed); NaN for anything else. The same reading as a pay change request's amount
// (readAmount in utils/payChange.js), so an amount that passes here passes there too.
const readPay = (value) => {
  if (typeof value === "number") return value;
  return typeof value === "string" && /^\d+(\.\d{1,2})?$/.test(value.trim())
    ? Number(value.trim())
    : NaN;
};

// Add Employee (C7b, AE1): the basic pay must be entered, whoever adds the employee, and
// be a pay change's amount: more than 0, at most 2 decimals, never rounded ("Enter a
// basic pay of more than ₱0, with no more than 2 decimals."; 0, -1, "abc" and 25000.555
// are refused). Then the usual job checks, without the pay. Returns { error }, or
// { fields, amount }: `fields` as checkJobDetails (never a basic pay: the new account is
// saved with none) and `amount` the pay to send for approval, as a number.
const checkNewEmployeeJob = (body) => {
  if (isBlankPay(body?.basicPay)) return { error: BASIC_PAY_REQUIRED };
  const amount = readPay(body.basicPay);
  if (!isPayAmount(amount)) return { error: PAY_MESSAGES.amount };
  const job = checkJobDetails({ ...body, basicPay: undefined });
  return job.error ? job : { fields: job.fields, amount };
};

// Checks the last working day and reason an admin sends when an employee resigns.
// `job` is the saved job description. Returns { error } or { fields } to save.
const checkResignation = (body, job = {}) => {
  const { resignationDate, resignationReason = "" } = body;

  if (
    typeof resignationDate !== "string" ||
    !DATE_PATTERN.test(resignationDate) ||
    // A real calendar day: "2026-02-30" would roll over to March 2
    toDateKey(`${resignationDate}T00:00:00Z`) !== resignationDate
  ) {
    return { error: "Enter the last working day as a valid date." };
  }
  if (typeof resignationReason !== "string" || resignationReason.length > 500) {
    return { error: "The reason must be text of up to 500 characters." };
  }

  const startDate = toDateKey(job.startDate);
  if (startDate && resignationDate < startDate) {
    return { error: "The last working day can't be before the start date." };
  }

  return {
    fields: { resignationDate, resignationReason: resignationReason.trim() },
  };
};

module.exports = {
  BASIC_PAY_REQUIRED,
  checkJobDetails,
  checkNewEmployeeJob,
  checkResignation,
};
