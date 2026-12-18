const mongoose = require("mongoose");

const settingsSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Auth",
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
      // "Pay needs an update": true while a person's first pay is not set: a self
      // sign-up (starts on a basic pay of 0) and an employee added by an admin (no
      // basic pay; the typed one is sent for approval). Only a pay change request sets
      // a pay: the flag clears when the first pay's final approval is in force
      // (utils/payChangeRecords.js, or schedulers/payScheduler.js for a later
      // effectivity date). Edit Employee never saves a pay or clears the flag (C7a).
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
      // - relieverId: the default reliever, prefilled on the leave form. While this
      //   employee holds a filing step and is on an Approved leave that names no
      //   reliever, this one acts for them (RA2); never at a pay change step.
      relieverId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Auth",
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
