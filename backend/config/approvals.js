// Pay change approval constants: the only place these titles, statuses and limits are
// spelled.
//
// The Vice President and the President are read from the employee's position in
// Settings (trimmed, in any case), and there is only one of each. Every department has
// one head, picked in Settings > Manage, except the Board: the President heads it.
// ("Admin" is an ordinary department name; Admin is also an account role.)
const PRESIDENT = "President";
const VICE_PRESIDENT = "Vice President";
const BOARD_DEPARTMENT = "Board";

// Only one Active employee may hold each of these positions
const ONE_OF_EACH = [VICE_PRESIDENT, PRESIDENT];

// Dropdown values the approvals depend on; the dropdown route refuses to remove or
// rename them. The Logistics module has its own list in config/logistics.js.
const PROTECTED_POSITIONS = ONE_OF_EACH;
const PROTECTED_DEPARTMENTS = [BOARD_DEPARTMENT];

// The effectivity date can be up to this many months from today
const MAX_FUTURE_MONTHS = 6;
// The longest reason or note
const MAX_REASON = 500;
// A change above this percentage gets a warning
const LARGE_CHANGE_PERCENT = 50;

// A first pay (none approved yet) or a change of one
const KINDS = { FIRST: "First", CHANGE: "Change" };

// The steps of a chain. The main account decides only the President's own change.
const STAGES = {
  HEAD: "Head",
  VICE_PRESIDENT: "VicePresident",
  PRESIDENT: "President",
  SUPER_ADMIN: "SuperAdmin",
};
// How the screens name them ("Super Admin" is never shown)
const STAGE_LABELS = {
  [STAGES.HEAD]: "Department head",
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

// Why a department head's step is skipped
const SKIP_REASONS = { NO_HEAD: "no head", OWN_PAY: "own pay" };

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
  RESPONSES,
  PAY_SOURCES,
};
