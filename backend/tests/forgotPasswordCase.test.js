// Forgot password and reset ignore the email's capitals (routes/auth.js,
// POST /api/auth/forgot-password and /reset-password).
// - The account is found whatever capitals the email is typed in, and the code goes to
//   the address as stored on the account.
// - The reply stays identical for a known and an unknown address.
// - The lookup is exact apart from capitals: regular-expression characters in the
//   typed email are matched literally, so "anaXcruz" does not find "ana.cruz".
jest.mock("../utils/nodemailer", () => jest.fn().mockResolvedValue());

const request = require("supertest");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { MongoMemoryServer } = require("mongodb-memory-server");

const app = require("../app");
const User = require("../models/authUsers");
const sendEmail = require("../utils/nodemailer");
const { clearCodes } = require("../utils/otpStore");

let mongo;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});

afterEach(async () => {
  jest.restoreAllMocks();
  await User.deleteMany({});
  clearCodes();
  sendEmail.mockClear();
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

const PASSWORD = "Password123!";
const NEW_PASSWORD = "NewPass123!";
const STORED_EMAIL = "Ana.Cruz@Example.com";
const TYPED_EMAIL = "ana.cruz@example.com";
const DOT_AS_ANY = "anaXcruz@example.com";
const UNKNOWN_EMAIL = "nobody@example.com";

const SENT = "If that email is registered, a 6-digit code has been sent to it.";
const BAD_TOKEN = "Invalid or expired token";
const RESET_DONE =
  "Password has been reset successfully. Please log in with your new password.";

// The pre-save hook hashes the password, so it is passed in plain text
const createUser = () =>
  User.create({
    username: "ana",
    password: PASSWORD,
    email: STORED_EMAIL,
    role: "Employee",
    status: "Active",
  });

const forgot = (email) =>
  request(app).post("/api/auth/forgot-password").send({ email });

const sendOtp = (email, otp) =>
  request(app).post("/api/auth/otp").send({ email, otp });

const resetWith = (resetToken, password = NEW_PASSWORD) =>
  request(app).post("/api/auth/reset-password").send({ resetToken, password });

// The same token POST /api/auth/otp signs after a correct code
const resetTokenFor = (email) =>
  jwt.sign({ email, purpose: "reset" }, process.env.JWT_SECRET, {
    expiresIn: "5m",
  });

const storedPassword = async (user) =>
  (await User.collection.findOne({ _id: user._id })).password;

describe("POST /api/auth/forgot-password: capitals are ignored", () => {
  it("sends one code to the stored address, with the reply an unknown address gets", async () => {
    await createUser();

    const known = await forgot(TYPED_EMAIL);
    const unknown = await forgot(UNKNOWN_EMAIL);

    for (const res of [known, unknown]) {
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ message: SENT, expiresAt: expect.any(Number) });
    }
    expect(Object.keys(unknown.body).sort()).toEqual(
      Object.keys(known.body).sort(),
    );
    expect(unknown.headers["content-type"]).toBe(known.headers["content-type"]);

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledWith(
      STORED_EMAIL,
      expect.stringMatching(/^\d{6}$/),
    );
  });

  it("matches nothing for anaXcruz@example.com: the dot is matched literally", async () => {
    await createUser();

    const res = await forgot(DOT_AS_ANY);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: SENT, expiresAt: expect.any(Number) });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("POST /api/auth/reset-password: capitals are ignored", () => {
  it("resets the account for a token carrying the email in other capitals", async () => {
    const user = await createUser();

    const res = await resetWith(resetTokenFor(TYPED_EMAIL));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: RESET_DONE });
    expect(await bcrypt.compare(NEW_PASSWORD, await storedPassword(user))).toBe(
      true,
    );
  });

  it("works end to end: code requested, checked and used in other capitals", async () => {
    const user = await createUser();

    await forgot(TYPED_EMAIL);
    const [, code] = sendEmail.mock.calls[0];

    const otp = await sendOtp(TYPED_EMAIL, code);
    expect(otp.status).toBe(200);

    const res = await resetWith(otp.body.resetToken);
    expect(res.status).toBe(200);
    expect(await bcrypt.compare(NEW_PASSWORD, await storedPassword(user))).toBe(
      true,
    );
  });

  it("refuses a token for anaXcruz@example.com as a bad token and saves nothing", async () => {
    const user = await createUser();
    const before = await storedPassword(user);

    const res = await resetWith(resetTokenFor(DOT_AS_ANY));

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: BAD_TOKEN });
    expect(await storedPassword(user)).toBe(before);
  });
});
