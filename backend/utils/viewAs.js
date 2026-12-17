// See as employee (Super Admin all pages brief, Dec 17, PR SA3, rules 6 to 8). The main
// account (Super Admin) may read an employee's own pages read-only: GET
// /api/auth/view-as/:userId gives that person's /me reply, and the Filing lists take
// `?userId=`. Nothing is stored: seeing-as lives in the browser tab only.
// - Rule 6 and 7: only the main account names someone else; anyone else who does is
//   refused as for a page they can't open, with no hint that the read exists. A bad id
//   is 400; a missing account, or an Admin or Super Admin one, is 404 (they are hidden).
// - Rule 8: admin accounts are not employees (Nov 5 roles plan), so they never file,
//   edit or delete a leave or overtime of their own.
const mongoose = require("mongoose");

const { isAdminRole, isSuperAdmin } = require("../config/roles");
const { findVisibleUser } = require("./hiddenAccounts");

const MESSAGES = {
  noAccess: "You do not have access to this page",
  invalidId: "Invalid user ID",
  notFound: "Employee not found",
  adminNoRecord: "Admin accounts have no employee record.",
};

const CODES = {
  noAccess: "PAGE_ACCESS_DENIED",
  adminNoRecord: "ADMIN_NO_EMPLOYEE_RECORD",
};

// Rules 6 and 7, the part that needs no database: why `caller` (req.currentUser) may
// not read as the account `userId`, or null when the id is worth looking up.
// { status, message, code? }. The role is checked first, so a refused caller learns
// nothing about the id.
const viewAsRefusal = (caller, userId) => {
  if (!isSuperAdmin(caller?.role)) {
    return { status: 403, message: MESSAGES.noAccess, code: CODES.noAccess };
  }
  if (typeof userId !== "string" || !mongoose.isValidObjectId(userId)) {
    return { status: 400, message: MESSAGES.invalidId };
  }
  return null;
};

// Rules 6 and 7 in full: viewAsRefusal, then 404 when no Employee-role account has the
// id (a missing one, and a hidden Admin or Super Admin one, answer alike). Returns the
// refusal, or null when the caller may read as that person. Reads only.
const checkViewAs = async (caller, userId) => {
  const refusal = viewAsRefusal(caller, userId);
  if (refusal) return refusal;
  if (!(await findVisibleUser(userId))) {
    return { status: 404, message: MESSAGES.notFound };
  }
  return null;
};

// Rule 7: true when a request names whose records it wants (`?userId=`, even empty)
const namesSomeone = (query) => query?.userId !== undefined;

// Rule 8: why `caller` may not file, edit or delete a leave or overtime of its own,
// or null for an Employee. { status, message, code }
const adminFilingRefusal = (caller) =>
  isAdminRole(caller?.role)
    ? { status: 403, message: MESSAGES.adminNoRecord, code: CODES.adminNoRecord }
    : null;

module.exports = {
  MESSAGES,
  CODES,
  viewAsRefusal,
  checkViewAs,
  namesSomeone,
  adminFilingRefusal,
};
