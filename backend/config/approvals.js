// Pay change approval constants: the only place these titles, statuses and limits are
// spelled.
//
// The Vice President and the President are read from the employee's position in
// Settings (trimmed, in any case), and there is only one of each. Every department has
// one head, picked in Settings > Manage, except the Board: the President heads it.
// The HR head is the head of the department named "HR". ("Admin" is an ordinary
// department name; Admin is also an account role.)
//
// Filings (leave and overtime) go: the department head (or the employee's approver),
// then the HR head, then the Vice President (utils/filingChain.js). Pay changes go: the
// HR head, then the Vice President, then the President (utils/payChange.js).
const PRESIDENT = "President";
const VICE_PRESIDENT = "Vice President";
const BOARD_DEPARTMENT = "Board";
const HR_DEPARTMENT = "HR";

// Only one Active employee may hold each of these positions
const ONE_OF_EACH = [VICE_PRESIDENT, PRESIDENT];

// Dropdown values the approvals depend on; the dropdown route refuses to remove or
// rename them. The Logistics module has its own list in config/logistics.js.
const PROTECTED_POSITIONS = ONE_OF_EACH;
const PROTECTED_DEPARTMENTS = [BOARD_DEPARTMENT, HR_DEPARTMENT];

// The effectivity date can be up to this many months from today
const MAX_FUTURE_MONTHS = 6;
// The longest reason or note
const MAX_REASON = 500;
// A change above this percentage gets a warning
const LARGE_CHANGE_PERCENT = 50;

// A first pay (none approved yet) or a change of one
const KINDS = { FIRST: "First", CHANGE: "Change" };

// The steps of a chain. A pay change takes HR_HEAD, VICE_PRESIDENT, PRESIDENT, and
// SUPER_ADMIN for the President's own change only. A filing takes APPROVER or HEAD (its
// step 1), HR_HEAD, VICE_PRESIDENT, and PRESIDENT for a Board member's.
const STAGES = {
  APPROVER: "Approver",
  HEAD: "Head",
  HR_HEAD: "HrHead",
  VICE_PRESIDENT: "VicePresident",
  PRESIDENT: "President",
  SUPER_ADMIN: "SuperAdmin",
};
// How the screens name them ("Super Admin" is never shown)
const STAGE_LABELS = {
  [STAGES.APPROVER]: "Approver",
  [STAGES.HEAD]: "Department head",
  [STAGES.HR_HEAD]: "HR head",
  [STAGES.VICE_PRESIDENT]: "Vice President",
  [STAGES.PRESIDENT]: "President",
  [STAGES.SUPER_ADMIN]: "Main account",
};

const REQUEST_STATUS = {
  PENDING: "Pending",
  // Shown as "Returned with changes"
  RETURNED: "Returned",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};

// How a round ends (null while it runs)
const ROUND_OUTCOMES = [
  REQUEST_STATUS.APPROVED,
  REQUEST_STATUS.REJECTED,
  REQUEST_STATUS.RETURNED,
  REQUEST_STATUS.CANCELLED,
];

const STEP_STATUS = {
  // Its turn hasn't come
  WAITING: "Waiting",
  // Its turn now
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  RETURNED: "Returned",
  SKIPPED: "Skipped",
};

// Why a pay change's HR head step is skipped: the employee is the HR head
const SKIP_REASONS = { OWN_PAY: "own pay" };

// A filing's steps (utils/filingChain.js). Its own status stays Pending, Approved or
// Disapproved, as today.
const FILING_STEP_STATUS = {
  // Its turn hasn't come, or the filing ended before it ("not reached")
  WAITING: "Waiting",
  // Its turn now
  PENDING: "Pending",
  APPROVED: "Approved",
  DISAPPROVED: "Disapproved",
  SKIPPED: "Skipped",
};
// "same person": approved with the step before it, by the one person who acts for both
// (decision 1). "decided on the Filing page": a later step of a filing decided there.
const FILING_SKIP_REASONS = {
  SAME_PERSON: "same person",
  FILING_PAGE: "decided on the Filing page",
};
// Where a filing step was decided
const FILING_VIA = {
  APPROVALS: "Approvals",
  FILING_PAGE: "Filing page",
  MAIN_ACCOUNT: "Main account",
};

// The requester's answer to returned changes
const RESPONSES = {
  ACCEPTED: "Accepted",
  EDITED: "Edited",
  DECLINED: "Declined",
};

// Where a pay history record comes from: the starting pay, a save made before pay
// changes needed approval, or an approved change
const PAY_SOURCES = {
  BASELINE: "Baseline",
  DIRECT: "Direct",
  APPROVED: "Approved",
};

module.exports = {
  PRESIDENT,
  VICE_PRESIDENT,
  BOARD_DEPARTMENT,
  HR_DEPARTMENT,
  ONE_OF_EACH,
  PROTECTED_POSITIONS,
  PROTECTED_DEPARTMENTS,
  MAX_FUTURE_MONTHS,
  MAX_REASON,
  LARGE_CHANGE_PERCENT,
  KINDS,
  STAGES,
  STAGE_LABELS,
  REQUEST_STATUS,
  ROUND_OUTCOMES,
  STEP_STATUS,
  SKIP_REASONS,
  FILING_STEP_STATUS,
  FILING_SKIP_REASONS,
  FILING_VIA,
  RESPONSES,
  PAY_SOURCES,
};
