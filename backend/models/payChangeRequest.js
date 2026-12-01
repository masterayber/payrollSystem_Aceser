const mongoose = require("mongoose");
const {
  MAX_REASON,
  KINDS,
  STAGES,
  REQUEST_STATUS,
  ROUND_OUTCOMES,
  STEP_STATUS,
  SKIP_REASONS,
  RESPONSES,
} = require("../config/approvals");
const { isPayAmount } = require("../utils/payChange");

const accountRef = { type: mongoose.Schema.Types.ObjectId, ref: "Auth" };
const requiredAccountRef = { ...accountRef, required: true };

// Monthly basic pay in PHP: more than 0, exact to the centavo
const payAmount = {
  type: Number,
  required: true,
  validate: {
    validator: isPayAmount,
    message: "The amount must be more than 0, to the centavo.",
  },
};
const requiredText = { type: String, required: true, maxlength: MAX_REASON };
const optionalText = { type: String, maxlength: MAX_REASON };
const atLeastOne = (thing) => ({
  validator: (list) => list.length > 0,
  message: `At least one ${thing} is needed.`,
});

// One step of a chain. Who holds it is worked out when it is opened, never stored; only
// who decided it is.
const stepSchema = new mongoose.Schema(
  {
    stage: { type: String, required: true, enum: Object.values(STAGES) },
    status: { type: String, required: true, enum: Object.values(STEP_STATUS) },
    skipReason: { type: String, enum: Object.values(SKIP_REASONS) },
    decidedBy: accountRef,
    decidedAt: { type: Date },
    note: optionalText,
  },
  { _id: false },
);

// The figures an approver sent back, and the step they did it on
const returnedSchema = new mongoose.Schema(
  {
    by: requiredAccountRef,
    stage: { type: String, required: true, enum: Object.values(STAGES) },
    at: { type: Date, required: true },
    amount: payAmount,
    effectiveFrom: { type: Date, required: true },
    note: requiredText,
  },
  { _id: false },
);

// The requester's answer to them
const responseSchema = new mongoose.Schema(
  {
    action: { type: String, required: true, enum: Object.values(RESPONSES) },
    by: requiredAccountRef,
    at: { type: Date, required: true },
    note: optionalText,
  },
  { _id: false },
);

// One pass through the chain: its figures, who sent it and how it ended
const roundSchema = new mongoose.Schema(
  {
    number: { type: Number, required: true, min: 1 },
    amount: payAmount,
    effectiveFrom: { type: Date, required: true },
    reason: requiredText,
    startedBy: requiredAccountRef,
    startedAt: { type: Date, required: true },
    chain: { type: [stepSchema], validate: atLeastOne("step") },
    // null while the round runs
    outcome: { type: String, enum: [...ROUND_OUTCOMES, null], default: null },
    returned: returnedSchema,
    response: responseSchema,
  },
  { _id: false },
);

// A request to change an employee's basic pay, with every round it went through. The
// rules are in utils/payChange.js. It counts for nothing until it is Approved; the pay
// is then recorded in models/basicPayChange.js. Days are stored as the Manila day at
// 00:00 UTC. An update skips the limits below unless it sets runValidators.
const payChangeRequestSchema = new mongoose.Schema({
  // Whose pay
  userId: requiredAccountRef,
  kind: { type: String, required: true, enum: Object.values(KINDS) },
  // The current round's figures
  amount: payAmount,
  effectiveFrom: { type: Date, required: true },
  // The pay in force on that day when the round started; null for a first pay
  previousAmount: { type: Number, min: 0, default: null },
  reason: requiredText,
  status: {
    type: String,
    required: true,
    enum: Object.values(REQUEST_STATUS),
  },
  // True while Pending or Returned
  open: { type: Boolean, required: true },
  // Oldest first; the last one is current
  rounds: { type: [roundSchema], validate: atLeastOne("round") },
  // The waiting step's place in the current round's chain, counted from 1
  step: { type: Number, required: true, min: 1 },
  // Who first sent it: an Admin or the main account
  requestedBy: requiredAccountRef,
  requestedAt: { type: Date, required: true },
  // Also set when returned changes are declined
  cancelledBy: accountRef,
  cancelledAt: { type: Date },
  cancelReason: optionalText,
  // True only when the main account both sent and approved the President's change
  sentAndApprovedBySameAccount: { type: Boolean },
  // Set by the final approval: the amount already recorded on that day, if any, and the
  // pay history record
  replacedAmount: { type: Number, min: 0 },
  payChangeId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "BasicPayChange",
  },
});

payChangeRequestSchema.index({ userId: 1, status: 1 });
payChangeRequestSchema.index({ status: 1, step: 1 });
// One open request per employee, a returned one included
payChangeRequestSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { open: true } },
);

module.exports = mongoose.model(
  "PayChangeRequest",
  payChangeRequestSchema,
  "paychangerequests",
);
