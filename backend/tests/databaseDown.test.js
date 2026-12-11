// The database is down (Friday follow-up batch, 2026-12-11, Group 6). MongoDB stopped at
// about 09:54 (disk full): /api/auth/me stayed pending, the app showed "Loading..." with
// no message, and once MongoDB was back the tab had been signed out.
// - The server (backend/middleware/requireDatabase.js, mounted on /api in app.js): while
//   Mongoose is not connected, every /api request is answered at once with
//   503 { message: "Can't reach the database right now. Please try again in a minute.",
//   code: "DATABASE_UNAVAILABLE" }. It used to run the route, whose query waited for the
//   driver's server selection (30 s) and then answered 500 "Server error".
// - The screen (frontend/src/utils/session.js, isDatabaseDownError): UserContext keeps
//   the sign-in on that reply and shows its message; every other failed /me still ends
//   the session as before. It used to clear the token on any failed /me.
// The "down" here is a real mongoose.disconnect() from the in-memory test server, then
// a reconnect; the MongoDB service is never touched.
const request = require("supertest");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

const app = require("../app");
const User = require("../models/authUsers");
const Employee = require("../models/employees");
const Settings = require("../models/settings");

let mongo;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

const PASSWORD = "Password123!";
const DATABASE_DOWN = {
  message: "Can't reach the database right now. Please try again in a minute.",
  code: "DATABASE_UNAVAILABLE",
};

// Creates Auth + Employee + Settings for one person and signs them in
const signedIn = async (username = "ana") => {
  const user = await User.create({
    username,
    password: PASSWORD,
    email: `${username}@example.com`,
    role: "Employee",
    status: "Active",
  });
  await Employee.create({
    userId: user._id,
    employeeId: `EMP-${username}`,
    firstName: username,
    lastName: "Reyes",
    email: `${username}@example.com`,
    role: "Employee",
  });
  await Settings.create({
    userId: user._id,
    general: { jobDescription: { employmentType: "Regular" } },
  });
  const res = await request(app)
    .post("/api/auth/login")
    .send({ username, password: PASSWORD });
  expect(res.status).toBe(200);
  return res.body.token;
};

const me = (token) =>
  request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`);

describe("the server while the database is down", () => {
  let token;

  beforeAll(async () => {
    token = await signedIn();
  });

  afterAll(async () => {
    if (mongoose.connection.readyState !== 1) {
      await mongoose.connect(mongo.getUri());
    }
    await User.deleteMany({});
    await Employee.deleteMany({});
    await Settings.deleteMany({});
  });

  it("connected: the routes answer as usual", async () => {
    const res = await me(token);
    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe("ana");

    const noToken = await request(app).get("/api/auth/me");
    expect(noToken.status).toBe(401);
    expect(noToken.body).toEqual({ message: "No token, authorization denied" });
  });

  it("connected: a clock moved a day ahead still answers as usual", async () => {
    // Mongoose's readyState getter reports "disconnected" once Date.now() is two
    // heartbeats past the last one; several tests move the clock, so the guard must not
    // read it. The first heartbeat comes about 10 s after connecting; stamp one now so
    // the getter's check is live in this test.
    const lastHeartbeat = mongoose.connection._lastHeartbeatAt;
    mongoose.connection._lastHeartbeatAt = Date.now();
    const realNow = Date.now;
    jest.spyOn(Date, "now").mockImplementation(() => realNow() + 24 * 60 * 60 * 1000);
    try {
      expect(mongoose.connection.readyState).toBe(0);
      const res = await request(app).get("/api/auth/me");
      expect(res.status).toBe(401);
    } finally {
      Date.now.mockRestore();
      mongoose.connection._lastHeartbeatAt = lastHeartbeat;
    }
  });

  describe("disconnected", () => {
    beforeAll(async () => {
      await mongoose.disconnect();
    });

    it("/api/auth/me answers 503 with the code and message at once", async () => {
      const startedAt = Date.now();
      const res = await me(token);
      expect(res.status).toBe(503);
      expect(res.body).toEqual(DATABASE_DOWN);
      expect(Date.now() - startedAt).toBeLessThan(2000);
    });

    it("signing in and the other routes get the same reply", async () => {
      const login = await request(app)
        .post("/api/auth/login")
        .send({ username: "ana", password: PASSWORD });
      expect(login.status).toBe(503);
      expect(login.body).toEqual(DATABASE_DOWN);

      const noToken = await request(app).get("/api/employee");
      expect(noToken.status).toBe(503);
      expect(noToken.body).toEqual(DATABASE_DOWN);
    });

    it("the page outside /api still answers", async () => {
      const res = await request(app).get("/");
      expect(res.status).toBe(200);
      expect(res.text).toBe("API is running...");
    });
  });

  describe("connected again", () => {
    beforeAll(async () => {
      await mongoose.connect(mongo.getUri());
    });

    it("the same sign-in works again (a reload just works)", async () => {
      const res = await me(token);
      expect(res.status).toBe(200);
      expect(res.body.user.username).toBe("ana");
    });
  });
});

// ---- The screen's half (frontend/src/utils/session.js) ----
// UserContext.refreshUserData keeps the sign-in when isDatabaseDownError is true and
// shows DATABASE_DOWN_MESSAGE (PrivateRoute); any other failed /me ends the session as
// before. The screens themselves are checked by hand.
describe("the screen keeps the sign-in while the database is down", () => {
  const session = require("../../frontend/src/utils/session");
  const failed = (status, data) => ({ response: { status, data } });

  it("the code and message match what the server sends", () => {
    expect(session.DATABASE_DOWN_CODE).toBe(DATABASE_DOWN.code);
    expect(session.DATABASE_DOWN_MESSAGE).toBe(DATABASE_DOWN.message);
  });

  it("a 503 with code DATABASE_UNAVAILABLE is the database down", () => {
    const error = failed(503, DATABASE_DOWN);
    expect(session.isDatabaseDownError(error)).toBe(true);
    // ...and it is no reason to end the session
    expect(session.sessionEndReason(error)).toBe("");
  });

  it("other failures are not the database down", () => {
    expect(session.isDatabaseDownError(failed(503, { message: "x" }))).toBe(false);
    expect(session.isDatabaseDownError(failed(500, DATABASE_DOWN))).toBe(false);
    expect(session.isDatabaseDownError(failed(500, { message: "Server error" }))).toBe(false);
    expect(
      session.isDatabaseDownError(
        failed(401, { message: "Your sign-in has expired. Please sign in again.", code: "SESSION_EXPIRED" }),
      ),
    ).toBe(false);
    expect(session.isDatabaseDownError(new Error("Network Error"))).toBe(false);
    expect(session.isDatabaseDownError(undefined)).toBe(false);
  });
});
