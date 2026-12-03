// Settings > Approvers (plan "approvers and roles refresh", R3; rules AP1 to AP8). The
// rules live in utils/approverLinks.js (approvers, default relievers, the rows); this
// file checks who calls, loads, saves and answers.
//
// - GET /api/approvers and PUT /api/approvers/:userId: the main account, or an Admin
//   with the "approvers" tick (AP1). An Admin can't set its own linked employee's
//   (AP7).
// There are no stand-ins since revision 7 (R3b): while a step holder is on an Approved
// leave, their reliever acts for them (utils/approvers.js), so nothing is picked here.
// Every save answers with a message the screen can show; a refusal saves nothing.
// Saves go in the activity log.
const express = require("express");

const Settings = require("../models/settings");
const {
  requireAdminPage,
  refuseOwnLinkedEmployee,
} = require("../middleware/accessMiddleware");
const { logActivity } = require("../middleware/activityLog");
const { OWN_RECORD_MESSAGE } = require("../utils/linkedEmployee");
const {
  MESSAGES,
  checkApprovers,
  linkUpdate,
  approverRow,
  candidateRows,
  loadApprovalContext,
  linkedPeople,
} = require("../utils/approverLinks");
const {
  CHANGE_LABELS,
  approversNote,
  changedFields,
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

// The approval context with the names of stored people who are no longer Active
const loadContext = async () => {
  const context = await loadApprovalContext();
  return { ...context, others: await linkedPeople(context.people) };
};

const findPerson = (userId, people) =>
  people.find((person) => String(person.userId) === String(userId)) ?? null;

// Every Active employee's approver and default reliever, and who may be picked
router.get("/", requireApproversTick, async (req, res) => {
  try {
    const context = await loadContext();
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
      const context = await loadContext();
      const checked = checkApprovers(userId, req.body, context);
      if (checked.error) return sendRefusal(res, checked);

      const person = findPerson(userId, context.people);
      await Settings.updateOne(
        { userId: person.userId },
        linkUpdate(checked.changes),
      );

      const after = await loadContext();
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

module.exports = router;
