const mongoose = require("mongoose");

const settingsSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    default: null,
  },
  general: {
    jobDescription: {
      designation: {
        type: String,
      },
      category: {
        type: String,
      },
      department: {
        type: String,
      },
      position: {
        type: String,
      },
      employmentType: {
        type: String,
      },
      startDate: {
        type: Date,
      },
      regularizationDate: {
        type: Date,
        default: null,
      },
      basicPay: {
        type: Number,
        min: 0,
        default: null,
      },
      // "Pay needs an update": true for a self sign-up, which starts on a basic pay
      // of 0, until someone who can see the pay saves one through Edit Employee.
      // Replies also show the flag when basicPay is null (utils/payVisibility.js
      // withPayFlag).
      payNotSet: {
        type: Boolean,
        default: false,
      },
      vacationLeaveOpening: {
        type: Number,
        min: 0,
        default: 0,
      },
      resignationDate: {
        type: Date,
        default: null,
      },
      resignationReason: {
        type: String,
        default: "",
      },
      schedule: {
        timeIn: {
          type: String,
          default: "08:00",
        },
        timeOut: {
          type: String,
          default: "17:00",
        },
      },
      // Approvers and relievers (utils/approvers.js), all optional and colleagues of
      // the same department. None is stored until one is set, so older records read
      // the same.
      // - approverId: takes the department head's place as step 1 of this
      //   employee's filings
      approverId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Auth",
      },
      // - relieverId: the default reliever, prefilled on the leave form
      relieverId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Auth",
      },
      // - standIn: acts at this employee's filing steps from `from` to `to` (Manila
      //   days, saved as that day at 00:00 UTC) while this employee can't; never at
      //   a pay change step. One per employee: saving replaces it.
      standIn: {
        type: new mongoose.Schema(
          {
            userId: {
              type: mongoose.Schema.Types.ObjectId,
              ref: "Auth",
              required: true,
            },
            from: { type: Date, required: true },
            to: { type: Date, required: true },
            setBy: { type: mongoose.Schema.Types.ObjectId, ref: "Auth" },
          },
          { _id: false },
        ),
      },
    },
    createdAt: { type: Date, default: Date.now },
  },
  manage: {
    roles: { type: [String], default: [] },
  },
  accessiblity: {
    theme: { type: String, default: "light" },
  },
  securityAndPrivacy: {
    twoFactorAuth: { type: Boolean, default: false },
    passwordPolicy: {
      minLength: { type: Number, default: 8 },
      requiredSpecialChar: { type: Boolean, default: false },
    },
  },
  payrollAndBenefits: {
    defaultSalaryCurrency: { type: String, default: "PHP" },
    taxPercentage: { type: Number, default: 15 },
  },
  attendance: {
    enableBiometrics: { type: Boolean, default: true },
    clockInOutPolicy: { type: String, default: "Strict" },
  },
  systemLog: {
    enableLogging: { type: Boolean, default: true },
    logRetentionDays: { type: Number, default: 90 },
  },
  about: {
    appVersion: { type: String, default: "1.0.0" },
    termsAndCondiditions: { type: String, default: "" },
  },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model("Settings", settingsSchema, "settings");
