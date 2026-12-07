// The daily pay job (pay change approval, PR C3; schedulers/payScheduler.js; rule 27):
// the saved basic pay is a copy of the pay in force today, brought in line with the pay
// history at 00:00 Manila and when the server starts.
// - a future-dated pay switches on its day, not before, and running the job twice
//   changes nothing the second time
// - a copy left behind by a failed save after a final approval is corrected
// - a first pay counts from the start date (FP-A), so it is the saved pay as soon as it
//   is approved, even for someone who starts later; the job has nothing to switch
// - a pay that was never approved is never brought back from older records
// - "today" is the Manila day
// - the job is started by server.js only, never under Jest
jest.mock("../utils/nodemailer", () => jest.fn().mockResolvedValue());
jest.mock("node-cron", () => ({ schedule: jest.fn() }));

const fs = require("fs");
const path = require("path");
const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const cron = require("node-cron");
const { MongoMemoryServer } = require("mongodb-memory-server");

const app = require("../app");
const User = require("../models/authUsers");
const Employee = require("../models/employees");
const Settings = require("../models/settings");
const Dropdown = require("../models/dropdownOption");
const PayChangeRequest = require("../models/payChangeRequest");
const BasicPayChange = require("../models/basicPayChange");
const { manilaToday } = require("../utils/leaveCredits");
const { addMonthsKey } = require("../utils/payChange");
const {
  SCHEDULE,
  TIMEZONE,
  syncSavedPays,
  startPayScheduler,
  stopPayScheduler,
} = require("../schedulers/payScheduler");

let mongo;
let boss;
const db = {};

const day = (key) => new Date(`${key}T00:00:00Z`);
const dayBefore = (key) => {
  const at = day(key);
  at.setUTCDate(at.getUTCDate() - 1);
  return at.toISOString().slice(0, 10);
};

const account = async (fields) => {
  const [user] = await User.insertMany([
    {
      password: "not-used-to-sign-in",
      email: `${fields.username}@example.com`,
      status: "Active",
      ...fields,
    },
  ]);
  const token = jwt.sign(
    { userId: String(user._id), role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "1h" },
  );
  return { user, id: String(user._id), token };
};

let lastNumber = 0;
const employee = async (username, fullName, department, position, job = {}) => {
  const [firstName, lastName] = fullName.split(" ");
  lastNumber += 1;
  const who = await account({ username, role: "Employee" });
  await Employee.create({
    userId: who.id,
    firstName,
    lastName,
    employeeId: `AC-${String(lastNumber).padStart(3, "0")}`,
    email: who.user.email,
    role: "Employee",
  });
  await Settings.create({
    userId: who.id,
    general: {
      jobDescription: {
        designation: "Head Office",
        department,
        position,
        employmentType: "Probationary",
        startDate: day("2025-01-06"),
        basicPay: 30000,
        ...job,
      },
    },
  });
  return { ...who, name: fullName };
};

const call = (method, url, who, body) =>
  request(app)
    [method](url)
    .set({ Authorization: `Bearer ${who.token}` })
    .send(body);

// Sends a pay change from the main account and takes it through the whole chain
const approvedChange = async (who, body) => {
  const res = await call("post", "/api/pay-changes", boss, { userId: who.id, ...body });
  expect(res.status).toBe(201);
  let view = res.body.request;
  for (const approver of [db.maricel, db.celia, db.gregorio]) {
    const next = await call("patch", `/api/pay-changes/${view._id}/approve`, approver, {
      round: view.round,
      step: view.step,
    });
    expect(next.status).toBe(200);
    view = next.body.request;
  }
  expect(view.status).toBe("Approved");
  return view;
};

const record = (who, amount, key, extra = {}) =>
  BasicPayChange.create({
    userId: who.id,
    amount,
    effectiveFrom: day(key),
    ...extra,
  });
const savedPay = async (who) => {
  const { basicPay, payNotSet } = (await Settings.findOne({ userId: who.id }).lean())
    .general.jobDescription;
  return { basicPay, payNotSet };
};

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await PayChangeRequest.init();
  await BasicPayChange.init();
});

beforeEach(async () => {
  lastNumber = 0;
  boss = await account({ username: "admin", role: "Super Admin" });
  db.gregorio = await employee("gesguerra", "Gregorio Esguerra", "Board", "President");
  db.celia = await employee("cnavarro", "Celia Navarro", "Board", "Vice President");
  db.maricel = await employee("msantos", "Maricel Santos", "HR", "HR Head");
  db.angelica = await employee("aramos", "Angelica Ramos", "HR", "HR Staff", {
    basicPay: 22000,
    startDate: day("2025-09-01"),
  });
  db.carlo = await employee("cmercado", "Carlo Mercado", "Procurement", "Procurement Staff", {
    basicPay: 24000,
    startDate: day("2026-08-03"),
  });
  await Dropdown.create({
    designations: ["Head Office"],
    departments: ["HR", "Procurement", "Board"],
    employmentTypes: ["Regular", "Probationary"],
    departmentHeads: { HR: db.maricel.id },
  });
});

afterEach(async () => {
  stopPayScheduler();
  jest.restoreAllMocks();
  cron.schedule.mockReset();
  await Promise.all(
    [User, Employee, Settings, Dropdown, PayChangeRequest, BasicPayChange].map((Model) =>
      Model.deleteMany({}),
    ),
  );
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

describe("syncSavedPays: a future-dated pay (example B)", () => {
  // Carlo: 24,000 since Aug 3, 2026; 26,000 approved from Mon Dec 21, 2026
  const exampleB = async () => {
    await record(db.carlo, 24000, "2026-08-03", { source: "Baseline" });
    await record(db.carlo, 26000, "2026-12-21", { source: "Approved" });
  };

  it("stays the old pay until the day before, and switches on its day", async () => {
    await exampleB();
    expect(await syncSavedPays("2026-12-07")).toEqual({ checked: 1, updated: 0 });
    expect(await syncSavedPays("2026-12-20")).toEqual({ checked: 1, updated: 0 });
    expect(await savedPay(db.carlo)).toEqual({ basicPay: 24000, payNotSet: false });

    expect(await syncSavedPays("2026-12-21")).toEqual({ checked: 1, updated: 1 });
    expect(await savedPay(db.carlo)).toEqual({ basicPay: 26000, payNotSet: false });
  });

  it("is safe to run twice: the second run, and every later day's, changes nothing", async () => {
    await exampleB();
    await syncSavedPays("2026-12-21");
    const after = await Settings.find().sort({ userId: 1 }).lean();
    expect(await syncSavedPays("2026-12-21")).toEqual({ checked: 1, updated: 0 });
    expect(await syncSavedPays("2026-12-22")).toEqual({ checked: 1, updated: 0 });
    expect(await syncSavedPays("2027-03-01")).toEqual({ checked: 1, updated: 0 });
    expect(await Settings.find().sort({ userId: 1 }).lean()).toEqual(after);
    // The history is never written by the job
    expect(await BasicPayChange.countDocuments()).toBe(2);
  });

  it("catches up after days missed (a server that was down on the day)", async () => {
    await exampleB();
    expect(await syncSavedPays("2026-12-28")).toEqual({ checked: 1, updated: 1 });
    expect((await savedPay(db.carlo)).basicPay).toBe(26000);
  });

  it("touches nobody else: people with no history keep their saved pay", async () => {
    await exampleB();
    await syncSavedPays("2026-12-21");
    expect((await savedPay(db.angelica)).basicPay).toBe(22000);
    expect((await savedPay(db.maricel)).basicPay).toBe(30000);
    await BasicPayChange.deleteMany({});
    expect(await syncSavedPays("2026-12-21")).toEqual({ checked: 0, updated: 0 });
  });

  it("through the routes: a change approved today for a later day is in the history at once, and saved on its day", async () => {
    const effectiveFrom = addMonthsKey(manilaToday(), 1);
    await approvedChange(db.carlo, { amount: 26000, effectiveFrom, reason: "Regularization" });
    expect(await BasicPayChange.countDocuments({ userId: db.carlo.id })).toBe(2);
    expect((await savedPay(db.carlo)).basicPay).toBe(24000);

    // Today's run and the run on the day before change nothing
    expect((await syncSavedPays()).updated).toBe(0);
    expect((await syncSavedPays(dayBefore(effectiveFrom))).updated).toBe(0);
    expect((await savedPay(db.carlo)).basicPay).toBe(24000);

    expect(await syncSavedPays(effectiveFrom)).toEqual({ checked: 1, updated: 1 });
    expect((await savedPay(db.carlo)).basicPay).toBe(26000);
    expect((await syncSavedPays(effectiveFrom)).updated).toBe(0);
  });
});

describe("syncSavedPays: a copy left behind", () => {
  it("corrects the saved pay when the save after a final approval failed", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    const realUpdate = Settings.updateOne.bind(Settings);
    jest
      .spyOn(Settings, "updateOne")
      .mockImplementationOnce(() => Promise.reject(new Error("the database blinked")));
    await approvedChange(db.angelica, {
      amount: 24000,
      effectiveFrom: "2026-10-12",
      reason: "Review",
    });
    Settings.updateOne.mockImplementation(realUpdate);
    // Approved and in the history, but the copy still shows the old pay
    expect(await BasicPayChange.countDocuments({ userId: db.angelica.id, source: "Approved" })).toBe(1);
    expect((await savedPay(db.angelica)).basicPay).toBe(22000);

    expect(await syncSavedPays()).toEqual({ checked: 1, updated: 1 });
    expect(await savedPay(db.angelica)).toEqual({ basicPay: 24000, payNotSet: false });
    expect((await syncSavedPays()).updated).toBe(0);
  });

  it("an approved first pay whose copy was not saved gets its pay, and the mark is cleared", async () => {
    const pia = await employee("pnew", "Pia New", "HR", "HR Staff", {
      basicPay: 0,
      payNotSet: true,
      startDate: day("2026-11-02"),
    });
    await record(pia, 20000, "2026-11-02", { source: "Approved" });
    expect(await syncSavedPays("2026-12-07")).toEqual({ checked: 1, updated: 1 });
    expect(await savedPay(pia)).toEqual({ basicPay: 20000, payNotSet: false });
  });
});

describe("syncSavedPays: a first pay of someone who starts later (FP-A)", () => {
  it("is the saved pay before the start date too: the job has nothing to switch on the day", async () => {
    // Approved from the start date, Mon Dec 14, with the copy not saved
    const pia = await employee("pnew", "Pia New", "HR", "HR Staff", {
      basicPay: 0,
      payNotSet: true,
      startDate: day("2026-12-14"),
    });
    await record(pia, 20000, "2026-12-14", { source: "Approved" });

    expect(await syncSavedPays("2026-12-07")).toEqual({ checked: 1, updated: 1 });
    expect(await savedPay(pia)).toEqual({ basicPay: 20000, payNotSet: false });
    for (const today of ["2026-12-07", "2026-12-13", "2026-12-14", "2026-12-15"]) {
      expect((await syncSavedPays(today)).updated).toBe(0);
    }
    expect(await savedPay(pia)).toEqual({ basicPay: 20000, payNotSet: false });
    // The start date is never touched
    const job = (await Settings.findOne({ userId: pia.id }).lean()).general.jobDescription;
    expect(job.startDate).toEqual(day("2026-12-14"));
  });

  it("through the routes: approved a month before the start date, it is saved at once", async () => {
    const startKey = addMonthsKey(manilaToday(), 1);
    const pia = await employee("pnew", "Pia New", "HR", "HR Staff", {
      basicPay: 0,
      payNotSet: true,
      startDate: day(startKey),
    });
    const view = await approvedChange(pia, { amount: 20000, reason: "Hired" });
    expect(view.effectiveFrom).toBe(startKey);
    expect(await savedPay(pia)).toEqual({ basicPay: 20000, payNotSet: false });
    for (const today of [manilaToday(), dayBefore(startKey), startKey]) {
      expect((await syncSavedPays(today)).updated).toBe(0);
    }
    expect(await savedPay(pia)).toEqual({ basicPay: 20000, payNotSet: false });
  });
});

describe("syncSavedPays: a pay that was never approved", () => {
  it("never brings back a cleared pay, or sets a sign-up's, from records saved before approvals", async () => {
    const cleared = await employee("pcleared", "Cora Cleared", "HR", "HR Staff", {
      basicPay: null,
    });
    const signUp = await employee("psign", "Sam Signup", "", "", {
      basicPay: 0,
      payNotSet: true,
    });
    await record(cleared, 22000, "2026-11-04");
    await record(cleared, 23000, "2026-11-20", { source: "Direct" });
    await record(signUp, 18000, "2026-11-04", { source: "Baseline" });

    expect(await syncSavedPays("2026-12-07")).toEqual({ checked: 2, updated: 0 });
    expect(await savedPay(cleared)).toEqual({ basicPay: null, payNotSet: false });
    expect(await savedPay(signUp)).toEqual({ basicPay: 0, payNotSet: true });
  });

  it("a pay saved the old way follows its own records like any other", async () => {
    // Saved directly on Nov 4 and Nov 20: the copy already matches, so nothing changes
    await record(db.angelica, 21000, "2026-11-04");
    await record(db.angelica, 22000, "2026-11-20");
    expect(await syncSavedPays("2026-12-07")).toEqual({ checked: 1, updated: 0 });
    expect((await savedPay(db.angelica)).basicPay).toBe(22000);
  });

  it("history left behind by a deleted employee is skipped", async () => {
    await BasicPayChange.create({
      userId: new mongoose.Types.ObjectId(),
      amount: 20000,
      effectiveFrom: day("2026-11-04"),
      source: "Approved",
    });
    expect(await syncSavedPays("2026-12-07")).toEqual({ checked: 0, updated: 0 });
  });
});

describe("syncSavedPays: today is the Manila day", () => {
  // 26,000 from Mon Dec 21, 2026. Midnight in Manila is 16:00 UTC the day before.
  const at = async (moment) => {
    const clock = jest.spyOn(Date, "now").mockReturnValue(new Date(moment).getTime());
    // The day is read when the job is called, before anything is loaded
    const running = syncSavedPays();
    clock.mockRestore();
    return running;
  };

  beforeEach(async () => {
    await record(db.carlo, 24000, "2026-08-03", { source: "Baseline" });
    await record(db.carlo, 26000, "2026-12-21", { source: "Approved" });
  });

  it("one second before midnight in Manila it is still the day before", async () => {
    expect((await at("2026-12-20T15:59:59Z")).updated).toBe(0);
    expect((await savedPay(db.carlo)).basicPay).toBe(24000);
  });

  it("at 00:00 Manila the pay switches, though it is still Dec 20 in UTC", async () => {
    expect((await at("2026-12-20T16:00:00Z")).updated).toBe(1);
    expect((await savedPay(db.carlo)).basicPay).toBe(26000);
  });
});

describe("startPayScheduler", () => {
  const settled = async (check) => {
    for (let tries = 0; tries < 100; tries += 1) {
      if (await check()) return true;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return false;
  };
  // What server.js sees: no Jest worker id
  const outsideJest = (work) => {
    const id = process.env.JEST_WORKER_ID;
    delete process.env.JEST_WORKER_ID;
    try {
      return work();
    } finally {
      process.env.JEST_WORKER_ID = id;
    }
  };
  const dueToday = () => record(db.carlo, 26000, "2026-12-01", { source: "Approved" });
  const switched = async () => (await savedPay(db.carlo)).basicPay === 26000;
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // Starts the job as server.js does and waits for its catch-up run (which reads the
  // history first) to end, so it can't overlap what the test does next. Answers what
  // the clock would call at 00:00.
  const started = async () => {
    const reads = jest.spyOn(BasicPayChange, "find");
    const before = reads.mock.calls.length;
    cron.schedule.mockReturnValue({ stop: jest.fn() });
    outsideJest(startPayScheduler);
    expect(await settled(() => reads.mock.calls.length > before)).toBe(true);
    await pause(100);
    return cron.schedule.mock.calls[cron.schedule.mock.calls.length - 1][1];
  };

  it("does nothing under Jest: no job, no run", async () => {
    await dueToday();
    expect(process.env.JEST_WORKER_ID).toBeDefined();
    expect(startPayScheduler()).toBeNull();
    expect(cron.schedule).not.toHaveBeenCalled();
    await pause(100);
    expect((await savedPay(db.carlo)).basicPay).toBe(24000);
  });

  it("the app the tests load never starts it; server.js does, once the database is connected", () => {
    const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
    expect(read("app.js")).not.toMatch(/schedulers|payScheduler/);
    const server = read("server.js");
    expect(server).toMatch(/require\("\.\/schedulers\/payScheduler"\)/);
    // Inside the connect's .then, before its .catch
    expect(server).toMatch(/\.connect\([^)]*\)\s*\.then\(\(\) => \{[^}]*startPayScheduler\(\);\s*\}\)\s*\.catch/);
    expect(server.match(/startPayScheduler\(\)/g)).toHaveLength(1);
  });

  it("outside Jest: one catch-up run at once, then every day at 00:00 Manila", async () => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    cron.schedule.mockReturnValue({ stop: jest.fn() });
    await dueToday();
    const task = outsideJest(startPayScheduler);
    expect(task).not.toBeNull();
    expect(cron.schedule).toHaveBeenCalledTimes(1);
    const [expression, , options] = cron.schedule.mock.calls[0];
    expect([expression, options]).toEqual(["0 0 * * *", { timezone: "Asia/Manila" }]);
    expect([SCHEDULE, TIMEZONE]).toEqual(["0 0 * * *", "Asia/Manila"]);
    // The catch-up run, with nothing fired by the clock
    expect(await settled(switched)).toBe(true);
    expect(console.log).toHaveBeenCalledWith(
      "Pay sync (server start): 1 saved basic pay(s) brought in line with the pay history.",
    );

    // Started again: still the one job
    expect(outsideJest(startPayScheduler)).toBe(task);
    expect(cron.schedule).toHaveBeenCalledTimes(1);
  });

  it("the 00:00 run brings the saved pays in line", async () => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    const atMidnight = await started();
    expect((await savedPay(db.carlo)).basicPay).toBe(24000);

    await dueToday();
    await atMidnight();
    expect((await savedPay(db.carlo)).basicPay).toBe(26000);
    expect(console.log).toHaveBeenCalledWith(
      "Pay sync (00:00): 1 saved basic pay(s) brought in line with the pay history.",
    );
  });

  it("a run that fails is reported and never throws; the next run still works", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "log").mockImplementation(() => {});
    const atMidnight = await started();
    await dueToday();

    BasicPayChange.find.mockImplementationOnce(() => {
      throw new Error("the database blinked");
    });
    await expect(atMidnight()).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(
      "Pay sync (00:00) failed:",
      expect.any(Error),
    );
    expect((await savedPay(db.carlo)).basicPay).toBe(24000);

    await atMidnight();
    expect((await savedPay(db.carlo)).basicPay).toBe(26000);
  });

  it("stopPayScheduler stops the job, and it can be started again", async () => {
    await started();
    const { stop } = cron.schedule.mock.results[0].value;
    stopPayScheduler();
    expect(stop).toHaveBeenCalledTimes(1);
    // Stopped twice is fine
    stopPayScheduler();
    expect(stop).toHaveBeenCalledTimes(1);
    await started();
    expect(cron.schedule).toHaveBeenCalledTimes(2);
  });
});
