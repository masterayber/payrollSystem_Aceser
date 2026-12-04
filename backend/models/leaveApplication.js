const mongoose = require("mongoose");
const filingStepSchema = require("./filingStep");

const leaveApplicationSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "AuthUser",
    required: true,
  },
  leaveType: { type: String, required: true },
  leaveDetails: { type: String, required: true },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  status: {
    type: String,
    enum: ["Pending", "Approved", "Disapproved"],
    default: "Pending",
  },
  appliedAt: { type: Date, default: Date.now },
  // Who covers the work during the leave (RL1 to RL3), and who approves in the filer's
  // place on these days if the filer holds a step (RA2). Optional.
  relieverId: { type: mongoose.Schema.Types.ObjectId, ref: "AuthUser" },
  // The approval chain built when it was filed (FC3), and the place of the waiting step
  // from 1 (it stays where the chain ended). Filings from before F1 have neither.
  steps: { type: [filingStepSchema], default: undefined },
  step: { type: Number },
});

module.exports = mongoose.model("LeaveApplication", leaveApplicationSchema);
