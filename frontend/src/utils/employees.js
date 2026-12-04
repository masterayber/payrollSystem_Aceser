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
