// Sign-up start date (routes/auth.js, POST /api/auth/signup).
// - A self sign-up saves its start date as Manila's today at 00:00 UTC, the shape a
//   date typed in Add Employee is saved in. The server reads start dates as the UTC day
//   (toDateKey), so a sign-up before 8 AM Manila no longer starts on the day before.
// - The clock is moved by replacing Date.now (which manilaToday and the sign-up token
//   read) only around the request, and it keeps running from the chosen moment, so the
//   in-memory database and its timers are not frozen.
const request = require("supertest");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

const app = require("../app");
const User = require("../models/authUsers");
const Employee = require("../models/employees");
const Settings = require("../models/settings");
const { toDateKey } = require("../utils/leaveCredits");
const { cutoffShare } = require("../utils/thirteenthMonth");

let mongo;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});

afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all([
    User.deleteMany({}),
    Employee.deleteMany({}),
    Settings.deleteMany({}),
  ]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

// Signs up while the clock reads `iso`, then puts the real clock back
const signUpAt = async (iso) => {
  const realNow = Date.now;
  const offset = new Date(iso).getTime() - realNow();
  jest.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
  try {
    return await request(app).post("/api/auth/signup").send({
      firstName: "Pia",
      lastName: "Santos",
      email: "pia@example.com",
      username: "pia",
      password: "Password123!",
    });
  } finally {
    Date.now.mockRestore();
  }
};

// The job description saved for the new account, as stored
const savedJob = async () => {
  const user = await User.findOne({ username: "pia" }).lean();
  const settings = await Settings.collection.findOne({ userId: user._id });
  return settings.general.jobDescription;
};

describe("POST /api/auth/signup: the start date is Manila's day", () => {
  it("at 07:30 Dec 2 Manila (23:30 UTC Dec 1) saves Dec 2 at 00:00 UTC", async () => {
    const res = await signUpAt("2026-12-01T23:30:00.000Z");
    expect(res.status).toBe(200);

    const job = await savedJob();
    expect(job.startDate).toEqual(new Date("2026-12-02T00:00:00.000Z"));
    expect(toDateKey(job.startDate)).toBe("2026-12-02");
  });

  it("at 09:00 Dec 2 Manila (01:00 UTC Dec 2) saves the same day", async () => {
    const res = await signUpAt("2026-12-02T01:00:00.000Z");
    expect(res.status).toBe(200);

    const job = await savedJob();
    expect(job.startDate).toEqual(new Date("2026-12-02T00:00:00.000Z"));
    expect(toDateKey(job.startDate)).toBe("2026-12-02");
  });

  it("at 00:30 Dec 3 Manila (16:30 UTC Dec 2) saves Dec 3", async () => {
    const res = await signUpAt("2026-12-02T16:30:00.000Z");
    expect(res.status).toBe(200);

    const job = await savedJob();
    expect(job.startDate).toEqual(new Date("2026-12-03T00:00:00.000Z"));
    expect(toDateKey(job.startDate)).toBe("2026-12-03");
  });

  it("gives the 13th month a Dec 2 start: 7 of the 11 weekdays from Nov 26 to Dec 10", async () => {
    await signUpAt("2026-12-01T23:30:00.000Z");

    const share = cutoffShare(await savedJob(), {
      start: "2026-11-26",
      end: "2026-12-10",
    });
    expect(share.days[0]).toBe("2026-12-02");
    expect(share.weekdays).toBe(11);
    expect(share.weekdaysEmployed).toBe(7);
  });
});
