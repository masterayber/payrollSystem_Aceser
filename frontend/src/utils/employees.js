import { toManilaDate } from "./cutoff";

// The shared employee list holds active and resigned employees, active first

export const isResigned = (employee) => employee.status === "Resigned";

export const activeFirst = (employees) => [
  ...employees.filter((employee) => !isResigned(employee)),
  ...employees.filter(isResigned),
];

export const activeOnly = (employees) =>
  employees.filter((employee) => !isResigned(employee));

export const isPastLastWorkingDay = (employee, dateKey) => {
  const lastWorkingDay = isResigned(employee)
    ? employee.jobDescription?.resignationDate
    : "";
  return Boolean(lastWorkingDay) && dateKey > lastWorkingDay;
};

// The first day attendance counts for an employee, as a Manila "YYYY-MM-DD".
// Attendance goes by the start date in the job description, not the day the
// account was created; days between the two have no records until the admin
// fills them in. Works on an employee list row (`jobDescription`) and on the
// signed-in user (`settings.general.jobDescription`). Employees without a start
// date fall back to the account's `createdAt`. Empty when neither is a date.
export const hireDateKey = (employee) => {
  const startDate =
    employee?.jobDescription?.startDate ??
    employee?.settings?.general?.jobDescription?.startDate;
  const value = [startDate, employee?.createdAt].find(
    (date) => Boolean(date) && !Number.isNaN(new Date(date).getTime()),
  );
  return value ? toManilaDate(value) : "";
};

// The people on staff on `todayKey` ("YYYY-MM-DD", Manila): not Resigned (as
// `activeOnly` decides) and already started, by `hireDateKey` (the start date, else
// the account's `createdAt`). Someone with neither date is counted, as nothing says
// they start later. Example on 2026-12-18: a start of 2026-12-18 is counted, a start
// of 2027-07-05 is not (decision 4 of the Dec 18 batch).
export const onStaff = (employees, todayKey) =>
  activeOnly(employees).filter((employee) => {
    const startKey = hireDateKey(employee);
    return !startKey || startKey <= todayKey;
  });

// Add Employee's starred fields, in the order the form shows them, with the
// label the form shows (Basic Pay without its "(monthly, PHP)" note)
const ADD_EMPLOYEE_REQUIRED = [
  ["firstName", "First Name"],
  ["lastName", "Last Name"],
  ["employeeId", "Employee ID"],
  ["gender", "Gender"],
  ["email", "Email"],
  ["username", "Username"],
  ["password", "Password"],
  ["designation", "Designation"],
  ["department", "Department"],
  ["position", "Position"],
  ["employmentType", "Employment Type"],
  ["startDate", "Start Date"],
  ["regularizationDate", "Date of Regularization"],
  ["basicPay", "Basic Pay"],
  ["timeIn", "Scheduled Time In"],
  ["timeOut", "Scheduled Time Out"],
];

const isBlank = (value) =>
  value === null || value === undefined || String(value).trim() === "";

// The labels of the starred fields Add Employee's form leaves blank, in form
// order; a value of spaces only is blank. Date of Regularization is starred only
// for a Regular employee. Empty when every starred field is filled in.
export const missingAddEmployeeFields = (form = {}) =>
  ADD_EMPLOYEE_REQUIRED.filter(
    ([key]) =>
      key !== "regularizationDate" || form.employmentType === "Regular",
  )
    .filter(([key]) => isBlank(form[key]))
    .map(([, label]) => label);

// The red line for the labels `missingAddEmployeeFields` returns
export const missingFieldsMessage = (labels) =>
  `Fill in every field marked *: ${labels.join(", ")}.`;

// ---- Add Employee's basic pay (C7b): sent for approval, never saved at once ----

// The hint under the Basic Pay box (brief "2026-12-15 C7", planner q)
export const BASIC_PAY_HINT =
  "Sent for approval when you add the employee. It counts from the start date once approved.";

// The server's own words for a bad amount (MESSAGES.amount in backend/utils/payChange.js)
export const BASIC_PAY_AMOUNT_MESSAGE =
  "Enter a basic pay of more than ₱0, with no more than 2 decimals.";

const toCentavos = (amount) => Math.round(amount * 100);

// S1. The amount rule of a pay change, read the way the server reads it (readAmount
// and isPayAmount in backend/utils/payChange.js): a number, or digits with at most 2
// decimals after trimming the spaces around them, above 0 and exact to the centavo.
// Never rounded: "25000.555" is refused, not saved as 25,000.56. Commas, "1e4", ".5"
// and "-5" are refused, as the server refuses them. Returns the message, or null for
// a good amount. A blank box is not checked here: it is named in the missing-fields
// line ("Basic Pay"), as the server answers it with "Basic pay is required.".
export const checkBasicPay = (value) => {
  if (isBlank(value)) return null;
  const typed = typeof value === "string" ? value.trim() : value;
  const amount =
    typeof typed === "number"
      ? typed
      : typeof typed === "string" && /^\d+(\.\d{1,2})?$/.test(typed)
        ? Number(typed)
        : NaN;
  const isPay =
    amount > 0 &&
    Number.isSafeInteger(toCentavos(amount)) &&
    toCentavos(amount) / 100 === amount;
  return isPay ? null : BASIC_PAY_AMOUNT_MESSAGE;
};

// The done window's words; `sent` and `notSent` are the server's two messages, used
// when a reply carries none
export const ADD_EMPLOYEE_DONE = {
  sent: "Employee account created. The basic pay was sent for approval.",
  notSent: "Employee account created. The basic pay was not sent for approval.",
  created: "Employee account created.",
  setPay: "Use Set basic pay on the employee's profile.",
};

const replyText = (value) => (typeof value === "string" ? value.trim() : "");

// S2. The done window's lines from POST /api/employee/add-employee-via-admin's reply
// { message, payRequest: { sent: true } | { sent: false, reason } }:
// - sent: the server's message
// - not sent, with a reason: the server's message ending in a colon instead of its
//   full stop, the reason, then "Use Set basic pay on the employee's profile."
// - not sent, no reason: the server's message, then the Set basic pay line
// - no payRequest (or one without `sent` true or false): the server's message as it
//   is, with no Set basic pay line, since nothing says the pay was not sent
export const addEmployeeDoneLines = (reply) => {
  const message = replyText(reply?.message);
  const sent = reply?.payRequest?.sent;
  if (sent === true) return [message || ADD_EMPLOYEE_DONE.sent];
  if (sent !== false) return [message || ADD_EMPLOYEE_DONE.created];

  const head = message || ADD_EMPLOYEE_DONE.notSent;
  const reason = replyText(reply.payRequest.reason);
  if (!reason) return [head, ADD_EMPLOYEE_DONE.setPay];
  return [`${head.replace(/[.:]$/, "")}:`, reason, ADD_EMPLOYEE_DONE.setPay];
};

// The same lines as one paragraph, for the done window's single message
export const addEmployeeDoneMessage = (reply) =>
  addEmployeeDoneLines(reply).join(" ");

// Employees page search: the columns the table shows (Employee ID, Last Name,
// First Name, Designation, Department, Position, Employment Type) plus email and
// username, ignoring capitals. Empty values are skipped; an empty query keeps
// every row.
export const matchesEmployeeSearch = (row, query) => {
  const text = String(query ?? "").trim().toLowerCase();
  if (!text) return true;
  const job = row?.jobDescription || {};
  return [
    row?.employeeId,
    row?.lastName,
    row?.firstName,
    job.designation,
    job.department,
    job.position,
    job.employmentType,
    row?.email,
    row?.username,
  ].some(
    (value) => !isBlank(value) && String(value).toLowerCase().includes(text),
  );
};
