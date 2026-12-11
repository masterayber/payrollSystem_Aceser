const mongoose = require("mongoose");

// The reply while MongoDB cannot be reached (stopped, disk full, still starting). Every
// /api route needs the database, so the request is answered at once instead of waiting
// for the driver (up to 30 s) and then failing with a 500. The screen reads the code to
// keep the sign-in and show this message (frontend/src/utils/session.js).
const DATABASE_DOWN_CODE = "DATABASE_UNAVAILABLE";
const DATABASE_DOWN_MESSAGE =
  "Can't reach the database right now. Please try again in a minute.";

// Mongoose announces each change of the default connection's state with an event of the
// state's name; the last one is kept here. mongoose.connection.readyState is not read
// per request on purpose: its getter also reports "disconnected" once Date.now() is two
// heartbeats past the last one, which tests that move the clock would trip.
const STATE_EVENTS = ["connected", "connecting", "disconnecting", "disconnected"];
let connected =
  mongoose.connection.readyState === mongoose.ConnectionStates.connected;
STATE_EVENTS.forEach((state) => {
  mongoose.connection.on(state, () => {
    connected = state === "connected";
  });
});

const requireDatabase = (req, res, next) => {
  if (connected) return next();
  return res
    .status(503)
    .json({ message: DATABASE_DOWN_MESSAGE, code: DATABASE_DOWN_CODE });
};

module.exports = requireDatabase;
module.exports.DATABASE_DOWN_CODE = DATABASE_DOWN_CODE;
module.exports.DATABASE_DOWN_MESSAGE = DATABASE_DOWN_MESSAGE;
