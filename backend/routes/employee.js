const express = require("express");
const mongoose = require("mongoose");

const {
  requireAdmin,
  requireAdminPage,
  requireSuperAdmin,
  refuseOwnLinkedEmployee,
  requireSignupToken,
} = require("../middleware/accessMiddleware");
const User = require("../models/authUsers");
const Employee = require("../models/employees");
const Settings = require("../models/settings");
const PayChangeRequest = require("../models/payChangeRequest");

const {
  checkJobDetails,
  checkNewEmployeeJob,
  checkResignation,
} = require("../utils/jobDetails");
const { emitToUsers } = require("../utils/realtime");
const {
  nextEmployeeId,
  createEmployeeAccount,
} = require("../utils/employeeAccount");
const { isAdminRole, isPlainAdmin } = require("../config/roles");
const { refreshDefaultIcon } = require("../utils/profileIcon");
const {
  PAY_NOT_SHARED,
  payScope,
  canSeePay,
  jobFor,
  settingsFor,
  sendsBasicPay,
} = require("../utils/payVisibility");
const { isHiddenAccount } = require("../utils/hiddenAccounts");
const {
  oneOfEachTitle,
  titleRefusal,
  savedTitleRefusal,
  releaseHeadSlots,
} = require("../utils/departmentHeads");
const { releaseApproverLinks } = require("../utils/approverLinks");
const {
  MESSAGES: PAY_MESSAGES,
  lockRefusal,
  removesPayOnRecord,
  editPayRefusal,
} = require("../utils/payChange");
const {
  loadLockFacts,
  cancelOpenRequest,
  sendFirstPay,
} = require("../utils/payChangeRecords");
const { normalize } = require("../utils/logisticsAccess");
const { ignoreCase } = require("../utils/ignoreCase");
const { takenRefusal } = require("../utils/takenIdentifiers");
const {
  checkNewPassword,
  forcesPasswordChange,
} = require("../utils/password");
const { logActivity } = require("../middleware/activityLog");
const { PASSWORD_RESET, personName } = require("../utils/activityLog");

const router = express.Router();

// Super Admin and Admin accounts are hidden: the profile, edit, delete, resign and
// reinstate routes answer for them exactly as for a missing account (404).
//
// Guards: the employee list is open to any Admin (pickers on other pages need it);
// everything else on the Employees screen needs the "employees" tick; delete is Super
// Admin only. An Admin can't edit, resign or reinstate its own linked employee.
//
// Pay (utils/payVisibility.js): an Admin sees basic pay only for the employees on its
// pay list; for anyone else the list and profile give `basicPay: null` and
// `payHidden: true`, and an edit carrying `basicPay` is refused. Add Employee needs a
// basic pay from anyone, and puts the new employee on the adding Admin's pay list. The
// Super Admin sees all pay. Where the pay is shown, `payNotSet: true` marks a pay not
// yet set (a self sign-up's starting 0, or none).
//
// Add saves no basic pay either (the switch-over, C7b): the new account has none and is
// marked "Pay needs an update", and the typed pay goes out as a first-pay request from
// the start date (utils/payChangeRecords.js sendFirstPay), whoever adds, with or without
// the Pay Changes tick. When the request can't start (no HR head, Vice President or
// President, two holders of one title, an Admin linked to an approver, no start date, a
// start date more than 6 months ahead, a database fault) the account is still created and
// the reply says why. The reply and the activity log never hold the amount.
//
// Edit takes no basic pay (the switch-over, C7a; utils/payChange.js editPayRefusal): it
// never saves one, never clears "Pay needs an update" and never writes a pay history
// record. A pay that differs from the saved one is refused (400, nothing saved) and
// points to Change basic pay or Set basic pay, which send it for approval
// (routes/payChanges.js); the same amount, or a blank one for someone with no pay yet,
// is ignored and the rest of the edit saves.
//
// Approvers (utils/departmentHeads.js): there is one Vice President and one President
// among the Active employees, so Add, Edit and Reinstate refuse a second (409). A
// department head who moves to another department, resigns or is deleted is no longer
// its head. A move also clears the person's approver and default reliever, and every
// place they were someone else's (AP8, utils/approverLinks.js).
//
// Pay changes (utils/payChange.js lockRefusal; all 409, nothing saved): while a pay
// change is open for an employee, Edit refuses a move to another department (rule 21)
// and a position that makes them, or stops them being, the Vice President or the
// President (rule 22). While pay changes wait on their step, the HR head can't be moved
// out of HR (rule 23), and the Vice President and the President can't change position
// (rule 24) or be marked resigned (rule 25). A head who resigns or is deleted just
// leaves the slot empty. Deleting an employee cancels their open request (rule 28).
// Edit can't empty a basic pay on record (FP1, 400).
//
// "Pay awaiting approval" (C5 choice l): where the pay is shown, the list and profile
// give `jobDescription.openPayChange`, the open request's kind ("First" or "Change");
// the key is left out when nothing is open, and on a redacted row.
const requireEmployeesPage = requireAdminPage("employees");
const notOwnRecord = (param) =>
  refuseOwnLinkedEmployee((req) => req.params[param]);

// The job description as the scope may see it (jobFor), with `openPayChange` when a
// request is open (`openKind`, else null) and the pay is shown
const jobWithOpenPayChange = (scope, userId, job, openKind) => {
  const shown = jobFor(scope, userId, job);
  return openKind && canSeePay(scope, userId)
    ? { ...shown, openPayChange: openKind }
    : shown;
};

// Router for getting all the employees data. Only active employees, unless
// ?includeResigned=true (the Employees page lists resigned employees at the bottom).
router.get("/employees", requireAdmin, async (req, res) => {
  const statuses =
    req.query.includeResigned === "true" ? ["Active", "Resigned"] : ["Active"];

  try {
    const employees = await Employee.aggregate([
      {
        $lookup: {
          from: "settings",
          localField: "userId",
          foreignField: "userId",
          as: "settings",
        },
      },
      {
        $unwind: {
          path: "$settings",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $lookup: {
          from: "auths",
          localField: "email",
          foreignField: "email",
          as: "userDetails",
        },
      },
      { $unwind: "$userDetails" },
      {
        $match: {
          "userDetails.status": { $in: statuses },
          "userDetails.role": "Employee",
        },
      },
      {
        $project: {
          _id: "$userDetails._id",
          employeeId: 1,
          firstName: 1,
          lastName: 1,
          email: 1,
          gender: 1,
          username: "$userDetails.username",
          status: "$userDetails.status",
          createdAt: "$userDetails.createdAt",
          jobDescription: {
            $ifNull: [
              "$settings.general.jobDescription",
              {
                designation: "",
                department: "",
                position: "",
                employmentType: "",
                startDate: "",
                regularizationDate: null,
                basicPay: null,
                schedule: { timeIn: "", timeOut: "" },
              },
            ],
          },
        },
      },
    ]);

    const scope = payScope(req.currentUser);
    // One read of every open pay change request: account id -> kind
    const openRequests = await PayChangeRequest.find({ open: true })
      .select("userId kind")
      .lean();
    const openKinds = new Map(
      openRequests.map((one) => [String(one.userId), one.kind]),
    );
    res.status(200).json(
      employees.map((row) => ({
        ...row,
        jobDescription: jobWithOpenPayChange(
          scope,
          row._id,
          row.jobDescription,
          openKinds.get(String(row._id)) ?? null,
        ),
      })),
    );
  } catch (err) {
    console.error("Error fetching employees:", err);
    res.status(500).json({ message: "Error fetching employees" });
  }
});

// One employee's full profile, for the admin profile page
router.get("/employees/:userId", requireEmployeesPage, async (req, res) => {
  try {
    const { userId } = req.params;
    if (!mongoose.isValidObjectId(userId)) {
      return res.status(400).json({ message: "Invalid user id" });
    }

    const [user, employee, settings, openRequest] = await Promise.all([
      User.findById(userId)
        .select("username email role status profilePhoto createdAt lastLogin")
        .lean(),
      Employee.findOne({ userId }).lean(),
      Settings.findOne({ userId }).select("general.jobDescription").lean(),
      PayChangeRequest.findOne({ userId, open: true }).select("kind").lean(),
    ]);

    if (!user || isAdminRole(user.role)) {
      return res.status(404).json({ message: "User not found" });
    }

    const job = settings?.general?.jobDescription || {};

    res.status(200).json({
      ...user,
      employee: employee || {},
      jobDescription: jobWithOpenPayChange(
        payScope(req.currentUser),
        userId,
        {
          designation: job.designation || "",
          department: job.department || "",
          position: job.position || "",
          employmentType: job.employmentType || "",
          startDate: job.startDate || "",
          regularizationDate: job.regularizationDate || "",
          basicPay: job.basicPay ?? null,
          payNotSet: job.payNotSet === true,
          vacationLeaveOpening: job.vacationLeaveOpening || 0,
          resignationDate: job.resignationDate || "",
          resignationReason: job.resignationReason || "",
          schedule: {
            timeIn: job.schedule?.timeIn || "",
            timeOut: job.schedule?.timeOut || "",
          },
        },
        openRequest?.kind ?? null,
      ),
    });
  } catch (err) {
    console.error("Error fetching employee:", err);
    res.status(500).json({ message: "Error fetching employee" });
  }
});

// Additional Information Route
router.post("/update-info", requireSignupToken, async (req, res) => {
  const {
    birthday,
    contactNumber,
    gender,
    contactFirstName,
    contactLastName,
    contactEmergency,
    contactAddress,
  } = req.body;

  try {
    const employee = await Employee.findOne({ userId: req.signupUserId });
    if (!employee) {
      return res.status(404).json({ message: "Employee not found" });
    }

    employee.birthday = birthday;
    employee.contactNumber = contactNumber;
    employee.gender = gender;
    employee.emergencyDetails.contactFirstName = contactFirstName;
    employee.emergencyDetails.contactLastName = contactLastName;
    employee.emergencyDetails.contactEmergency = contactEmergency;
    employee.emergencyDetails.contactAddress = contactAddress;

    await employee.save();

    // The default icon follows the chosen gender (utils/profileIcon.js)
    const user = await User.findById(req.signupUserId);
    if (user) {
      const icon = await refreshDefaultIcon(user, { gender: employee.gender });
      if (icon.changed) await user.save();
    }

    res.status(200).json({
      message: "Additional info updated successfully",
      userId: employee._id,
    });
  } catch (err) {
    console.error("Additional information error:", err);
    res.status(500).json({ message: "Server error. Please try again later" });
  }
});

// Account Created Route (last signup step, same signup token)
router.get("/created-account/:id", requireSignupToken, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid id" });
    }

    const employee = await Employee.findOne({
      _id: req.params.id,
      userId: req.signupUserId,
    });

    if (!employee) {
      return res.status(404).json({ message: "User not found" });
    }

    res.status(200).json({
      firstName: employee.firstName,
      lastName: employee.lastName,
      gender: employee.gender,
    });
  } catch (err) {
    console.error("Account created error:", err);
    res.status(500).json({ message: "Server error. Please try again later." });
  }
});

// Route for duplicate user identifiers. Username, email and Employee ID are compared
// ignoring case.
router.post("/check-user-exists", requireEmployeesPage, async (req, res) => {
  const { email, username, employeeId, excludeId } = req.body;
  const result = {};

  if (email) {
    const emailExists = await User.findOne({
      email: ignoreCase(email),
      _id: { $ne: excludeId },
    });
    if (emailExists) result.email = true;
  }

  if (username) {
    const usernameExists = await User.findOne({
      username: ignoreCase(username),
      _id: { $ne: excludeId },
    });
    if (usernameExists) result.username = true;
  }

  if (employeeId) {
    const employeeIdExists = await Employee.findOne({
      employeeId: ignoreCase(employeeId),
      userId: { $ne: excludeId },
    });
    if (employeeIdExists) result.employeeId = true;
  }

  res.json(result);
});

// Route for deleting employee (Super Admin only). The person is also taken off every
// Admin's pay list, unlinked from any Admin and no longer head of a department.
router.delete(
  "/delete-employee/:employeeId",
  requireSuperAdmin,
  logActivity("employee.delete"),
  async (req, res) => {
    try {
      const { employeeId } = req.params;

      const employee = await Employee.findOne({ employeeId });
      if (
        !employee ||
        isAdminRole(employee.role) ||
        (await isHiddenAccount(employee.userId))
      ) {
        return res.status(404).json({ message: "Employee not found" });
      }

      // The activity log keeps the name and Employee ID the person had
      res.locals.activity = {
        targetId: employee.userId,
        targetName: personName(employee),
      };

      // Rule 28: their open pay change request is cancelled, before anything is deleted
      await cancelOpenRequest(employee.userId, req.currentUser);

      await User.deleteOne({ _id: employee.userId });

      await Settings.deleteOne({ userId: employee.userId });

      await Employee.deleteOne({ employeeId });

      await User.updateMany(
        { payAccess: employee.userId },
        { $pull: { payAccess: employee.userId } },
      );
      await User.updateMany(
        { linkedEmployeeId: employee.userId },
        { $unset: { linkedEmployeeId: 1 } },
      );
      await releaseHeadSlots(employee.userId);

      res.status(200).json({ message: "Employee deleted successfully" });
    } catch (error) {
      console.error("Error deleting employee:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  },
);

router.get("/latest-employeeId", requireEmployeesPage, async (req, res) => {
  try {
    const newEmployeeId = await nextEmployeeId();
    res.json({ newEmployeeId });
  } catch (error) {
    console.error("Error fetching latest Employee ID", error);
    return res
      .status(500)
      .json({ message: "Failed to fetch latest employee ID" });
  }
});

// Marks an employee as resigned. They can no longer log in (every route only lets
// Active accounts through), and their attendance, filings and pay records are kept.
router.patch(
  "/employees/:userId/resign",
  requireEmployeesPage,
  notOwnRecord("userId"),
  logActivity("employee.resign"),
  async (req, res) => {
    try {
      const { userId } = req.params;
      if (!mongoose.isValidObjectId(userId)) {
        return res.status(400).json({ message: "Invalid user id" });
      }
      if (String(req.user.userId) === userId) {
        return res
          .status(400)
          .json({ message: "You can't mark your own account as resigned." });
      }
      if (await isHiddenAccount(userId)) {
        return res.status(404).json({ message: "User not found" });
      }

      const settings = await Settings.findOne({ userId })
        .select("general.jobDescription")
        .lean();
      const resignation = checkResignation(
        req.body,
        settings?.general?.jobDescription,
      );
      if (resignation.error) {
        return res.status(400).json({ message: resignation.error });
      }

      // Rule 25: the Vice President or the President can't be marked resigned while pay
      // changes wait on their step. Nobody else is locked: a head who resigns leaves the
      // slot empty, and their own open request stays open.
      const heldTitle = oneOfEachTitle(
        settings?.general?.jobDescription?.position,
      );
      const lock =
        heldTitle &&
        lockRefusal(await loadLockFacts(userId), { resignsAs: heldTitle });
      if (lock) {
        return res.status(lock.status).json({ message: lock.error });
      }

      // The Active filter is part of the update, so it only happens once
      const user = await User.findOneAndUpdate(
        { _id: userId, status: "Active" },
        { status: "Resigned", updatedAt: new Date() },
      );
      if (!user) {
        const exists = await User.exists({ _id: userId });
        return exists
          ? res
              .status(409)
              .json({ message: "Only an active employee can resign." })
          : res.status(404).json({ message: "User not found" });
      }

      await Settings.findOneAndUpdate(
        { userId },
        {
          $set: {
            "general.jobDescription.resignationDate":
              resignation.fields.resignationDate,
            "general.jobDescription.resignationReason":
              resignation.fields.resignationReason,
          },
        },
        { upsert: true },
      );
      await releaseHeadSlots(userId);

      res.status(200).json({ message: "Employee marked as resigned" });
    } catch (err) {
      console.error("Failed to mark as resigned:", err);
      res.status(500).json({ message: "Failed to mark as resigned" });
    }
  },
);

// Undoes a resignation, e.g. one marked by mistake: the account can log in again
router.patch(
  "/employees/:userId/reinstate",
  requireEmployeesPage,
  notOwnRecord("userId"),
  logActivity("employee.reinstate"),
  async (req, res) => {
    try {
      const { userId } = req.params;
      if (!mongoose.isValidObjectId(userId)) {
        return res.status(400).json({ message: "Invalid user id" });
      }
      if (await isHiddenAccount(userId)) {
        return res.status(404).json({ message: "User not found" });
      }

      // A second Vice President or President is refused before anything is saved.
      // Someone who isn't resigned gets the replies below, as before.
      const resigned = await User.exists({ _id: userId, status: "Resigned" });
      const secondTitle = resigned && (await savedTitleRefusal(userId));
      if (secondTitle) {
        return res.status(409).json({ message: secondTitle });
      }

      const user = await User.findOneAndUpdate(
        { _id: userId, status: "Resigned" },
        { status: "Active", updatedAt: new Date() },
      );
      if (!user) {
        const exists = await User.exists({ _id: userId });
        return exists
          ? res
              .status(409)
              .json({ message: "Only a resigned employee can be reinstated." })
          : res.status(404).json({ message: "User not found" });
      }

      await Settings.findOneAndUpdate(
        { userId },
        {
          $set: {
            "general.jobDescription.resignationDate": null,
            "general.jobDescription.resignationReason": "",
          },
        },
      );

      res.status(200).json({ message: "Employee reinstated" });
    } catch (err) {
      console.error("Failed to reinstate:", err);
      res.status(500).json({ message: "Failed to reinstate" });
    }
  },
);

// Add Employee: the "employees" tick, then an entry in the activity log
const addEmployeeGuard = [requireEmployeesPage, logActivity("employee.add")];

// What Add Employee answers (C7b): the account is created either way; `payRequest` says
// whether the basic pay went out for approval
const ADD_REPLIES = {
  sent: "Employee account created. The basic pay was sent for approval.",
  notSent: "Employee account created. The basic pay was not sent for approval.",
};
// The activity log entry's note: whether the first pay went out, never the amount
const ADD_NOTES = {
  sent: "First pay sent for approval",
  notSent: "First pay not sent",
};

// Route for adding employee via admin manually. Refusal order: page tick (guard),
// password, basic pay required, the basic pay amount (more than 0, at most 2 decimals),
// job details, taken, a second Vice President or President; nothing is created on a
// refusal. Then the account is created with no basic pay and "Pay needs an update", the
// adding Admin's pay list gains it, and the typed pay is sent for approval (or not, with
// the reason). 201 { message, user, employee, settings, payRequest }, `payRequest`
// { sent: true } or { sent: false, reason }; no amount anywhere in it.
router.post("/add-employee-via-admin", addEmployeeGuard, async (req, res) => {
  try {
    // The password rule, whoever adds the employee; checked before anything is created
    const passwordRefusal = checkNewPassword({
      next: req.body.password,
      wording: "plain",
    });
    if (passwordRefusal) {
      return res.status(400).json({ message: passwordRefusal });
    }

    // A basic pay must be entered, by the Super Admin or any Admin, and be more than 0
    // with at most 2 decimals; then the usual job checks
    const job = checkNewEmployeeJob(req.body);
    if (job.error) {
      return res.status(400).json({ message: job.error });
    }

    // A username, email or Employee ID someone else uses, in any case
    const { username, email, employeeId } = req.body;
    const taken = await takenRefusal({ username, email, employeeId });
    if (taken) {
      return res.status(400).json({ message: taken });
    }

    const secondTitle = await titleRefusal(req.body.position);
    if (secondTitle) {
      return res.status(409).json({ message: secondTitle });
    }

    // Always an Employee-role account; a role or mustChangePassword sent in the body
    // is ignored. The admin chose this password, so the new account must change it
    // at first sign-in. No basic pay is saved (it stays null): the account is marked
    // "Pay needs an update" until the first pay's final approval (AE2, N11).
    const { user, employee, settings } = await createEmployeeAccount(
      req.body,
      { ...job.fields, payNotSet: true },
      { mustChangePassword: true },
    );

    // An Admin who adds an employee goes on to see their pay: the new id joins its own
    // pay list (the Super Admin sees all pay and keeps no list)
    let scopeUser = req.currentUser;
    if (isPlainAdmin(req.currentUser.role)) {
      await User.updateOne(
        { _id: req.currentUser._id },
        { $addToSet: { payAccess: user._id } },
      );
      scopeUser = {
        ...req.currentUser,
        payAccess: [...(req.currentUser.payAccess || []), user._id],
      };
    }

    // The typed pay goes out as a first-pay request (AE3, AE4), or the reason it can't
    // (AE6, decision 1(a)); either way the account stays
    const firstPay = await sendFirstPay(req.currentUser, user._id, job.amount);
    const payRequest = firstPay.sent
      ? { sent: true }
      : { sent: false, reason: firstPay.reason };
    res.locals.activity = {
      targetId: user._id,
      note: firstPay.sent ? ADD_NOTES.sent : ADD_NOTES.notSent,
    };

    // Never send the password hash or a reset token back
    const userReply = user.toObject();
    delete userReply.password;
    delete userReply.resetToken;

    res.status(201).json({
      message: firstPay.sent ? ADD_REPLIES.sent : ADD_REPLIES.notSent,
      user: userReply,
      employee,
      settings: settingsFor(payScope(scopeUser), user._id, settings.toObject()),
      payRequest,
    });
  } catch (error) {
    console.error("Error adding employee:", error);
    res.status(500).json({ message: "Internal Server Error" });
  }
});

router.put(
  "/edit-employee-via-admin/:id",
  requireEmployeesPage,
  notOwnRecord("id"),
  logActivity("employee.edit"),
  async (req, res) => {
    try {
      const userId = req.params.id;
      if (!mongoose.isValidObjectId(userId)) {
        return res.status(400).json({ message: "Invalid user id" });
      }

      const {
        username,
        password,
        email,
        designation,
        department,
        position,
        employmentType,
        startDate,
        timeIn,
        timeOut,
      } = req.body;

      const user = await User.findById(userId);
      if (!user || isAdminRole(user.role)) {
        return res.status(404).json({ message: "User not found" });
      }

      // Rule 20: an edit carrying a basic pay for someone whose pay the caller can't
      // see is refused as a whole, before anything is checked or saved. A blank one
      // counts as not sent and is dropped, so the hidden pay is left as it is.
      const seesPay = canSeePay(payScope(req.currentUser), userId);
      if (!seesPay && sendsBasicPay(req.body)) {
        return res.status(403).json(PAY_NOT_SHARED);
      }
      const body = seesPay ? req.body : { ...req.body, basicPay: undefined };

      const saved = await Settings.findOne({ userId })
        .select("general.jobDescription")
        .lean();
      const savedJob = saved?.general?.jobDescription || {};
      const job = checkJobDetails(body, saved?.general?.jobDescription);
      if (job.error) {
        return res.status(400).json({ message: job.error });
      }
      // FP1: a basic pay on record can't be emptied here (a blank pay for someone whose
      // pay was never set stays allowed)
      if (removesPayOnRecord(job.fields.basicPay, savedJob)) {
        return res.status(400).json({ message: PAY_MESSAGES.payOnRecord });
      }
      // SW1: Edit takes no basic pay. One that differs from the saved pay is refused
      // before anything is saved; the same amount, or a blank one, goes on and is
      // ignored below.
      const payRefusal = editPayRefusal(body.basicPay, savedJob);
      if (payRefusal) {
        return res
          .status(payRefusal.status)
          .json({ message: payRefusal.error });
      }

      // A non-empty password is a reset and follows the password rule, whoever is
      // editing; refused before anything is saved. Blank means "no change".
      const resetsPassword = typeof password === "string" && password.trim() !== "";
      if (resetsPassword) {
        const passwordRefusal = checkNewPassword({
          next: password,
          wording: "plain",
        });
        if (passwordRefusal) {
          return res.status(400).json({ message: passwordRefusal });
        }
      }

      // A username, email or Employee ID another account uses, in any case; the
      // employee keeping their own (even in a new case) is fine
      const taken = await takenRefusal(
        { username, email, employeeId: req.body.employeeId },
        userId,
      );
      if (taken) {
        return res.status(400).json({ message: taken });
      }

      // A second Vice President or President is refused when the position is set. The
      // form sends the position with every save, so one that stays the same passes.
      const savedTitle = oneOfEachTitle(
        saved?.general?.jobDescription?.position,
      );
      const secondTitle =
        oneOfEachTitle(position) !== savedTitle &&
        (await titleRefusal(position, userId));
      if (secondTitle) {
        return res.status(409).json({ message: secondTitle });
      }

      // The pay change locks (rules 21 to 24), read only for a move to another
      // department (not a change of case or spacing) or a position that changes whether
      // the person is the Vice President or the President
      const movesDepartment =
        department !== undefined &&
        normalize(department) !== normalize(savedJob.department);
      const titleTo =
        position !== undefined ? oneOfEachTitle(position) : savedTitle;
      if (movesDepartment || titleTo !== savedTitle) {
        const lock = lockRefusal(await loadLockFacts(userId), {
          ...(movesDepartment ? { movedFrom: savedJob.department ?? "" } : {}),
          titleFrom: savedTitle,
          titleTo,
        });
        if (lock) {
          return res.status(lock.status).json({ message: lock.error });
        }
      }

      if (username !== undefined) user.username = username;
      if (email !== undefined) user.email = email;
      // save() runs the pre-save hook that hashes the password; findByIdAndUpdate would
      // skip the hook and store it in plain text. A password set for someone else must
      // be changed at their next sign-in; one set for the editor's own account does not
      // (the forced-change rule in utils/password.js). Without a password the flag is
      // left as it is.
      if (resetsPassword) {
        user.password = password;
        user.mustChangePassword = forcesPasswordChange({
          setBy: req.user.userId,
          account: user._id,
        });
        // The activity log says only that a password was set, never the password
        res.locals.activity = { changed: [PASSWORD_RESET] };
      }
      await user.save();

      const employeeUpdate = {};
      for (const field of [
        "firstName",
        "lastName",
        "employeeId",
        "email",
        "gender",
        "birthday",
        "contactNumber",
        "address",
        "emergencyDetails",
      ]) {
        if (req.body[field] !== undefined)
          employeeUpdate[field] = req.body[field];
      }
      // findOneAndUpdate answers with the record as it was before the save
      const before = await Employee.findOneAndUpdate(
        { userId },
        { $set: employeeUpdate },
      );

      // A changed gender switches a default icon to the new gender's; an uploaded
      // photo stays (utils/profileIcon.js)
      if (before && employeeUpdate.gender !== undefined) {
        const after = await Employee.findById(before._id).select("gender").lean();
        if (after && after.gender !== before.gender) {
          const icon = await refreshDefaultIcon(user, { gender: after.gender });
          if (icon.changed) {
            await User.updateOne(
              { _id: user._id },
              { $set: { profilePhoto: icon.profilePhoto } },
            );
          }
        }
      }

      const jobUpdate = {};
      const jobFields = {
        designation,
        department,
        position,
        employmentType,
        startDate,
      };
      for (const [field, value] of Object.entries(jobFields)) {
        if (value !== undefined) {
          jobUpdate[`general.jobDescription.${field}`] = value;
        }
      }

      // The checked fields, without the basic pay (SW2 to SW4): Edit never writes the
      // pay or "Pay needs an update", so a sign-up's starting 0 stays 0 and stays
      // marked. Only a pay change's final approval sets them.
      for (const [field, value] of Object.entries(job.fields)) {
        if (field === "basicPay") continue;
        jobUpdate[`general.jobDescription.${field}`] = value;
      }

      if (timeIn !== undefined) {
        jobUpdate["general.jobDescription.schedule.timeIn"] = timeIn;
      }
      if (timeOut !== undefined) {
        jobUpdate["general.jobDescription.schedule.timeOut"] = timeOut;
      }
      if (Object.keys(jobUpdate).length > 0) {
        await Settings.findOneAndUpdate({ userId }, { $set: jobUpdate });
      }

      // A head who moved to another department (or to none) no longer heads the old one
      if (department !== undefined) {
        await releaseHeadSlots(userId, { unlessIn: department });
      }

      // AP8: a move (not a change of case or spacing) clears the approver links both
      // ways, since all of them must be from the same department
      if (movesDepartment) {
        await releaseApproverLinks(userId);
      }

      // A changed position or department changes the person's logistics roles
      if (position !== undefined || department !== undefined) {
        emitToUsers([userId], "access.changed", { reason: "jobDescription" });
      }

      res.status(200).json({ message: "Employee updated successfully" });
    } catch (error) {
      console.error("Failed to update employee:", error);
      res.status(500).json({ message: "Failed to update employee" });
    }
  },
);

module.exports = router;
