// The filing chain (leave and overtime; plan "approvers and roles refresh", 2.2 and FC1
// to FC4, FC9): every step must approve, in turn, and any disapproval ends the filing.
// - A regular employee: the department head (or the employee's approver), then the HR
//   head, then the Vice President.
// - An HR employee: the HR head, who is their head (or their approver, then the HR
//   head), then the Vice President.
// - A department head, and the HR head: the Vice President only.
// - No department: the HR head, then the Vice President. Anyone else in the Board: the
//   President.
// - The Vice President: the President (decision 14). The President: no chain; the
//   Filing page decides their filings, as today (decision 14).
// The chain ends at the Vice President (or the President for the Vice President's own).
// While the Vice President is on an Approved leave, the President decides her steps
// (utils/approvers.js, a fixed rule). Pure functions, no database: the chain is built
// when the filing is sent, as stages only, and who holds a stage is worked out each time
// (utils/approvers.js), so a new head or default reliever takes over a waiting step at
// once. While a holder is on an Approved leave, their reliever acts for them (RA1 to
// RA7). A step nobody can act on waits; a filing is never refused for it (FC9).
//
// `filer` and `context` are utils/approvers.js's; deciding also reads `context.now`.
// A filing is { status, steps, step }: `step` is the place of the waiting step, from 1,
// and stays where the chain ended. routes/filing.js calls these (F1).
const {
  PRESIDENT,
  VICE_PRESIDENT,
  STAGES,
  FILING_STEP_STATUS,
  FILING_SKIP_REASONS,
  FILING_VIA,
} = require("../config/approvals");
const { holdersOf, isBoardDepartment } = require("./departmentHeads");
const {
  isHrDepartment,
  departmentHeadOf,
  hrHeadOf,
  approverOf,
  stepActor,
} = require("./approvers");
const { normalize } = require("./logisticsAccess");

// A filing's own status, as stored today
const FILING_STATUS = {
  PENDING: "Pending",
  APPROVED: "Approved",
  DISAPPROVED: "Disapproved",
};

// The rows of the chain table (2.2); the screens name the fixed ones
const CHAIN_KINDS = {
  REGULAR: "regular",
  HR: "hr",
  HEAD: "head",
  HR_HEAD: "hr-head",
  NO_DEPARTMENT: "no-department",
  BOARD: "board",
  VICE_PRESIDENT: "vice-president",
  PRESIDENT: "president",
};

const sameId = (a, b) => a != null && b != null && String(a) === String(b);

// Which row of the chain table the filer is on now. The title counts before the
// department, wherever the person works; a resigned former holder has no title.
const chainKind = (filer, context) => {
  const { people } = context;
  const isFiler = (person) => sameId(person?.userId, filer.userId);
  if (holdersOf(PRESIDENT, people).some(isFiler)) return CHAIN_KINDS.PRESIDENT;
  if (holdersOf(VICE_PRESIDENT, people).some(isFiler)) {
    return CHAIN_KINDS.VICE_PRESIDENT;
  }
  if (isBoardDepartment(filer.department)) return CHAIN_KINDS.BOARD;
  if (normalize(filer.department) === "") return CHAIN_KINDS.NO_DEPARTMENT;
  if (isFiler(hrHeadOf(context))) return CHAIN_KINDS.HR_HEAD;
  if (isHrDepartment(filer.department)) return CHAIN_KINDS.HR;
  if (isFiler(departmentHeadOf(filer.department, context))) {
    return CHAIN_KINDS.HEAD;
  }
  return CHAIN_KINDS.REGULAR;
};

// The stages of a new filing's chain (FC3). An HR employee's head is the HR head, so
// that is one step (FC4 at build); with an approver, the approver comes first.
const chainStages = (filer, context) => {
  const { APPROVER, HEAD, HR_HEAD, VICE_PRESIDENT: VP } = STAGES;
  const hasApprover = approverOf(filer, context) !== null;
  switch (chainKind(filer, context)) {
    case CHAIN_KINDS.REGULAR:
      return [hasApprover ? APPROVER : HEAD, HR_HEAD, VP];
    case CHAIN_KINDS.HR:
      return hasApprover ? [APPROVER, HR_HEAD, VP] : [HR_HEAD, VP];
    case CHAIN_KINDS.HEAD:
    case CHAIN_KINDS.HR_HEAD:
      return [VP];
    case CHAIN_KINDS.NO_DEPARTMENT:
      return [HR_HEAD, VP];
    case CHAIN_KINDS.BOARD:
    case CHAIN_KINDS.VICE_PRESIDENT:
      return [STAGES.PRESIDENT];
    default:
      return [];
  }
};

// The chain of a new filing: { steps, step }, step 1 Pending and the rest Waiting. No
// steps (step 0) for the President: the Filing page decides (decision 14).
// Never a refusal, whoever is missing (FC9).
const buildFilingChain = (filer, context) => {
  const steps = chainStages(filer, context).map((stage, index) => ({
    stage,
    status:
      index === 0 ? FILING_STEP_STATUS.PENDING : FILING_STEP_STATUS.WAITING,
  }));
  return { steps, step: steps.length > 0 ? 1 : 0 };
};

// The step a Pending filing waits on, as things are now: { step, stage, holder, actor,
// actingFor }, or null (decided, or no chain). `actor` is who may decide it today, null
// when nobody can (it waits, FC9); `actingFor` is the holder when the actor is their
// reliever (RA7).
const waitingFilingStep = (filing, filer, context) => {
  if (filing?.status !== FILING_STATUS.PENDING) return null;
  const entry = (filing.steps || [])[filing.step - 1];
  if (!entry || entry.status !== FILING_STEP_STATUS.PENDING) return null;
  const { holder, actor, relieving } = stepActor(entry.stage, filer, context);
  return {
    step: filing.step,
    stage: entry.stage,
    holder,
    actor,
    actingFor: relieving ? holder : null,
  };
};

// The decider's Approve or Disapprove on the Approvals page: { steps, step, status, done }
// to save, or null when the filing waits on no step or the decider doesn't act for it
// (F1 answers that with FC5's refusal). `decider` is req.currentUser; `decision` is
// "Approved" or "Disapproved".
// - Disapproved ends the filing; the later steps stay Waiting ("not reached").
// - Approved moves to the next step. While the decider also acts for the next one (as
//   its holder or its holder's reliever), it is approved in the same action, "same
//   person" (FC4, decision 1, RA7). After the last step
//   the filing is Approved (`done`); F1 re-checks the credits before saving that.
const decideFilingStep = (filing, filer, decider, decision, context) => {
  const waiting = waitingFilingStep(filing, filer, context);
  if (!waiting || !sameId(waiting.actor?.userId, decider?._id)) return null;
  const isApproval = decision === FILING_STEP_STATUS.APPROVED;
  if (!isApproval && decision !== FILING_STEP_STATUS.DISAPPROVED) return null;

  const decided = (entry, status, actingFor, extra = {}) => ({
    ...entry,
    status,
    ...extra,
    decidedBy: decider._id,
    decidedAt: context.now,
    via: FILING_VIA.APPROVALS,
    ...(actingFor ? { actingFor: actingFor.userId } : {}),
  });
  const steps = filing.steps.map((entry) => ({ ...entry }));
  const at = waiting.step - 1;
  steps[at] = decided(steps[at], decision, waiting.actingFor);
  if (!isApproval) {
    return {
      steps,
      step: waiting.step,
      status: FILING_STATUS.DISAPPROVED,
      done: true,
    };
  }

  let next = at + 1;
  while (next < steps.length) {
    const { holder, actor, relieving } = stepActor(
      steps[next].stage,
      filer,
      context,
    );
    if (!sameId(actor?.userId, decider._id)) break;
    steps[next] = decided(
      steps[next],
      FILING_STEP_STATUS.APPROVED,
      relieving ? holder : null,
      { skipReason: FILING_SKIP_REASONS.SAME_PERSON },
    );
    next += 1;
  }
  if (next < steps.length) {
    steps[next] = { ...steps[next], status: FILING_STEP_STATUS.PENDING };
    return {
      steps,
      step: next + 1,
      status: FILING_STATUS.PENDING,
      done: false,
    };
  }
  return {
    steps,
    step: steps.length,
    status: FILING_STATUS.APPROVED,
    done: true,
  };
};

module.exports = {
  FILING_STATUS,
  CHAIN_KINDS,
  chainKind,
  buildFilingChain,
  waitingFilingStep,
  decideFilingStep,
};
