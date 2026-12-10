// An expired sign-in (Friday batch Group 2, decision 5): when a sign-in token fails to
// verify (expired, signed with another secret, or not a token at all), every guarded
// route answers 401 { message: "Your sign-in has expired. Please sign in again.",
// code: "SESSION_EXPIRED" }, so the screen can send the user to the sign-in page with
// that message. The other refusals keep their replies, with no code: no header, an
// empty "Bearer", and a sign-up token used as a sign-in.
const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const { MongoMemoryServer } = require("mongodb-memory-server");

const app = require("../app");
const authMiddleware = require("../middleware/authMiddleware");
const User = require("../models/authUsers");
const Employee = require("../models/employees");
const Settings = require("../models/settings");

let mongo;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});

afterEach(async () => {
  await User.deleteMany({});
  await Employee.deleteMany({});
  await Settings.deleteMany({});
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

const PASSWORD = "Password123!";
const ME = "/api/auth/me";
const SESSION_EXPIRED = {
  message: "Your sign-in has expired. Please sign in again.",
  code: "SESSION_EXPIRED",
};

const loginAs = async (username) => {
  const res = await request(app)
    .post("/api/auth/login")
    .send({ username, password: PASSWORD });
  expect(res.status).toBe(200);
  return res.body.token;
};

// Creates Auth + Employee + Settings for one person and signs them in
const person = async (username = "ana", role = "Employee") => {
  const user = await User.create({
    username,
    password: PASSWORD,
    email: `${username}@example.com`,
    role,
    status: "Active",
  });
  await Employee.create({
    userId: user._id,
    firstName: "Ana",
    lastName: "Test",
    employeeId: `AC-${username}`,
    email: `${username}@example.com`,
    role,
  });
  await Settings.create({
    userId: user._id,
    general: { jobDescription: { employmentType: "Regular" } },
  });
  return { user, token: await loginAs(username) };
};

// The payload routes/auth.js signs at sign-in, with the given secret and options
const signInToken = (user, secret = process.env.JWT_SECRET, options = {}) =>
  jwt.sign({ userId: user._id, role: user.role }, secret, {
    expiresIn: "24h",
    ...options,
  });

// A sign-in token that ran out 10 seconds ago
const expiredToken = (user) =>
  signInToken(user, undefined, { expiresIn: -10 });

const getMe = (authorization) => {
  const call = request(app).get(ME);
  return authorization === undefined
    ? call
    : call.set("Authorization", authorization);
};

describe("the constants", () => {
  it("are attached to the middleware, which is still the function itself", () => {
    expect(typeof authMiddleware).toBe("function");
    expect(authMiddleware.SESSION_EXPIRED_CODE).toBe(SESSION_EXPIRED.code);
    expect(authMiddleware.SESSION_EXPIRED_MESSAGE).toBe(
      SESSION_EXPIRED.message,
    );
  });
});

describe("a sign-in token that fails to verify gets 401 SESSION_EXPIRED", () => {
  it("an expired token", async () => {
    const { user } = await person();

    const res = await getMe(`Bearer ${expiredToken(user)}`);

    expect(res.status).toBe(401);
    expect(res.body).toEqual(SESSION_EXPIRED);
  });

  it("a token signed with another secret", async () => {
    const { user } = await person();
    const other = "another_secret_that_is_at_least_32_characters_long";

    const res = await getMe(`Bearer ${signInToken(user, other)}`);

    expect(res.status).toBe(401);
    expect(res.body).toEqual(SESSION_EXPIRED);
  });

  it("a token that is not a token at all (broken in the browser)", async () => {
    await person();

    const res = await getMe("Bearer not-a-token");

    expect(res.status).toBe(401);
    expect(res.body).toEqual(SESSION_EXPIRED);
  });

  it("a good token whose end was cut off", async () => {
    const { token } = await person();

    const res = await getMe(`Bearer ${token.slice(0, -5)}`);

    expect(res.status).toBe(401);
    expect(res.body).toEqual(SESSION_EXPIRED);
  });

  it("on any guarded route, not only /me (an admin route, as an Admin)", async () => {
    const { user } = await person("hr", "Admin");

    const res = await request(app)
      .get("/api/employee/employees")
      .set("Authorization", `Bearer ${expiredToken(user)}`);

    expect(res.status).toBe(401);
    expect(res.body).toEqual(SESSION_EXPIRED);
  });
});

describe("the other refusals keep their replies, with no code", () => {
  it("no Authorization header", async () => {
    const res = await getMe();

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ message: "No token, authorization denied" });
  });

  it('"Bearer" with nothing after it', async () => {
    const res = await getMe("Bearer");

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ message: "No token provided" });
  });

  it("a sign-up token used as a sign-in", async () => {
    const { user } = await person();
    const signupToken = jwt.sign(
      { userId: user._id, purpose: "signup" },
      process.env.JWT_SECRET,
      { expiresIn: "30m" },
    );

    const res = await getMe(`Bearer ${signupToken}`);

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ message: "Token is not valid" });
  });
});

describe("a good sign-in", () => {
  it("the token from signing in gets 200", async () => {
    const { token } = await person();

    const res = await getMe(`Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe("ana");
  });

  it("a token signed like sign-in's, still in date, gets 200", async () => {
    const { user } = await person();

    const res = await getMe(`Bearer ${signInToken(user)}`);

    expect(res.status).toBe(200);
  });
});

// ---- The screen's half (frontend/src/utils/session.js) ----
// The API interceptor (frontend/src/api.js) and UserContext.refreshUserData turn a
// refused request into an endSession reason with sessionEndReason; "expired" keeps the
// yellow message for the sign-in page once and goes to "/". The screens themselves are
// checked by hand.
describe("the screen ends an expired sign-in with its message", () => {
  // A small in-memory Storage (the tests run in Node, which has none)
  const makeStorage = () => {
    const items = new Map();
    return {
      getItem: (key) => (items.has(key) ? items.get(key) : null),
      setItem: (key, value) => items.set(key, String(value)),
      removeItem: (key) => items.delete(key),
      has: (key) => items.has(key),
    };
  };

  // A refused request as axios hands it to the interceptor
  const refused = (status, data) => ({ response: { status, data } });

  let session;
  let replacedTo;

  // A fresh copy of session.js per test: the once-per-page-load flag set by a forced
  // sign-out is module state, as the page reload resets it in the browser
  beforeEach(() => {
    global.sessionStorage = makeStorage();
    global.localStorage = makeStorage();
    replacedTo = [];
    global.window = { location: { replace: (path) => replacedTo.push(path) } };
    jest.isolateModules(() => {
      session = require("../../frontend/src/utils/session");
    });
  });

  afterAll(() => {
    delete global.sessionStorage;
    delete global.localStorage;
    delete global.window;
  });

  it("the code and message match what the server sends", () => {
    expect(session.SESSION_EXPIRED_CODE).toBe(SESSION_EXPIRED.code);
    expect(session.SESSION_EXPIRED_MESSAGE).toBe(SESSION_EXPIRED.message);
  });

  it('a 401 with code SESSION_EXPIRED is the reason "expired"', () => {
    const error = refused(401, SESSION_EXPIRED);
    expect(session.isSessionExpiredError(error)).toBe(true);
    expect(session.sessionEndReason(error)).toBe("expired");
  });

  it("the other 401 refusals, with no code, end nothing on their own", () => {
    const noCode = [
      { message: "No token, authorization denied" },
      { message: "No token provided" },
      { message: "Token is not valid" },
    ];
    noCode.forEach((data) => {
      const error = refused(401, data);
      expect(session.isSessionExpiredError(error)).toBe(false);
      expect(session.sessionEndReason(error)).toBe("");
    });
  });

  it("the code on another status, or no response at all, is not an expired sign-in", () => {
    expect(session.sessionEndReason(refused(403, SESSION_EXPIRED))).toBe("");
    expect(session.sessionEndReason(new Error("Network Error"))).toBe("");
    expect(session.sessionEndReason(undefined)).toBe("");
  });

  it('endSession("expired") keeps the yellow message, clears the sign-in and goes to "/"', () => {
    global.localStorage.setItem("token", "t");
    global.localStorage.setItem("userData", "{}");
    global.localStorage.setItem("lastActivity", "1");

    session.endSession("expired");

    expect(JSON.parse(global.sessionStorage.getItem(session.SIGN_IN_NOTICE_KEY))).toEqual({
      type: "warning",
      text: "Your sign-in has expired. Please sign in again.",
    });
    expect(global.localStorage.has("token")).toBe(false);
    expect(global.localStorage.has("userData")).toBe(false);
    expect(global.localStorage.has("lastActivity")).toBe(false);
    expect(replacedTo).toEqual(["/"]);
  });

  it("two requests failing at once keep the message and go to sign-in only once", () => {
    session.endSession("expired");
    session.endSession("expired");

    expect(replacedTo).toEqual(["/"]);
    expect(session.takeSignInNotice()).toEqual({
      type: "warning",
      text: "Your sign-in has expired. Please sign in again.",
    });
  });

  it("the sign-in page takes the message once, then nothing", () => {
    session.endSession("expired");

    expect(session.takeSignInNotice()).toEqual({
      type: "warning",
      text: "Your sign-in has expired. Please sign in again.",
    });
    expect(session.takeSignInNotice()).toBeNull();
  });

  it("a plain sign-out still keeps no message", () => {
    session.endSession();

    expect(session.takeSignInNotice()).toBeNull();
    expect(replacedTo).toEqual(["/"]);
  });
});
