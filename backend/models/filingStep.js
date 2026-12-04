// One step of a filing's approval chain (leave and overtime; plan "approvers and roles
// refresh", 2.3). A sub-schema with no _id: utils/filingChain.js builds and decides the
// steps; who holds a step is never stored, it is worked out each time.
const mongoose = require("mongoose");
const {
  STAGES,
  FILING_STEP_STATUS,
  FILING_SKIP_REASONS,
  FILING_VIA,
} = require("../config/approvals");

const FILING_STAGES = [
  STAGES.APPROVER,
  STAGES.HEAD,
  STAGES.HR_HEAD,
  STAGES.VICE_PRESIDENT,
  STAGES.PRESIDENT,
];

const filingStepSchema = new mongoose.Schema(
  {
    stage: { type: String, enum: FILING_STAGES, required: true },
    status: {
      type: String,
      enum: Object.values(FILING_STEP_STATUS),
      required: true,
    },
    skipReason: { type: String, enum: Object.values(FILING_SKIP_REASONS) },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: "AuthUser" },
    decidedAt: { type: Date },
    // The holder a reliever acted for (RA7)
    actingFor: { type: mongoose.Schema.Types.ObjectId, ref: "AuthUser" },
    via: { type: String, enum: Object.values(FILING_VIA) },
  },
  { _id: false },
);

module.exports = filingStepSchema;
