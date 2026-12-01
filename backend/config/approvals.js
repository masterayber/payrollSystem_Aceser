// Pay change approval constants: the only place these titles are spelled.
//
// The Vice President and the President are read from the employee's position in
// Settings (trimmed, in any case), and there is only one of each. Every department has
// one head, picked in Settings > Manage, except Admin: the President heads it.
const PRESIDENT = "President";
const VICE_PRESIDENT = "Vice President";
const ADMIN_DEPARTMENT = "Admin";

// Only one Active employee may hold each of these positions
const ONE_OF_EACH = [VICE_PRESIDENT, PRESIDENT];

// Dropdown values the approvals depend on; the dropdown route refuses to remove or
// rename them. The Logistics module has its own list in config/logistics.js.
const PROTECTED_POSITIONS = ONE_OF_EACH;
const PROTECTED_DEPARTMENTS = [ADMIN_DEPARTMENT];

module.exports = {
  PRESIDENT,
  VICE_PRESIDENT,
  ADMIN_DEPARTMENT,
  ONE_OF_EACH,
  PROTECTED_POSITIONS,
  PROTECTED_DEPARTMENTS,
};
