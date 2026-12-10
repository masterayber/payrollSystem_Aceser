const jwt = require("jsonwebtoken");

// The reply when a sign-in token fails to verify (expired, wrongly signed or broken).
// The screen reads the code to send the user back to the sign-in page with this message.
const SESSION_EXPIRED_CODE = "SESSION_EXPIRED";
const SESSION_EXPIRED_MESSAGE = "Your sign-in has expired. Please sign in again.";

const authMiddleware = (req, res, next) => {
  const token = req.header("Authorization");
  if (!token) {
    return res.status(401).json({ message: "No token, authorization denied" });
  }

  const authHeader = token.split(" ")[1];
  if (!authHeader) {
    return res.status(401).json({ message: "No token provided" });
  }

  let decoded;
  try {
    decoded = jwt.verify(authHeader, process.env.JWT_SECRET);
  } catch (err) {
    return res
      .status(401)
      .json({ message: SESSION_EXPIRED_MESSAGE, code: SESSION_EXPIRED_CODE });
  }

  // Signup tokens only work on the signup routes, never as a login
  if (decoded.purpose) {
    return res.status(401).json({ message: "Token is not valid" });
  }

  req.user = decoded;
  next();
};

module.exports = authMiddleware;
module.exports.SESSION_EXPIRED_CODE = SESSION_EXPIRED_CODE;
module.exports.SESSION_EXPIRED_MESSAGE = SESSION_EXPIRED_MESSAGE;
