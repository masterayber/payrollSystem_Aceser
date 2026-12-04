const mongoose = require("mongoose");
const filingStepSchema = require("./filingStep");

const overtimeApplicationSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "AuthUser",
    required: true,
  },
  attendanceId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Attendance",
  },
  selectedOvertime: { type: Date, required: true },
  start: { type: String, default: "18:00" },
  end: { type: String, required: true },
  overtimeDetails: { type: String, default: "" },
  status: {
    type: String,
    // "Disapproved" is the value the admin and employee UIs send and display.
    enum: ["Pending", "Approved", "Disapproved"],
    default: "Pending",
  },
  appliedAt: { type: Date, default: Date.now },
  // The approval chain built when it was filed (FC3), and the place of the waiting step
  // from 1. Requests from before F1 have neither.
  steps: { type: [filingStepSchema], default: undefined },
  step: { type: Number },
});

module.exports = mongoose.model(
  "OvertimeApplication",
  overtimeApplicationSchema,
);
