const mongoose = require("mongoose");

// An update for the notification bell (notification bell plan, PR N1, section 2): a
// decision made for someone, stored once and never changed but for `readAt`. Only the
// "Updates" part of the bell is stored; "Waiting on you" is worked out on each read
// (utils/notifications.js). Its words are kept as written at the time (choice e).
// Deleted by the database 180 days after it was made (decision 6).
const KEEP_DAYS = 180;

const UPDATE_KINDS = {
  FILING_APPROVED: "filing.approved",
  FILING_DISAPPROVED: "filing.disapproved",
  PAY_CHANGE_RETURNED: "payChange.returned",
  PAY_CHANGE_APPROVED: "payChange.approved",
  PAY_CHANGE_REJECTED: "payChange.rejected",
};

const DOC_TYPES = ["leave", "overtime", "payChange"];

const notificationSchema = new mongoose.Schema({
  // Who it is for
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "Auth", required: true },
  kind: { type: String, required: true, enum: Object.values(UPDATE_KINDS) },
  // e.g. "Your leave on Dec 28 to Dec 29 was approved"
  text: { type: String, required: true },
  // The page it opens, e.g. "/filing"
  link: { type: String, required: true },
  // What it is about
  docType: { type: String, enum: DOC_TYPES },
  docId: { type: mongoose.Schema.Types.ObjectId },
  // null while unread
  readAt: { type: Date, default: null },
  createdAt: {
    type: Date,
    default: Date.now,
    expires: KEEP_DAYS * 24 * 60 * 60,
  },
});

notificationSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model(
  "Notification",
  notificationSchema,
  "notifications",
);
module.exports.UPDATE_KINDS = UPDATE_KINDS;
module.exports.KEEP_DAYS = KEEP_DAYS;
