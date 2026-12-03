// Settings > Approvers and the department heads' Stand-ins list (plan "approvers and
// roles refresh", R3; rules AP1 to AP8 and SI1 to SI5). The rules live in
// utils/approvers.js (R2: stand-ins) and utils/approverLinks.js (approvers, relievers,
// the rows); this file checks who calls, loads, saves and answers.
//
// - GET /api/approvers and PUT /api/approvers/:userId: the main account, or an Admin
//   with the "approvers" tick (AP1). An Admin can't set its own linked employee's
//   (AP7).
// - GET /api/approvers/stand-ins and PUT /api/approvers/:userId/stand-in: the same, or
//   the head of the person's department, for anyone in it, the head included (SI1,
//   decision 5). Board members have none (SI4).
// Every save answers with a message the screen can show; a refusal saves nothing.
// Admins' saves go in the activity log; a head's stand-in keeps who set it (`setBy`).
const express = require("express");
const mongoose = require("mongoose");

const Settings = require("../models/settings");
const {
  PAGE_ACCESS_DENIED,
  requireAdminPage,
  requireAuthenticated,
  refuseOwnLinkedEmployee,
} = require("../middleware/accessMiddleware");
const { logActivity } = require("../middleware/activityLog");
const { canUseAdminPage } = require("../utils/pageAccess");
const { OWN_RECORD_MESSAGE } = require("../utils/linkedEmployee");
const { checkStandIn, standInPickerRefusal } = require("../utils/approvers");
const {
  MESSAGES,
  checkApprovers,
  linkUpdate,
  approverRow,
  candidateRows,
  standInRows,
  standInCandidates,
  standInView,
  loadApprovalContext,
  linkedPeople,
} = require("../utils/approverLinks");
const {
  CHANGE_LABELS,
  approversNote,
  changedFields,
  standInNote,
} = require("../utils/activityLog");

const router = express.Router();

const APPROVERS_TICK = "approvers";
const requireApproversTick = requireAdminPage(APPROVERS_TICK);

// A refusal from the rules as a reply; the own-record one carries its code, as the
// guard's does
const sendRefusal = (res, { status, error }) =>
  res.status(status).json({
    message: error,
    ...(error === OWN_RECORD_MESSAGE ? { code: "OWN_EMPLOYEE_RECORD" } : {}),
  });

// The approval context with the names of stored people who are no longer Active, and
// whether the caller manages approvers (the main account, or an Admin with the tick)
const loadContext = async (caller) => {
  const context = await loadApprovalContext();
  return {
    ...context,
    others: await linkedPeople(context.people),
    canManageApprovers: canUseAdminPage(caller, APPROVERS_TICK),
  };
};

const findPerson = (userId, people) =>
  people.find((person) => String(person.userId) === String(userId)) ?? null;

// Every Active employee's approver, default reliever, stand-in and filing chain today,
// and who may be picked
router.get("/", requireApproversTick, async (req, res) => {
  try {
    const context = await loadContext(req.currentUser);
    res.json({
      rows: context.people.map((person) =>
        approverRow(person, context, req.currentUser),
      ),
      candidates: candidateRows(context.people),
    });
  } catch (error) {
    console.error("Error fetching approvers:", error);
    res.status(500).json({ message: "Failed to fetch approvers" });
  }
});

// The people whose stand-in the caller may set, with their stand-in, and the colleagues
// who may be picked. Anyone who may set none (an Admin without the tick, an employee
// who heads no department) is refused like a page they can't open.
router.get("/stand-ins", requireAuthenticated, async (req, res) => {
  try {
    const context = await loadContext(req.currentUser);
    const rows = standInRows(req.currentUser, context);
    if (!context.canManageApprovers && rows.length === 0) {
      return res.status(403).json(PAGE_ACCESS_DENIED);
    }
    res.json({ rows, candidates: standInCandidates(rows, context.people) });
  } catch (error) {
    console.error("Error fetching stand-ins:", error);
    res.status(500).json({ message: "Failed to fetch stand-ins" });
  }
});

// Sets or clears an employee's approver and default reliever: { approverId?,
// relieverId? }, an account id or null. A field left out stays as it is (AP6).
router.put(
  "/:userId",
  requireApproversTick,
  refuseOwnLinkedEmployee((req) => req.params.userId),
  logActivity("approvers.set"),
  async (req, res) => {
    const { userId } = req.params;
    try {
      const context = await loadContext(req.currentUser);
      const checked = checkApprovers(userId, req.body, context);
      if (checked.error) return sendRefusal(res, checked);

      const person = findPerson(userId, context.people);
      await Settings.updateOne(
        { userId: person.userId },
        linkUpdate(checked.changes),
      );

      const after = await loadContext(req.currentUser);
      const saved = findPerson(userId, after.people);
      const nameOf = (picked) =>
        picked === null ? null : findPerson(picked, after.people)?.name;
      const names = {};
      if ("approverId" in checked.changes) {
        names.approver = nameOf(checked.changes.approverId);
      }
      if ("relieverId" in checked.changes) {
        names.reliever = nameOf(checked.changes.relieverId);
      }
      res.locals.activity = {
        changed: changedFields(
          { job: person },
          { job: saved },
          CHANGE_LABELS.approvers,
        ),
        note: approversNote(names),
      };
      res.json({
        message: MESSAGES.saved,
        row: approverRow(saved, after, req.currentUser),
      });
    } catch (error) {
      console.error("Error saving approvers:", error);
      res.status(500).json({ message: "Failed to save the approvers" });
    }
  },
);

// Sets an employee's stand-in, { userId, from, to } with the days as "YYYY-MM-DD", or
// clears it, { userId: null }. Saving replaces the old one (SI5).
router.put(
  "/:userId/stand-in",
  requireAuthenticated,
  logActivity((req) =>
    req.body?.userId === null ? "standIn.clear" : "standIn.set",
  ),
  async (req, res) => {
    const { userId } = req.params;
    try {
      const context = await loadContext(req.currentUser);
      const person = mongoose.isValidObjectId(userId)
        ? findPerson(userId, context.people)
        : null;
      if (!person) {
        return res.status(404).json({ message: MESSAGES.employeeNotFound });
      }
      const notYours = standInPickerRefusal(req.currentUser, person, context);
      if (notYours) return sendRefusal(res, notYours);

      const checked = checkStandIn(userId, req.body, req.currentUser, context);
      if (checked.error) return sendRefusal(res, checked);

      await Settings.updateOne(
        { userId: person.userId },
        linkUpdate({ standIn: checked.standIn }),
      );

      const cleared = checked.standIn === null;
      const view = standInView(checked.standIn, context);
      res.locals.activity = {
        note: cleared ? "" : standInNote(view.name, view.from, view.to),
      };
      res.json({
        message: cleared ? MESSAGES.standInCleared : MESSAGES.standInSaved,
        standIn: view,
      });
    } catch (error) {
      console.error("Error saving stand-in:", error);
      res.status(500).json({ message: "Failed to save the stand-in" });
    }
  },
);

module.exports = router;
