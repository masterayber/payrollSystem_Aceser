// Pay change requests (pay change approval, PR C2; plans "pay change approval refresh"
// and "approvers and roles refresh"). A new basic pay counts only once its chain has
// approved it: the HR head, then the Vice President, then the President (PC1). The rules
// are utils/payChange.js; the reads and saves utils/payChangeRecords.js; this file checks
// who calls, loads, saves and answers. A refusal answers { message } (with a `code` for
// some) and saves nothing.
//
// The requester's side: the main account, or an Admin with the "pay-changes" tick (N1),
// only for employees on its pay list (N2: 403 on send, 404 for a request outside it) and
// never for its own linked employee (N3). N4 (an Admin whose linked employee holds a step
// can't start a round) is the rules'.
// - POST /                       { userId, amount, effectiveFrom, reason }
// - GET  /?view=returned|open|decided&year=
// - GET  /employee/:userId        the profile's card: pay in force, history, requests,
//                                 and while nothing is open `sendCheck` (C5 choice c)
// - GET  /:id
// - POST /:id/cancel              { reason?, round? }
// - POST /:id/accept-changes      { round? }
// - POST /:id/resend              { amount, effectiveFrom, reason?, round? }
// - POST /:id/decline-changes     { note?, round? }
// The approvers' side: anyone signed in, on what reached their step only (N6; 404
// otherwise). Admin accounts never decide a step; the main account decides the
// President's change (its own step).
// - GET   /approvals?view=pending|decided&year=  (and view=all, the main account only)
// - PATCH /:id/approve            { note?, round, step }
// - PATCH /:id/reject             { reason, round, step }
// - PATCH /:id/return             { amount?, effectiveFrom?, note, round, step }
// `round` and `step` are what the screen showed (the reply's `round` and `step`), so a
// late second click is refused (409) instead of deciding the next step.
// Logged (decision 9, without amounts): the requester's actions and the main account's
// decisions. An Employee's decision is kept on the request only.
// A return, a final approval or a rejection also stores an update on the sender's
// notification bell (utils/notifications.js, plan N1 rule 2).
const express = require("express");

const PayChangeRequest = require("../models/payChangeRequest");
const {
  requireAdminPage,
  requireAuthenticated,
} = require("../middleware/accessMiddleware");
const { logActivity } = require("../middleware/activityLog");
const { isAdminRole, isSuperAdmin } = require("../config/roles");
const {
  KINDS,
  REQUEST_STATUS,
  STAGE_LABELS,
  STEP_STATUS,
} = require("../config/approvals");
const {
  OWN_RECORD_MESSAGE,
  isOwnLinkedEmployee,
} = require("../utils/linkedEmployee");
const { canUseAdminPage } = require("../utils/pageAccess");
const {
  PAY_NOT_SHARED,
  THIRTEENTH_MONTH_KEY,
  payScope,
  canSeePay,
} = require("../utils/payVisibility");
const { payChangeNote } = require("../utils/activityLog");
const { checkYear } = require("../utils/thirteenthMonth");
const { manilaToday, toDateKey } = require("../utils/leaveCredits");
const {
  MESSAGES,
  stageInSentence,
  payKind,
  stepHolders,
  buildChain,
  sendRequest,
  waitingStep,
  actRefusal,
  approveRequest,
  rejectRequest,
  returnRequest,
  acceptChanges,
  resendRequest,
  declineChanges,
  cancelRequest,
  currentPay,
  seenRefusal,
  decisionsBy,
  waitsOn,
  reachedCaller,
  closedAt,
  manilaYear,
  peopleIn,
  requestView,
  historyView,
} = require("../utils/payChange");
const {
  PAY_CHANGES_KEY,
  loadEmployee,
  loadHistory,
  loadShared,
  loadContext,
  findRequest,
  loadNames,
  saveFields,
  saveFinalApproval,
} = require("../utils/payChangeRecords");
const { payChangeUpdate, storeUpdate } = require("../utils/notifications");

const router = express.Router();

const requirePayChanges = requireAdminPage(PAY_CHANGES_KEY);

const REPLIES = {
  sent: "Pay change sent for approval.",
  cancelled: "Pay change request cancelled.",
  accepted: "Changes accepted. Sent for approval again.",
  resent: "Pay change sent for approval again.",
  declined: "Returned changes declined. The request is cancelled.",
  approved: "Pay change approved.",
  approvedNext: (stage) => `Approved. Sent to the ${stageInSentence(stage)}.`,
  rejected: "Pay change rejected.",
  returned: "Returned to the requester with your changes.",
  requesterViews: "Pick a view: returned, open or decided.",
  approverViews: "Pick a view: pending or decided.",
  serverError: "Something went wrong. Please try again.",
  notApproved:
    "The pay change couldn't be approved because the pay history couldn't be saved. It is still waiting for your approval; please try again.",
};

const REQUESTER_VIEWS = {
  returned: [REQUEST_STATUS.RETURNED],
  open: [REQUEST_STATUS.PENDING, REQUEST_STATUS.RETURNED],
  decided: [
    REQUEST_STATUS.APPROVED,
    REQUEST_STATUS.REJECTED,
    REQUEST_STATUS.CANCELLED,
  ],
};
const APPROVER_VIEWS = ["pending", "decided"];
// The main account's Approvals page: everything waiting (Super Admin brief, rule 4)
const MAIN_ACCOUNT_VIEW = "all";

// ---- Replies ----

// A refusal from the rules as a reply; the own-record refusal carries its code
const sendRefusal = (res, { status, error }) =>
  res.status(status).json({
    message: error,
    ...(error === OWN_RECORD_MESSAGE ? { code: "OWN_EMPLOYEE_RECORD" } : {}),
  });

const notFound = (res) =>
  res.status(404).json({ message: MESSAGES.requestNotFound });

const serverError = (res, label, err) => {
  console.error(label, err);
  return res.status(500).json({ message: REPLIES.serverError });
};

// A save that matched nothing: the request was decided, cancelled or answered meanwhile
const conflict = async (res, id) => {
  const now = await PayChangeRequest.findById(id).select("status").lean();
  if (!now) return notFound(res);
  const closed = ![REQUEST_STATUS.PENDING, REQUEST_STATUS.RETURNED].includes(
    now.status,
  );
  return res.status(409).json({
    message: closed ? MESSAGES.alreadyClosed(now.status) : MESSAGES.staleView,
  });
};

// Whether an Admin sees the 13th month effect (decided a); the main account always
const seesThirteenth = (caller) =>
  isSuperAdmin(caller.role) || canUseAdminPage(caller, THIRTEENTH_MONTH_KEY);

// Requests as the requester's side shows them (by name), each with its own context
const requesterViews = async (requests, shared, caller) => {
  const nameOf = await loadNames(requests.flatMap(peopleIn));
  const views = [];
  for (const request of requests) {
    const context = await loadContext(request.userId, shared, request);
    views.push(
      requestView(request, context, {
        forAdmin: true,
        nameOf,
        withThirteenth: seesThirteenth(caller),
      }),
    );
  }
  return views;
};

// One request as an approver sees it: the 13th month effect always, `canDecide`, and no
// Admin account's name (decided h). The main account sees names, as the requester's side.
const approverView = async (request, context, caller) => {
  const forAdmin = isSuperAdmin(caller.role);
  const nameOf = await loadNames(peopleIn(request), {
    employeesOnly: !forAdmin,
  });
  return requestView(request, context, {
    forAdmin,
    nameOf,
    caller,
    withThirteenth: true,
  });
};

// The approvals line of the card's "Change basic pay" window (C5 choice c): what a send
// by `sender` would start now, worked out by the real chain rules. Saves nothing; the
// figures (amount, date, reason) are checked on Send. { steps, refusal }:
// - steps: [{ stage, label, name }] in order, without a step skipped as "own pay". The
//   main account's step (the President's own change) has no holder, so its name is null.
// - refusal: PC3 (buildChain) or N4, with no steps; else null.
// N4 is read from the same steps as senderRefusal in utils/payChange.js (not exported):
// an Admin whose linked employee holds one of them can't send. payChangeApi.test.js
// checks it against the send route's own refusal.
const sendCheckFor = (sender, context) => {
  const built = buildChain(context);
  if (built.error) return { steps: [], refusal: built.error };
  const steps = built.chain
    .filter(({ status }) => status !== STEP_STATUS.SKIPPED)
    .map(({ stage }) => ({ stage, holders: stepHolders(stage, context) }));
  const senderApproves = steps.some(({ holders }) =>
    holders.some((holder) => isOwnLinkedEmployee(sender, holder.userId)),
  );
  if (senderApproves) return { steps: [], refusal: MESSAGES.senderApproves };
  return {
    steps: steps.map(({ stage, holders }) => ({
      stage,
      label: STAGE_LABELS[stage],
      name: holders[0]?.name ?? null,
    })),
    refusal: null,
  };
};

// ---- The requester's side ----

// The stored request for a requester's action, or a reply already sent: 404 when it is
// missing or the person is not on the Admin's pay list (N2), 403 for its own linked
// employee (N3)
const loadOwnRequest = async (req, res) => {
  const loaded = await findRequest(req.params.id);
  if (!loaded || !canSeePay(payScope(req.currentUser), loaded.userId)) {
    notFound(res);
    return null;
  }
  if (isOwnLinkedEmployee(req.currentUser, loaded.userId)) {
    sendRefusal(res, { status: 403, error: OWN_RECORD_MESSAGE });
    return null;
  }
  return loaded;
};

// Sends a request ({ userId, amount, effectiveFrom, reason }). In order: the employee
// exists (404), is on the pay list (403), isn't the Admin's own linked employee (403),
// then the rules (rules 6 to 12, PC3, N4, one open request).
router.post(
  "/",
  requirePayChanges,
  logActivity("payChange.send"),
  async (req, res) => {
    const body = req.body || {};
    try {
      const employee = await loadEmployee(body.userId);
      if (!employee) {
        return res.status(404).json({ message: MESSAGES.employeeNotFound });
      }
      if (!canSeePay(payScope(req.currentUser), employee.userId)) {
        return res.status(403).json(PAY_NOT_SHARED);
      }
      if (isOwnLinkedEmployee(req.currentUser, employee.userId)) {
        return sendRefusal(res, { status: 403, error: OWN_RECORD_MESSAGE });
      }

      const shared = await loadShared();
      const [history, hasOpenRequest] = await Promise.all([
        loadHistory(employee.userId),
        PayChangeRequest.exists({ userId: employee.userId, open: true }),
      ]);
      const context = {
        ...shared,
        employee,
        history,
        hasOpenRequest: Boolean(hasOpenRequest),
        senders: [],
      };
      const result = sendRequest(req.currentUser, body, context);
      if (result.error) return sendRefusal(res, result);

      let created;
      try {
        created = await PayChangeRequest.create(result.fields);
      } catch (err) {
        if (err?.code === 11000) {
          return res
            .status(409)
            .json({ message: MESSAGES.alreadyOpen(employee.name) });
        }
        throw err;
      }
      const request = created.toObject();
      res.locals.activity = {
        targetId: employee.userId,
        note: payChangeNote(request),
      };
      const [view] = await requesterViews([request], shared, req.currentUser);
      res.status(201).json({
        message: REPLIES.sent,
        request: view,
        warnings: result.warnings,
      });
    } catch (err) {
      serverError(res, "Error sending a pay change:", err);
    }
  },
);

// The requester's list: "returned" (waiting for the requester's answer), "open"
// (Pending and Returned) or "decided" (Approved, Rejected, Cancelled; closed in `year`,
// this year when left out). The main account sees everyone's; an Admin its pay list.
// Newest first.
router.get("/", requirePayChanges, async (req, res) => {
  const view = req.query.view ?? "open";
  if (!Object.hasOwn(REQUESTER_VIEWS, view)) {
    return res.status(400).json({ message: REPLIES.requesterViews });
  }
  const currentYear = Number(manilaToday().slice(0, 4));
  const yearCheck =
    view === "decided" ? checkYear(req.query.year, currentYear) : {};
  if (yearCheck.error) return res.status(400).json({ message: yearCheck.error });

  try {
    const scope = payScope(req.currentUser);
    const requests = await PayChangeRequest.find({
      status: { $in: REQUESTER_VIEWS[view] },
      ...(scope.all ? {} : { userId: { $in: [...scope.ids] } }),
    })
      .sort({ requestedAt: -1 })
      .lean();
    const shown =
      view === "decided"
        ? requests.filter(
            (request) => manilaYear(closedAt(request)) === yearCheck.year,
          )
        : requests;
    const shared = await loadShared();
    res.json({
      view,
      ...(view === "decided" ? { year: yearCheck.year } : {}),
      requests: await requesterViews(shown, shared, req.currentUser),
    });
  } catch (err) {
    serverError(res, "Error reading the pay changes:", err);
  }
});

// The approvers' list: "pending" (waiting on the caller now) or "decided" (a step the
// caller decided or returned, in `year`). N6: nothing else. Admin accounts approve
// nothing, so theirs is empty; the main account's holds the President's changes.
// "all" is the main account's only (Super Admin brief, rule 4): every Pending request,
// whoever it waits on, with `canDecide` only on its own step (actRefusal, as the decide
// routes check). Anyone else gets the same 400 as any unknown view.
router.get("/approvals", requireAuthenticated, async (req, res) => {
  const caller = req.currentUser;
  const view = req.query.view ?? "pending";
  const allowed =
    APPROVER_VIEWS.includes(view) ||
    (view === MAIN_ACCOUNT_VIEW && isSuperAdmin(caller.role));
  if (!allowed) {
    return res.status(400).json({ message: REPLIES.approverViews });
  }
  const currentYear = Number(manilaToday().slice(0, 4));
  const yearCheck =
    view === "decided" ? checkYear(req.query.year, currentYear) : {};
  if (yearCheck.error) return res.status(400).json({ message: yearCheck.error });
  const reply = (requests) =>
    res.json({
      view,
      ...(view === "decided" ? { year: yearCheck.year } : {}),
      requests,
    });
  if (isAdminRole(caller.role) && !isSuperAdmin(caller.role)) return reply([]);

  try {
    const requests = await PayChangeRequest.find(
      view === "decided"
        ? { "rounds.chain.decidedBy": caller._id, userId: { $ne: caller._id } }
        : { status: REQUEST_STATUS.PENDING, userId: { $ne: caller._id } },
    )
      .sort({ requestedAt: -1 })
      .lean();
    const shared = await loadShared();
    const views = [];
    for (const request of requests) {
      if (view === "pending" && !waitsOn(request, caller, shared)) continue;
      if (view === "decided") {
        const last = decisionsBy(request, caller._id).sort((a, b) => b - a)[0];
        if (manilaYear(last) !== yearCheck.year) continue;
      }
      const context = await loadContext(request.userId, shared, request);
      views.push(await approverView(request, context, caller));
    }
    reply(views);
  } catch (err) {
    serverError(res, "Error reading the pay change approvals:", err);
  }
});

// The profile's "Basic pay" card: the pay in force today (none for a first pay), the
// history, the open request and every request, newest first. While nothing is open,
// `sendCheck` (sendCheckFor) gives the window's approvals line; the key is left out
// while a request is open. `employee` carries the job's startDate and resignationDate as
// day keys or null (C6 choice k: the Pay Changes page's Edit and resend reads them). 404
// for no such employee, 403 when the person is not on the Admin's pay list.
router.get("/employee/:userId", requirePayChanges, async (req, res) => {
  try {
    const employee = await loadEmployee(req.params.userId);
    if (!employee) {
      return res.status(404).json({ message: MESSAGES.employeeNotFound });
    }
    if (!canSeePay(payScope(req.currentUser), employee.userId)) {
      return res.status(403).json(PAY_NOT_SHARED);
    }
    const [shared, requests] = await Promise.all([
      loadShared(),
      PayChangeRequest.find({ userId: employee.userId })
        .sort({ requestedAt: -1 })
        .lean(),
    ]);
    const history = await loadHistory(employee.userId);
    const kind = payKind(employee.job);
    const views = await requesterViews(requests, shared, req.currentUser);
    const open = views.find((view) => view.open) ?? null;
    // The same context the send route reads (the chain and the sender only)
    const sendCheck = open
      ? null
      : sendCheckFor(req.currentUser, {
          ...shared,
          employee,
          history,
          hasOpenRequest: false,
          senders: [],
        });
    res.json({
      employee: {
        userId: String(employee.userId),
        name: employee.name,
        employeeId: employee.employeeId,
        status: employee.status,
        startDate: toDateKey(employee.job.startDate) || null,
        resignationDate: toDateKey(employee.job.resignationDate) || null,
      },
      kind,
      currentPay:
        kind === KINDS.FIRST
          ? null
          : currentPay(history, employee.job.basicPay, shared.todayKey),
      history: historyView(history),
      open,
      requests: views,
      ...(sendCheck ? { sendCheck } : {}),
    });
  } catch (err) {
    serverError(res, "Error reading the employee's pay changes:", err);
  }
});

router.get("/:id", requirePayChanges, async (req, res) => {
  try {
    const loaded = await findRequest(req.params.id);
    if (!loaded || !canSeePay(payScope(req.currentUser), loaded.userId)) {
      return notFound(res);
    }
    const [view] = await requesterViews(
      [loaded],
      await loadShared(),
      req.currentUser,
    );
    res.json({ request: view });
  } catch (err) {
    serverError(res, "Error reading a pay change:", err);
  }
});

// A requester's action on a stored request. `act(loaded, caller, body, context)` is the
// rule. Saved on the request as loaded.
const requesterAction = (act, reply) =>
  async (req, res) => {
    const body = req.body || {};
    try {
      const loaded = await loadOwnRequest(req, res);
      if (!loaded) return undefined;
      const seen = seenRefusal(loaded, null, body, { required: false });
      if (seen) return sendRefusal(res, seen);

      const context = await loadContext(
        loaded.userId,
        await loadShared(),
        loaded,
      );
      if (!context.employee) return notFound(res);
      const result = act(loaded, req.currentUser, body, context);
      if (result.error) return sendRefusal(res, result);

      const saved = await saveFields(loaded, result.fields);
      if (!saved) return conflict(res, loaded._id);
      res.locals.activity = {
        targetId: saved.userId,
        note: payChangeNote(saved),
      };
      const [view] = await requesterViews(
        [saved],
        await loadShared(),
        req.currentUser,
      );
      res.json({
        message: reply,
        request: view,
        ...(result.warnings ? { warnings: result.warnings } : {}),
      });
    } catch (err) {
      serverError(res, "Error saving a pay change:", err);
    }
  };

router.post(
  "/:id/cancel",
  requirePayChanges,
  logActivity("payChange.cancel"),
  requesterAction(cancelRequest, REPLIES.cancelled),
);

router.post(
  "/:id/accept-changes",
  requirePayChanges,
  logActivity("payChange.accept"),
  requesterAction(
    (loaded, caller, body, context) => acceptChanges(loaded, caller, context),
    REPLIES.accepted,
  ),
);

router.post(
  "/:id/resend",
  requirePayChanges,
  logActivity("payChange.resend"),
  requesterAction(resendRequest, REPLIES.resent),
);

router.post(
  "/:id/decline-changes",
  requirePayChanges,
  logActivity("payChange.decline"),
  requesterAction(declineChanges, REPLIES.declined),
);

// ---- The approvers' side ----

// N6: who may see a request on a decide route. The main account sees all; an Admin only
// with the tick and the person on its pay list (it still decides nothing); an approver
// once it reached their step.
const seesAsDecider = (request, caller, context) => {
  if (isSuperAdmin(caller.role)) return true;
  if (isAdminRole(caller.role)) {
    return (
      canUseAdminPage(caller, PAY_CHANGES_KEY) &&
      canSeePay(payScope(caller), request.userId)
    );
  }
  return reachedCaller(request, caller, context);
};

// A decision on the waiting step. In order: the request exists and the caller may see it
// (404, N6), the caller may decide it now (actRefusal: 403 or 409), the round and step
// the screen showed are still the request's (400, 409), then the rule. The final
// approval also writes the pay history (saveFinalApproval).
const decideRoute = (act, replyFor) => async (req, res) => {
  const caller = req.currentUser;
  const body = req.body || {};
  try {
    const loaded = await findRequest(req.params.id);
    if (!loaded) return notFound(res);
    const context = await loadContext(loaded.userId, await loadShared(), loaded);
    if (!context.employee || !seesAsDecider(loaded, caller, context)) {
      return notFound(res);
    }
    const refusal = actRefusal(loaded, caller, context);
    if (refusal) return sendRefusal(res, refusal);
    const seen = seenRefusal(loaded, waitingStep(loaded, context), body);
    if (seen) return sendRefusal(res, seen);

    const result = act(loaded, caller, body, context);
    if (result.error) return sendRefusal(res, result);

    let saved;
    if (result.records) {
      try {
        saved = await saveFinalApproval(loaded, result, caller, context);
      } catch (err) {
        console.error("Pay change approval undone:", err);
        return res.status(500).json({ message: REPLIES.notApproved });
      }
    } else {
      saved = await saveFields(loaded, result.fields);
    }
    if (!saved) return conflict(res, loaded._id);

    // The sender's notification bell (rule 2): one update when the request is returned,
    // approved or rejected, none for a middle step. It never fails the decision:
    // storeUpdate only logs its own errors.
    await storeUpdate(
      payChangeUpdate(saved, caller._id, context.employee.name),
    );

    res.locals.activity = { targetId: saved.userId, note: payChangeNote(saved) };
    const after = await loadContext(saved.userId, await loadShared(), saved);
    res.json({
      message: replyFor(result),
      request: await approverView(saved, after, caller),
    });
  } catch (err) {
    serverError(res, "Error deciding a pay change:", err);
  }
};

router.patch(
  "/:id/approve",
  requireAuthenticated,
  logActivity("payChange.approve"),
  decideRoute(approveRequest, (result) =>
    result.nextStage ? REPLIES.approvedNext(result.nextStage) : REPLIES.approved,
  ),
);

router.patch(
  "/:id/reject",
  requireAuthenticated,
  logActivity("payChange.reject"),
  decideRoute(rejectRequest, () => REPLIES.rejected),
);

router.patch(
  "/:id/return",
  requireAuthenticated,
  logActivity("payChange.return"),
  decideRoute(returnRequest, () => REPLIES.returned),
);

module.exports = router;
