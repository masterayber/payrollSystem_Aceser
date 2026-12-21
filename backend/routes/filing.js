const express = require("express");
const mongoose = require("mongoose");

const LeaveApplication = require("../models/leaveApplication");
const OvertimeApplication = require("../models/overtimeApplication");
const Attendance = require("../models/attendance");
const Settings = require("../models/settings");
const {
  requirePage,
  requireAdminPage,
  requireAuthenticated,
} = require("../middleware/accessMiddleware");
const { isAdminRole, isPlainAdmin } = require("../config/roles");
const {
  OWN_RECORD_MESSAGE,
  isOwnLinkedEmployee,
} = require("../utils/linkedEmployee");
const {
  findVisibleUser,
  isHiddenAccount,
  hiddenUserIds,
} = require("../utils/hiddenAccounts");

const {
  CREDIT_LEAVE_TYPES,
  toDateKey,
  manilaToday,
  leaveBalance,
  checkLeaveDates,
  leaveTypeError,
  workingDaysError,
  checkLeaveCredits,
} = require("../utils/leaveCredits");
const { logActivity } = require("../middleware/activityLog");
const { decisionAction, leaveNote } = require("../utils/activityLog");
const {
  buildFilingChain,
  waitingFilingStep,
  decideFilingStep,
} = require("../utils/filingChain");
const {
  loadApprovalContext,
  peopleWithLinks,
} = require("../utils/approverLinks");
const {
  MESSAGES: FILING_MESSAGES,
  withChain,
  firstApprovedStep,
  waitingName,
  filingPageRefusal,
  filingPageDecision,
  relieverOptions,
  leaveFormInfo,
  filingRead,
  approvalsEntry,
  filingPageEntry,
  loadFiler,
  loadDecisionContext,
  relieverRefusal,
} = require("../utils/filingApproval");

const {
  checkViewAs,
  namesSomeone,
  adminFilingRefusal,
} = require("../utils/viewAs");
const { filingUpdate, storeUpdate } = require("../utils/notifications");

const router = express.Router();

// After a Pending-only update or delete matched nothing: 404 if the request isn't the
// caller's, 409 if it is but an admin already decided it.
const respondNotPending = async (res, Model, id, userId, label) => {
  const existing = await Model.findOne({ _id: id, userId })
    .select("status")
    .lean();

  if (!existing) {
    return res.status(404).json({ error: `${label} not found.` });
  }

  return res.status(409).json({
    error: `This ${label.toLowerCase()} was already ${existing.status.toLowerCase()}, so it can't be changed.`,
  });
};

// A server fault answers with a fixed sentence under `error` (the key the Filing forms
// read); the raw detail goes to the server log only.
const SERVER_ERROR_MESSAGE = "Something went wrong. Please try again.";
const replyServerError = (res, logLabel, err) => {
  console.error(logLabel, err);
  return res.status(500).json({ error: SERVER_ERROR_MESSAGE });
};

// The job description and VL/SL requests an employee's leave credits are worked out from.
// `excludeId` leaves out the request being edited or approved.
const loadCreditData = async (userId, excludeId) => {
  const [settings, leaves] = await Promise.all([
    Settings.findOne({ userId }).select("general.jobDescription").lean(),
    LeaveApplication.find({
      userId,
      leaveType: { $in: CREDIT_LEAVE_TYPES },
      status: { $in: ["Pending", "Approved"] },
      ...(excludeId ? { _id: { $ne: excludeId } } : {}),
    }).lean(),
  ]);
  return { job: settings?.general?.jobDescription || {}, leaves };
};

// Why a VL or SL request doesn't fit the employee's credits, or null when it does
const creditError = async (userId, request, excludeId) => {
  if (!CREDIT_LEAVE_TYPES.includes(request.leaveType)) return null;
  const { job, leaves } = await loadCreditData(userId, excludeId);
  return checkLeaveCredits(job, leaves, request);
};

// The attendance day an overtime request points to must be the caller's own, eligible
// for overtime, and not already used by another request. `keepAttendanceId` is the day
// the request already uses when editing, which is allowed to stay filed.
// Returns an error message, or null when the day is fine.
const checkOvertimeDay = async (attendanceId, userId, keepAttendanceId) => {
  if (!attendanceId) return null;

  if (!mongoose.isValidObjectId(attendanceId)) {
    return "Invalid attendance record.";
  }

  const day = await Attendance.findOne({
    _id: attendanceId,
    userId,
    "overtime.isEligible": true,
  })
    .select("overtime.isFiled")
    .lean();

  if (!day) {
    return "That day isn't one of your overtime days.";
  }

  if (day.overtime?.isFiled && attendanceId.toString() !== keepAttendanceId) {
    return "Overtime for that day is already filed.";
  }

  return null;
};

// Admin Filing screen (the lists, leave credits on the profile, and the leave and
// overtime decisions): the "admin-filing" tick; the Super Admin always passes.
// Employee self-service routes keep requirePage("filing").
const requireFilingPage = requireAdminPage("admin-filing");

// The Filing tick check alone (requireFilingPage's last part), for routes that already
// signed the caller in
const filingTick = requireFilingPage[requireFilingPage.length - 1];

// A decision on a "leave" or "overtime" request. An Employee goes on to the Approvals
// page rules (FC5); everyone else needs the Filing tick (FC8). Then an entry in the
// activity log (Admin decisions only: approved or disapproved, by the status sent).
const decides = (kind) => [
  ...requireAuthenticated,
  (req, res, next) =>
    req.currentUser.role === "Employee" ? next() : filingTick(req, res, next),
  logActivity((req) => decisionAction(kind, req.body?.status)),
];

// An Admin deciding a request filed by its own linked employee: refused in this file's
// { error } shape, which the Filing screen shows
const ownRecordRefusal = (res) =>
  res
    .status(403)
    .json({ error: OWN_RECORD_MESSAGE, code: "OWN_EMPLOYEE_RECORD" });

// A refusal from utils/viewAs.js ({ status, message, code? }) in this file's { error }
// shape, which the Filing screen shows
const replyRefusal = (res, { status, message, code }) =>
  res.status(status).json({ error: message, ...(code ? { code } : {}) });

// Rule 8 (Super Admin brief): an admin account has no employee record, so it never
// files, edits or deletes a leave or overtime: 403 "Admin accounts have no employee
// record." before the request is read or anything saved. Goes after requirePage, which
// lets every admin account through.
const refuseAdminAccounts = (req, res, next) => {
  const refusal = adminFilingRefusal(req.currentUser);
  if (refusal) return replyRefusal(res, refusal);
  next();
};

// The guard on an employee's own filing saves: apply, edit and delete a leave or
// overtime (the Filing tick, then rule 8)
const ownFilingSave = [...requirePage("filing"), refuseAdminAccounts];

// Rule 7 (See as employee): whose Filing list a read answers with, in `req.listUserId`.
// The caller's own without `?userId=`, as before. With it, only the main account is
// answered: anyone else gets 403 "You do not have access to this page"; a bad id 400,
// a missing or hidden account 404 (checkViewAs). Reads only.
const listOwner = async (req, res, next) => {
  if (!namesSomeone(req.query)) {
    req.listUserId = req.user.userId;
    return next();
  }
  try {
    const refusal = await checkViewAs(req.currentUser, req.query.userId);
    if (refusal) return replyRefusal(res, refusal);
    req.listUserId = req.query.userId;
    next();
  } catch (err) {
    replyServerError(res, "Error checking whose list to read:", err);
  }
};

// Reads each filer once per request, as the chain reads them (loadFiler)
const filerReader = (context) => {
  const filers = new Map();
  return async (userId) => {
    const key = String(userId);
    if (!filers.has(key)) {
      filers.set(key, await loadFiler(userId, context.people));
    }
    return filers.get(key);
  };
};

// The Admin Filing lists: each "leave" or "overtime" row as it was, plus where its chain
// stands (filingPageEntry): `steps` with names and `step` (a Pending filing stored
// without a chain reads with one from step 1, FC12; a decided one stays without),
// `relieverName` (leave), `waiting`, and `canDecide`: whether the caller may decide it
// on the Filing page now (FC8). The row's `userId` is only read here, not sent.
const filingPageList = async (kind, apps, caller) => {
  const context = await loadApprovalContext();
  const filerOf = filerReader(context);
  const list = [];
  for (const { userId, ...app } of apps) {
    // Only a Pending filing reads its filer
    const filer = app.status === "Pending" ? await filerOf(userId) : null;
    list.push({
      ...app,
      ...filingPageEntry(kind, app, filer, caller, context),
    });
  }
  return list;
};

// The caller's own "leave" or "overtime" filings, newest first: each as stored, plus
// where its chain stands (filingRead): `steps` with names and `step`, `relieverName`
// (leave), and `waiting` ("Step 2 of 3: waiting for <name>")
const ownFilings = async (kind, userId) => {
  const docs = await DECIDE[kind].Model.find({ userId }).sort({
    appliedAt: -1,
  });
  if (docs.length === 0) return [];
  const context = await loadApprovalContext();
  const filer = await loadFiler(userId, context.people);
  return docs.map((doc) => {
    const stored = doc.toJSON();
    return { ...stored, ...filingRead(kind, stored, filer, context) };
  });
};

// The role is read from the database (the guard loads it), not from the token,
// so a token issued before a role change still works
router.get("/", requireFilingPage, async (req, res) => {
  if (!isAdminRole(req.currentUser.role))
    return res.status(400).json({ msg: "Access Denied" });

  try {
    // Super Admin and Admin requests never show in the list
    const apps = await LeaveApplication.aggregate([
      { $match: { userId: { $nin: await hiddenUserIds() } } },
      {
        $lookup: {
          from: "employees",
          localField: "userId",
          foreignField: "userId",
          as: "employee",
        },
      },
      {
        $unwind: {
          path: "$employee",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $project: {
          userId: 1,
          leaveType: 1,
          leaveDetails: 1,
          startDate: 1,
          endDate: 1,
          status: 1,
          appliedAt: 1,
          relieverId: 1,
          steps: 1,
          step: 1,
          employeeFirstName: "$employee.firstName",
          employeeLastName: "$employee.lastName",
          employeeEmail: "$employee.email",
        },
      },
      { $sort: { appliedAt: -1 } },
    ]);

    res.json(await filingPageList("leave", apps, req.currentUser));
  } catch (err) {
    replyServerError(res, "Error reading the leave requests:", err);
  }
});

// Route for getting all the leave requests of the user, each with where its chain
// stands (ownFilings). The main account may name an employee with `?userId=`
// (listOwner).
router.get(
  "/user-leave-requests",
  requirePage("filing"),
  listOwner,
  async (req, res) => {
    try {
      res.json(await ownFilings("leave", req.listUserId));
    } catch (error) {
      replyServerError(res, "Error fetching the leave requests:", error);
    }
  },
);

// The caller's own VL and SL balance
router.get("/leave-credits", requirePage("filing"), async (req, res) => {
  try {
    const { job, leaves } = await loadCreditData(req.user.userId);
    res.json(leaveBalance(job, leaves, manilaToday()));
  } catch (err) {
    replyServerError(res, "Error reading the leave credits:", err);
  }
});

// An employee's VL and SL balance, for the admin profile page
router.get("/leave-credits/:userId", requireFilingPage, async (req, res) => {
  const { userId } = req.params;
  if (!mongoose.isValidObjectId(userId)) {
    return res.status(400).json({ error: "Invalid user ID." });
  }

  try {
    // A missing account and a hidden one (Super Admin or Admin) have no credits
    if (!(await findVisibleUser(userId))) {
      return res.status(404).json({ error: "User not found." });
    }

    const { job, leaves } = await loadCreditData(userId);
    res.json(leaveBalance(job, leaves, manilaToday()));
  } catch (err) {
    replyServerError(res, "Error reading an employee's leave credits:", err);
  }
});

// Route for applying for leave. The type must be on the list (config/leaveTypes.js), the
// dates need a Monday-to-Friday day, and VL and SL must fit the employee's credits.
// The chain is built and saved with it (FC3), and the reliever, when one is picked, must
// be one of the reliever options and free on those days (RL2).
router.post("/apply-leave", ownFilingSave, async (req, res) => {
  const { leaveType, leaveDetails, startDate, endDate, relieverId } = req.body;

  const dates = checkLeaveDates({ startDate, endDate });
  if (dates.error) {
    return res.status(400).json({ error: dates.error });
  }

  const refusal = leaveTypeError(leaveType) || workingDaysError(dates);
  if (refusal) {
    return res.status(400).json({ error: refusal });
  }

  try {
    const error = await creditError(req.user.userId, { leaveType, ...dates });
    if (error) {
      return res.status(400).json({ error });
    }

    const context = await loadApprovalContext();
    const filer = await loadFiler(req.user.userId, context.people);
    const picked = relieverId != null && relieverId !== "";
    if (picked) {
      const refusal = await relieverRefusal(
        filer,
        relieverId,
        context.people,
        dates,
      );
      if (refusal) {
        return res.status(refusal.status).json({ error: refusal.error });
      }
    }

    const app = new LeaveApplication({
      userId: req.user.userId,
      leaveType,
      leaveDetails,
      startDate,
      endDate,
      ...(picked ? { relieverId } : {}),
      ...buildFilingChain(filer, context),
    });
    await app.save();
    res.status(201).json(app);
  } catch (err) {
    replyServerError(res, "Error applying for leave:", err);
  }
});

// Route for editing leave request. A change of type or dates is checked again, and so is
// the reliever (RL2) when it or the dates change; null or "" clears it. Refused once a
// step approved it (FC10).
router.patch("/edit-leave/:id", ownFilingSave, async (req, res) => {
  const { leaveType, leaveDetails, startDate, endDate, relieverId } = req.body;

  try {
    const current =
      mongoose.isValidObjectId(req.params.id) &&
      (await LeaveApplication.findOne({
        _id: req.params.id,
        userId: req.user.userId,
        status: "Pending",
      }).lean());

    const approvedAt = firstApprovedStep(current);
    if (approvedAt > 0) {
      return res.status(409).json({
        error: FILING_MESSAGES.editAfterApproval("leave", approvedAt),
      });
    }

    const datesChange = [startDate, endDate].some(
      (value) => value !== undefined,
    );
    const clearsReliever = relieverId === null || relieverId === "";
    const relieverToCheck =
      relieverId !== undefined && !clearsReliever
        ? relieverId
        : relieverId === undefined && datesChange
          ? current?.relieverId
          : null;

    // Not found or no longer Pending: the update below answers 404 or 409
    if (current && relieverToCheck) {
      const dates = checkLeaveDates({
        startDate: startDate ?? toDateKey(current.startDate),
        endDate: endDate ?? toDateKey(current.endDate),
      });
      if (!dates.error) {
        const people = await peopleWithLinks();
        const filer = await loadFiler(req.user.userId, people);
        const refusal = await relieverRefusal(
          filer,
          relieverToCheck,
          people,
          dates,
        );
        if (refusal) {
          return res.status(refusal.status).json({ error: refusal.error });
        }
      }
    }

    if (
      current &&
      [leaveType, startDate, endDate].some((value) => value !== undefined)
    ) {
      const dates = checkLeaveDates({
        startDate: startDate ?? toDateKey(current.startDate),
        endDate: endDate ?? toDateKey(current.endDate),
      });
      if (dates.error) {
        return res.status(400).json({ error: dates.error });
      }

      // A type sent with the edit must be on the list. A request that keeps the type it
      // was saved with is not checked, so one filed before the list can still be edited.
      const refusal =
        (leaveType !== undefined && leaveTypeError(leaveType)) ||
        workingDaysError(dates);
      if (refusal) {
        return res.status(400).json({ error: refusal });
      }

      const error = await creditError(
        req.user.userId,
        { leaveType: leaveType ?? current.leaveType, ...dates },
        current._id,
      );
      if (error) {
        return res.status(400).json({ error });
      }
    }

    // FC10 also holds in the update: a step approved since the read refuses it below
    const updatedLeave = await LeaveApplication.findOneAndUpdate(
      {
        _id: req.params.id,
        userId: req.user.userId,
        status: "Pending",
        "steps.status": { $ne: "Approved" },
      },
      {
        leaveType,
        leaveDetails,
        startDate,
        endDate,
        ...(relieverId !== undefined && !clearsReliever ? { relieverId } : {}),
        ...(clearsReliever ? { $unset: { relieverId: "" } } : {}),
      },
      { new: true },
    );

    if (!updatedLeave) {
      return respondNotPending(
        res,
        LeaveApplication,
        req.params.id,
        req.user.userId,
        "Leave request",
      );
    }

    res.json(updatedLeave);
  } catch (err) {
    replyServerError(res, "Error editing a leave request:", err);
  }
});

// Route for deleting leave request of the user
router.delete("/leave/:id", ownFilingSave, async (req, res) => {
  try {
    const leave = await LeaveApplication.findOneAndDelete({
      _id: req.params.id,
      userId: req.user.userId,
      status: "Pending",
    });

    if (!leave) {
      return respondNotPending(
        res,
        LeaveApplication,
        req.params.id,
        req.user.userId,
        "Leave request",
      );
    }

    res.json({ message: "Leave request deleted successfully" });
  } catch (err) {
    replyServerError(res, "Error deleting a leave request:", err);
  }
});

// Marks each day of an approved leave On-Leave with the leave's type: a new row for a day
// without one, and an existing row that isn't On-Leave yet is overwritten. All or nothing:
// when a write fails, the new rows are removed, the overwritten rows are put back as they
// were, and the error is thrown again.
const markLeaveDays = async (leave) => {
  const onLeave = {
    timeIn: null,
    timeOut: null,
    behavior: "On-Leave",
    leaveType: leave.leaveType,
    overtime: {
      isEligible: false,
      hours: 0,
      isFiled: false,
    },
  };

  const newRows = [];
  const changedRows = []; // as they were before this leave
  const endDate = new Date(leave.endDate);

  for (
    let currentDate = new Date(leave.startDate);
    currentDate <= endDate;
    currentDate.setDate(currentDate.getDate() + 1)
  ) {
    const formattedDate = currentDate.toISOString().split("T")[0];

    const existing = await Attendance.findOne({
      userId: leave.userId,
      date: formattedDate,
    }).lean();

    if (!existing) {
      // The id is set here, so a failed insert can be cleaned up by id
      newRows.push({
        _id: new mongoose.Types.ObjectId(),
        userId: leave.userId,
        date: formattedDate,
        ...onLeave,
      });
    } else if (existing.behavior !== "On-Leave") {
      changedRows.push(existing);
    }
  }

  try {
    if (newRows.length > 0) {
      await Attendance.insertMany(newRows);
    }
    // One at a time, so no write is still running when a failure is undone
    for (const row of changedRows) {
      await Attendance.findOneAndUpdate({ _id: row._id }, onLeave, {
        runValidators: true,
      });
    }
  } catch (err) {
    await Promise.all([
      Attendance.deleteMany({ _id: { $in: newRows.map((row) => row._id) } }),
      ...changedRows.map((row) => Attendance.replaceOne({ _id: row._id }, row)),
    ]);
    throw err;
  }
};

// What a decision route needs to know about each kind of filing
const DECIDE = {
  leave: {
    Model: LeaveApplication,
    invalidId: "Invalid leave application ID.",
    missing: "Leave application not found.",
    label: "leave application",
    logLabel: "Error updating leave requests:",
  },
  overtime: {
    Model: OvertimeApplication,
    invalidId: "Invalid overtime request ID.",
    missing: "Overtime request not found.",
    label: "overtime request",
    logLabel: "Error updating overtime request:",
  },
};

// The only decisions there are. Moving a request back to "Pending" is not allowed.
const DECISIONS = ["Approved", "Disapproved"];

// FC11: the update only matches the filing as it was loaded (still Pending, still on the
// same step), so of two clicks at once the second gets 409
const stateFilter = (loaded) => ({
  status: "Pending",
  step: loaded?.step === undefined ? { $exists: false } : loaded.step,
});

// Puts a leave back as it was loaded, after its attendance days couldn't be written
const restoreLeave = (loaded) =>
  LeaveApplication.updateOne(
    { _id: loaded._id, status: "Approved" },
    Array.isArray(loaded.steps)
      ? { status: "Pending", steps: loaded.steps, step: loaded.step }
      : { status: "Pending", $unset: { steps: "", step: "" } },
  );

// After a Disapproved leave: its On-Leave days that no other Approved leave covers are
// removed (today and later) or marked Absent (past days)
const releaseLeaveDays = async (app) => {
  const dateKey = (date) => new Date(date).toISOString().split("T")[0];
  const startDateKey = dateKey(app.startDate);
  const endDateKey = dateKey(app.endDate);
  const startDate = new Date(`${startDateKey}T00:00:00.000Z`);
  const endDate = new Date(`${endDateKey}T23:59:59.999Z`);
  const todayKey = dateKey(new Date());

  const [attendanceRecords, otherApprovedLeaves] = await Promise.all([
    Attendance.find({
      userId: app.userId,
      behavior: "On-Leave",
      date: { $gte: startDate, $lte: endDate },
    }).select("_id date"),
    LeaveApplication.find({
      _id: { $ne: app._id },
      userId: app.userId,
      status: "Approved",
      startDate: { $lte: endDate },
      endDate: { $gte: startDate },
    }).select("startDate endDate"),
  ]);

  const activeLeaveRanges = otherApprovedLeaves.map((leave) => ({
    start: dateKey(leave.startDate),
    end: dateKey(leave.endDate),
  }));

  await Promise.all(
    attendanceRecords.map((record) => {
      const recordDateKey = dateKey(record.date);
      const coveredByOtherLeave = activeLeaveRanges.some(
        (range) => range.start <= recordDateKey && recordDateKey <= range.end,
      );

      if (coveredByOtherLeave) {
        return Promise.resolve();
      }

      if (recordDateKey < todayKey) {
        return Attendance.findByIdAndUpdate(record._id, {
          timeIn: null,
          timeOut: null,
          behavior: "Absent",
          leaveType: null,
          overtime: {
            isEligible: false,
            hours: 0,
            start: null,
            end: null,
            isFiled: false,
          },
        });
      }

      return Attendance.findByIdAndDelete(record._id);
    }),
  );
};

// Works out the update for a Pending filing, or a refusal: { update } or { status, error }.
// A filing stored without a chain gets one from step 1 first (FC12).
// - On the Approvals page (an Employee): only the person acting for the waiting step
//   (its holder, or their reliever while they are on leave) decides it (FC5); Approve
//   moves to the next step, the last one approves the filing (FC6), Disapprove ends it
//   (FC7).
// - On the Filing page: an Admin decides only a filing nobody can act on, the main
//   account any (FC8). Either ends the chain.
const planDecision = async (kind, loaded, caller, status) => {
  const context = await loadDecisionContext();
  const filer = await loadFiler(loaded.userId, context.people);
  const filing = withChain(loaded, filer, context);

  if (!isAdminRole(caller.role)) {
    const decided = decideFilingStep(filing, filer, caller, status, context);
    if (!decided) {
      const waiting = waitingFilingStep(filing, filer, context);
      return {
        status: 403,
        error: waiting
          ? FILING_MESSAGES.waitingFor(kind, waitingName(waiting))
          : FILING_MESSAGES.notOnApprovals(kind),
      };
    }
    const { steps, step } = decided;
    return { update: { status: decided.status, steps, step } };
  }

  const refusal = filingPageRefusal(kind, filing, filer, caller, context);
  if (refusal) return refusal;
  return { update: filingPageDecision(filing, caller, status, context.now) };
};

// PATCH /leave/:id/status and /overtime/:id/status
const decideRoute = (kind) => async (req, res) => {
  const { Model, invalidId, missing, label, logLabel } = DECIDE[kind];
  const { id } = req.params;
  const { status } = req.body;
  const onApprovals = !isAdminRole(req.currentUser.role);

  if (!mongoose.isValidObjectId(id)) {
    return res.status(400).json({ error: invalidId });
  }

  if (!DECISIONS.includes(status)) {
    return res.status(400).json({
      error: `Status must be one of: ${DECISIONS.join(", ")}.`,
    });
  }

  try {
    // A Super Admin or Admin request is hidden: answered as missing
    const loaded = await Model.findById(id).lean();
    if (loaded && (await isHiddenAccount(loaded.userId))) {
      return res.status(404).json({ error: missing });
    }
    // Checked before anything is saved: no leave days are marked
    if (
      loaded &&
      !onApprovals &&
      isOwnLinkedEmployee(req.currentUser, loaded.userId)
    ) {
      return ownRecordRefusal(res);
    }

    let update = { status };
    if (loaded?.status === "Pending") {
      const plan = await planDecision(kind, loaded, req.currentUser, status);
      if (plan.error) {
        return res.status(plan.status).json({ error: plan.error });
      }
      update = plan.update;

      // FC6: VL and SL are checked again when the leave becomes Approved (the last step
      // or the Filing page): the credits may have changed since it was filed. The step
      // stays Pending.
      if (kind === "leave" && update.status === "Approved") {
        const error = await creditError(
          loaded.userId,
          {
            leaveType: loaded.leaveType,
            startKey: toDateKey(loaded.startDate),
            endKey: toDateKey(loaded.endDate),
          },
          loaded._id,
        );
        if (error) {
          return res.status(409).json({ error });
        }
      }
    }

    // The filter is part of the update itself, so two people acting on the same request
    // at the same time cannot both succeed (FC11)
    const app = await Model.findOneAndUpdate(
      { _id: id, ...stateFilter(loaded) },
      update,
      { new: true, runValidators: true },
    );

    if (!app) {
      const existing = await Model.findById(id).select("status");

      if (!existing) {
        return res.status(404).json({ error: missing });
      }

      return res.status(409).json({
        error:
          existing.status === "Pending"
            ? `This ${label} was just decided by someone else. Reload and try again.`
            : `This ${label} was already ${existing.status.toLowerCase()}.`,
      });
    }

    if (kind === "leave" && app.status === "Approved") {
      // A leave is only Approved with its attendance days written. When they can't be
      // written, it goes back to Pending (its steps as they were) to be decided again.
      try {
        await markLeaveDays(app);
      } catch (attendanceError) {
        console.error(
          "Leave approval undone, its attendance could not be written:",
          attendanceError,
        );
        await restoreLeave(loaded);
        return res.status(500).json({
          error:
            "The leave couldn't be approved because its attendance days couldn't be updated. It is still pending; please try again.",
        });
      }
    } else if (kind === "leave" && app.status === "Disapproved") {
      await releaseLeaveDays(app);
    }

    // A disapproved request frees the day again, so the employee can file a corrected
    // one. An approved request keeps the day marked as filed.
    if (
      kind === "overtime" &&
      app.status === "Disapproved" &&
      app.attendanceId
    ) {
      try {
        await Attendance.findByIdAndUpdate(app.attendanceId, {
          "overtime.isFiled": false,
        });
      } catch (attendanceError) {
        console.error(
          "Overtime disapproved, but its attendance record could not be released:",
          attendanceError,
        );
      }
    }

    // The filer's notification bell (rule 1): one update once the filing is Approved or
    // Disapproved, none for a middle step. It never fails the decision: storeUpdate only
    // logs its own errors.
    await storeUpdate(filingUpdate(kind, app, req.currentUser._id));

    // The Approvals page: where the chain stands. The Filing page: the filing, as today,
    // and an activity log entry.
    if (onApprovals) {
      return res.json({
        application: app,
        step: app.step,
        done: app.status !== "Pending",
      });
    }
    res.locals.activity = {
      targetId: app.userId,
      note: kind === "leave" ? leaveNote(app) : toDateKey(app.selectedOvertime),
    };
    res.json(app);
  } catch (err) {
    replyServerError(res, logLabel, err);
  }
};

router.patch("/leave/:id/status", decides("leave"), decideRoute("leave"));

router.patch(
  "/overtime/:id/status",
  decides("overtime"),
  decideRoute("overtime"),
);

// Route for getting the eligible overtime of the user
router.get(
  "/user-overtime-candidates",
  requirePage("filing"),
  async (req, res) => {
    try {
      const userId = req.user.userId;
      const { mode } = req.query;

      const query = {
        userId,
        "overtime.isEligible": true,
      };

      if (mode !== "edit") {
        query["overtime.isFiled"] = false;
      }

      const attendance = await Attendance.find(query);

      res.json(attendance);
    } catch (error) {
      console.error("Error fetching overtime:", error);
      res.status(500).json({ message: "Server Error" });
    }
  },
);

// Route for getting overtime requests of the user, each with where its chain stands
// (ownFilings). The main account may name an employee with `?userId=` (listOwner).
router.get(
  "/user-overtime-requests",
  requirePage("filing"),
  listOwner,
  async (req, res) => {
    try {
      res.json(await ownFilings("overtime", req.listUserId));
    } catch (error) {
      replyServerError(res, "Error fetching the overtime requests:", error);
    }
  },
);

// Route for applying overtime of the user
router.post("/apply-overtime", ownFilingSave, async (req, res) => {
  const { attendanceId, selectedOvertime, start, end, overtimeDetails } =
    req.body;

  try {
    const dayError = await checkOvertimeDay(attendanceId, req.user.userId);
    if (dayError) {
      return res.status(400).json({ error: dayError });
    }

    // The chain is built and saved with it (FC3)
    const context = await loadApprovalContext();
    const filer = await loadFiler(req.user.userId, context.people);
    const app = new OvertimeApplication({
      userId: req.user.userId,
      attendanceId,
      selectedOvertime,
      start,
      end,
      overtimeDetails,
      ...buildFilingChain(filer, context),
    });
    await app.save();

    if (attendanceId) {
      await Attendance.findByIdAndUpdate(
        attendanceId,
        { "overtime.isFiled": true },
        { new: true },
      );
    }

    res.status(201).json(app);
  } catch (err) {
    replyServerError(res, "Error applying for overtime:", err);
  }
});

// Route for editing overtime of the user
router.patch("/edit-overtime/:id", ownFilingSave, async (req, res) => {
  const { attendanceId, selectedOvertime, start, end, overtimeDetails } =
    req.body;

  try {
    const existingApp = await OvertimeApplication.findOne({
      _id: req.params.id,
      userId: req.user.userId,
    });

    if (!existingApp) {
      return res.status(404).json({ error: "Overtime request not found." });
    }

    if (existingApp.status !== "Pending") {
      return res.status(409).json({
        error: `This overtime request was already ${existingApp.status.toLowerCase()}, so it can't be changed.`,
      });
    }

    // FC10: no edit once a step approved it
    const approvedAt = firstApprovedStep(existingApp);
    if (approvedAt > 0) {
      return res.status(409).json({
        error: FILING_MESSAGES.editAfterApproval("overtime", approvedAt),
      });
    }

    const previousAttendanceId = existingApp.attendanceId?.toString();

    const dayError = await checkOvertimeDay(
      attendanceId,
      req.user.userId,
      previousAttendanceId,
    );
    if (dayError) {
      return res.status(400).json({ error: dayError });
    }

    const updatedApp = await OvertimeApplication.findOneAndUpdate(
      { _id: req.params.id, userId: req.user.userId, status: "Pending" },
      {
        attendanceId,
        selectedOvertime,
        start,
        end,
        overtimeDetails,
      },
      { new: true },
    );

    if (!updatedApp) {
      return respondNotPending(
        res,
        OvertimeApplication,
        req.params.id,
        req.user.userId,
        "Overtime request",
      );
    }

    if (
      previousAttendanceId &&
      previousAttendanceId !== attendanceId?.toString()
    ) {
      await Attendance.findByIdAndUpdate(previousAttendanceId, {
        "overtime.isFiled": false,
      });
    }

    if (attendanceId) {
      await Attendance.findByIdAndUpdate(attendanceId, {
        "overtime.isFiled": true,
      });
    }

    res.json(updatedApp);
  } catch (err) {
    replyServerError(res, "Error editing an overtime request:", err);
  }
});

// Route for deleting pending overtime by user
router.delete("/overtime/:id", ownFilingSave, async (req, res) => {
  try {
    const overtime = await OvertimeApplication.findOneAndDelete({
      _id: req.params.id,
      userId: req.user.userId,
      status: "Pending",
    });

    if (!overtime) {
      return respondNotPending(
        res,
        OvertimeApplication,
        req.params.id,
        req.user.userId,
        "Overtime request",
      );
    }

    const attendanceId = overtime.attendanceId;
    if (attendanceId) {
      await Attendance.findByIdAndUpdate(
        attendanceId,
        { "overtime.isFiled": false },
        { new: true },
      );
    }

    res.json({ message: "Overtime request deleted successfully" });
  } catch (err) {
    replyServerError(res, "Error deleting an overtime request:", err);
  }
});

// Route for getting the overtime of all users
router.get("/overtime", requireFilingPage, async (req, res) => {
  if (!isAdminRole(req.currentUser.role))
    return res.status(400).json({ msg: "Access Denied" });

  try {
    // Super Admin and Admin requests never show in the list
    const apps = await OvertimeApplication.aggregate([
      { $match: { userId: { $nin: await hiddenUserIds() } } },
      {
        $lookup: {
          from: "employees",
          localField: "userId",
          foreignField: "userId",
          as: "employee",
        },
      },
      {
        $unwind: {
          path: "$employee",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $project: {
          userId: 1,
          selectedOvertime: 1,
          overtimeDetails: 1,
          start: 1,
          end: 1,
          status: 1,
          appliedAt: 1,
          steps: 1,
          step: 1,
          employeeFirstName: "$employee.firstName",
          employeeLastName: "$employee.lastName",
          employeeEmail: "$employee.email",
        },
      },
      { $sort: { appliedAt: -1 } },
    ]);

    res.json(await filingPageList("overtime", apps, req.currentUser));
  } catch (err) {
    replyServerError(res, "Error reading the overtime requests:", err);
  }
});

// RL1: who the caller may pick as the reliever on a leave: their default reliever first,
// then their Active colleagues of the same department. [{ userId, name }]
router.get("/reliever-options", requirePage("filing"), async (req, res) => {
  try {
    const people = await peopleWithLinks();
    const filer = await loadFiler(req.user.userId, people);
    res.json(relieverOptions(filer, people));
  } catch (err) {
    replyServerError(res, "Error reading the reliever options:", err);
  }
});

// What the leave form needs besides the reliever options (RL1, decided ff):
// { stepHolder, defaultRelieverId }. `stepHolder`: the caller holds a filing step a
// reliever can act for (a department head, an approver, the HR head; not the Vice
// President or the President), so the form says their reliever also approves in their
// place. `defaultRelieverId`: the reliever to prefill, or null.
router.get("/leave-form", requirePage("filing"), async (req, res) => {
  try {
    const context = await loadApprovalContext();
    const filer = await loadFiler(req.user.userId, context.people);
    res.json(leaveFormInfo(filer, context));
  } catch (err) {
    replyServerError(res, "Error reading the leave form details:", err);
  }
});

// The fields the Approvals page shows of each filing (never pay)
const APPROVALS_FIELDS = {
  leave:
    "_id userId leaveType leaveDetails startDate endDate status appliedAt relieverId steps step",
  overtime:
    "_id userId selectedOvertime start end overtimeDetails status appliedAt steps step",
};

// The caller's Approvals page (decision 10, FC5): the filings whose waiting step they act
// for (as its holder, or as the reliever of a holder on an Approved leave, with
// `actingFor` and that leave's last day), and those with a step they decided.
// { leave: [...], overtime: [...] }, newest first; each with its steps, `waiting` (as on
// the Filing lists) and `canDecide` (the caller acts for the waiting step now). Admin
// accounts decide on the Filing page, so theirs is empty. The main account's holds every
// Pending filing and those it decided, `canDecide` while Pending (Super Admin brief,
// rule 2); its decision goes through the same decide route as on the Filing page (FC8).
router.get("/approvals", requireAuthenticated, async (req, res) => {
  const caller = req.currentUser;
  if (isPlainAdmin(caller.role)) return res.json({ leave: [], overtime: [] });

  try {
    const context = await loadDecisionContext();
    const mine = {
      userId: { $ne: caller._id, $nin: await hiddenUserIds() },
      $or: [{ status: "Pending" }, { "steps.decidedBy": caller._id }],
    };
    const [leaves, overtime] = await Promise.all([
      LeaveApplication.find(mine)
        .select(APPROVALS_FIELDS.leave)
        .sort({ appliedAt: -1 })
        .lean(),
      OvertimeApplication.find(mine)
        .select(APPROVALS_FIELDS.overtime)
        .sort({ appliedAt: -1 })
        .lean(),
    ]);

    const filerOf = filerReader(context);
    const entries = async (kind, filings) => {
      const shown = [];
      for (const stored of filings) {
        const filer = await filerOf(stored.userId);
        const entry = approvalsEntry(kind, stored, filer, caller, context);
        if (!entry) continue;
        shown.push({ ...stored, employeeName: filer.name ?? null, ...entry });
      }
      return shown;
    };

    res.json({
      leave: await entries("leave", leaves),
      overtime: await entries("overtime", overtime),
    });
  } catch (err) {
    replyServerError(res, "Error reading the approvals:", err);
  }
});

module.exports = router;
