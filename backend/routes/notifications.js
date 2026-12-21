// The notification bell (plan "notification bell", 2026-12-18, PR N1, section 4). Any
// signed-in account, on its own bell only: neither route takes an id, so nobody reaches
// another person's updates. The rules are utils/notifications.js.
// - GET  /        { waiting: [{ kind, count, text, link }],
//                   updates: [{ _id, kind, text, link, createdAt, read }], unread, badge }
// - POST /seen    { upTo: ISO date } -> { unread }: the caller's updates made up to then
//                 are marked read (rule 10); 400 "Invalid date" when it is missing or not
//                 a date
const express = require("express");

const { requireAuthenticated } = require("../middleware/accessMiddleware");
const { loadBell, markSeen, readUpTo } = require("../utils/notifications");

const router = express.Router();

const INVALID_DATE = { message: "Invalid date" };
const SERVER_ERROR = { message: "Server error" };

const serverError = (res, label, err) => {
  console.error(label, err);
  return res.status(500).json(SERVER_ERROR);
};

router.get("/", requireAuthenticated, async (req, res) => {
  try {
    res.json(await loadBell(req.currentUser));
  } catch (err) {
    serverError(res, "Error reading the notifications:", err);
  }
});

router.post("/seen", requireAuthenticated, async (req, res) => {
  const upTo = readUpTo(req.body?.upTo);
  if (!upTo) return res.status(400).json(INVALID_DATE);
  try {
    res.json({ unread: await markSeen(req.currentUser._id, upTo) });
  } catch (err) {
    serverError(res, "Error marking the notifications seen:", err);
  }
});

module.exports = router;
