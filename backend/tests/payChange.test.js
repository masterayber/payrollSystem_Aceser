// The rules of pay change requests (pay change approval, PR C1; utils/payChange.js):
// what can be sent, who approves it, the rounds, and what the final approval writes to
// the pay history. Examples A, A2, B, C and D are section 4 of the Dec 1 refresh, with
// the real payInForce and thirteenthMonth as of Dec 1, 2026. The last part checks what
// the request and the pay history records can hold, on an in-memory database. Rule and
// N numbers are the plans'. The routes are C2's (payChangeApi.test.js); the locks and
// FP1 are payChangeLocks.test.js. The Dec 7 rule change is here too: a first pay counts
// from the start date, whatever it becomes (FP-A, FP-C).
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

const PayChangeRequest = require("../models/payChangeRequest");
const BasicPayChange = require("../models/basicPayChange");
const {
  MAX_FUTURE_MONTHS,
  MAX_REASON,
  STAGES,
  STAGE_LABELS,
} = require("../config/approvals");
const { payInForce, baselineToRecord } = require("../utils/basicPayHistory");
const { manilaToday } = require("../utils/leaveCredits");
const { thirteenthMonth } = require("../utils/thirteenthMonth");
const {
  MESSAGES,
  DECLINED_REASON,
  stageInSentence,
  isPayAmount,
  addMonthsKey,
  payKind,
  percentChange,
  checkPayChangeRequest,
  stepHolders,
  buildChain,
  senderIds,
  stateFilter,
  sendRequest,
  waitingStep,
  actRefusal,
  applyApproval,
  approveRequest,
  rejectRequest,
  returnRequest,
  acceptChanges,
  resendRequest,
  declineChanges,
  cancelRequest,
  currentPay,
  payUntil,
  currentPayUpdates,
  requestView,
} = require("../utils/payChange");
const { stepActor } = require("../utils/approvers");

const TODAY = "2026-12-01";
const NOW = new Date("2026-12-01T02:00:00Z");
const id = () => new mongoose.Types.ObjectId();
const day = (key) => new Date(`${key}T00:00:00Z`);

// ---- The sample company ----

const person = (name, department, position) => ({
  userId: id(),
  name,
  department,
  position,
});
const gregorio = person("Gregorio Esguerra", "Board", "President");
const celia = person("Celia Navarro", "Board", "Vice President");
const maricel = person("Maricel Santos", "HR", "HR Head");
const angelica = person("Angelica Ramos", "HR", "HR Staff");
const arnel = person("Arnel Reyes", "Procurement", "Procurement Head");
const carlo = person("Carlo Mercado", "Procurement", "Procurement Staff");
const ramon = person("Ramon Domingo", "Operations", "Project In-Charge");
const clerk = person("Cora Clerk", "Board", "Clerk");
const PEOPLE = [
  gregorio,
  celia,
  maricel,
  angelica,
  arnel,
  carlo,
  ramon,
  clerk,
];
const DROPDOWN = {
  departments: ["HR", "Operations", "Procurement", "Marketing", "Board"],
  departmentHeads: {
    HR: maricel.userId,
    Operations: ramon.userId,
    Procurement: arnel.userId,
  },
};

// The people who sign in: the main account, an Admin, and the employees
const main = { _id: id(), role: "Super Admin" };
const rhea = { _id: id(), role: "Admin" };
const asCaller = ({ userId }) => ({ _id: userId, role: "Employee" });
const linkedTo = ({ userId }) => ({
  _id: id(),
  role: "Admin",
  linkedEmployeeId: userId,
});

const JOBS = new Map([
  [angelica, { basicPay: 22000, startDate: day("2025-09-01") }],
  [carlo, { basicPay: 24000, startDate: day("2026-08-03") }],
]);
const employeeOf = (who, { job = {}, ...extra } = {}) => ({
  userId: who.userId,
  name: who.name,
  role: "Employee",
  status: "Active",
  job: {
    department: who.department,
    position: who.position,
    basicPay: 30000,
    startDate: day("2025-01-06"),
    ...JOBS.get(who),
    ...job,
  },
  ...extra,
});
const contextFor = (who, extra = {}) => ({
  employee: employeeOf(who),
  history: [],
  dropdown: DROPDOWN,
  people: PEOPLE,
  senders: [rhea, main],
  todayKey: TODAY,
  now: NOW,
  ...extra,
});

const liza = person("Liza Fernandez", "HR", "HR Staff");
const resignedLiza = employeeOf(liza, {
  status: "Resigned",
  job: {
    basicPay: 18000,
    startDate: day("2026-06-01"),
    resignationDate: day("2026-10-16"),
  },
});
// A self sign-up with no department, still on its starting 0
const pia = person("Pia New", "", "");
const signUp = employeeOf(pia, {
  job: { basicPay: 0, payNotSet: true, startDate: day("2026-11-16") },
});

const change = (amount, effectiveFrom, extra = {}) => ({
  amount,
  effectiveFrom,
  reason: "Yearly review",
  ...extra,
});
const EXAMPLE_A = change(24000, "2026-10-11");

// A request as it stands after being sent
const sent = (context, body = EXAMPLE_A, sender = rhea) => {
  const result = sendRequest(sender, body, context);
  expect(result.error).toBeUndefined();
  return { _id: id(), ...result.fields };
};
// The request after an action that must have passed
const after = (request, result) => {
  expect(result.error).toBeUndefined();
  return { ...request, ...result.fields };
};
const approve = (request, who, context) =>
  after(request, approveRequest(request, asCaller(who), {}, context));
// Approved by the HR head and the Vice President: waiting for the President
const toPresident = (request, context) =>
  approve(approve(request, maricel, context), celia, context);
const roundOf = (request) => request.rounds[request.rounds.length - 1];
const stepsOf = (request) =>
  roundOf(request).chain.map(({ stage, status }) => [stage, status]);
// How the last approval leaves the pay history, as C2 will save it: the Baseline only as
// a new record, the approved pay over a record on its own day
const saveRecords = (history, records) => {
  const saved = [...history];
  for (const { effectiveFrom, ...record } of records) {
    const at = saved.findIndex(
      (entry) => entry.effectiveFrom.getTime() === day(effectiveFrom).getTime(),
    );
    const entry = { ...record, effectiveFrom: day(effectiveFrom) };
    if (at === -1) saved.push(entry);
    else {
      expect(record.source).not.toBe("Baseline");
      saved[at] = entry;
    }
  }
  return saved;
};
const record = (amount, key, extra = {}) => ({
  amount,
  effectiveFrom: day(key),
  ...extra,
});
const daysBetween = (from, to) => {
  const days = [];
  for (let at = day(from); at <= day(to); at.setUTCDate(at.getUTCDate() + 1)) {
    days.push(at.toISOString().slice(0, 10));
  }
  return days;
};
const total2026 = (employee, history, job = {}) =>
  thirteenthMonth(
    { ...employee.job, ...job },
    { year: 2026, todayKey: TODAY, status: employee.status, history },
  ).total;

const refusal = (status, error) => ({ status, error });

// ---- Sending ----

describe("the limits and the labels", () => {
  it("6 months, 500 characters, and the main account's step is never called Super Admin (decided g)", () => {
    expect([MAX_FUTURE_MONTHS, MAX_REASON]).toEqual([6, 500]);
    expect(STAGE_LABELS).toEqual({
      Approver: "Approver",
      Head: "Department head",
      HrHead: "HR head",
      VicePresident: "Vice President",
      President: "President",
      SuperAdmin: "Main account",
    });
    expect(Object.values(STAGES).map(stageInSentence)).toEqual([
      "approver",
      "department head",
      "HR head",
      "Vice President",
      "President",
      "main account",
    ]);
  });

  it('no message says "her", "his" or "Super Admin" (decided g and i)', () => {
    const texts = Object.values(MESSAGES).map((message) =>
      typeof message === "function" ? message("Head", "a name") : message,
    );
    expect(texts.join("\n")).not.toMatch(/\b(her|his|him|she|he)\b|Super Admin/i);
  });
});

describe("the amount (rule 7, N12)", () => {
  it.each([0.01, 1.15, 4.35, 1.1, 22000, 70000.35, 1234567.89])(
    "%p is a pay",
    (amount) => {
      expect(isPayAmount(amount)).toBe(true);
    },
  );

  it("takes every amount to the centavo, whatever floating point makes of it", () => {
    const bad = [];
    for (let centavos = 1; centavos <= 200000; centavos += 1) {
      if (!isPayAmount(centavos / 100)) bad.push(centavos / 100);
    }
    for (let centavos = 9999900; centavos <= 10000100; centavos += 1) {
      if (!isPayAmount(centavos / 100)) bad.push(centavos / 100);
    }
    expect(bad).toEqual([]);
  });

  it.each([
    0,
    -0,
    -1,
    0.001,
    0.004,
    22000.005,
    0.1 + 0.2,
    NaN,
    Infinity,
    1e300,
    Number.MAX_SAFE_INTEGER,
    "22000",
    null,
    undefined,
  ])("%p is not", (amount) => {
    expect(isPayAmount(amount)).toBe(false);
  });

  it("is read from a number or from the digits typed in a box", () => {
    const context = contextFor(angelica);
    for (const typed of [24000.5, "24000.5", " 24000.50 "]) {
      expect(
        checkPayChangeRequest(change(typed, "2026-10-11"), context).amount,
      ).toBe(24000.5);
    }
  });

  it.each([
    [0],
    ["0"],
    ["0.00"],
    [-5],
    ["-5"],
    ["24,000"],
    ["1e5"],
    ["24000.005"],
    [24000.005],
    ["abc"],
    [""],
    [null],
    [undefined],
    [true],
    [[24000]],
    [{ _id: 24000 }],
  ])("refuses %p for a change and for a first pay, never rounding it", (amount) => {
    for (const context of [
      contextFor(angelica),
      contextFor(pia, { employee: signUp }),
    ]) {
      expect(checkPayChangeRequest({ amount, reason: "x" }, context)).toEqual(
        refusal(400, MESSAGES.amount),
      );
    }
  });
});

describe("who can have a request (rule 6)", () => {
  const check = (extra) =>
    checkPayChangeRequest(
      EXAMPLE_A,
      contextFor(angelica, { employee: employeeOf(angelica, extra) }),
    );

  it("an Active or a Resigned employee", () => {
    expect(check({}).error).toBeUndefined();
    expect(
      checkPayChangeRequest(
        change(19200, "2026-10-12"),
        contextFor(liza, { employee: resignedLiza }),
      ).error,
    ).toBeUndefined();
  });

  it("not a missing or an admin account, answered the same", () => {
    const notFound = refusal(404, "Employee not found.");
    expect(check({ role: "Admin" })).toEqual(notFound);
    expect(check({ role: "Super Admin" })).toEqual(notFound);
    expect(
      checkPayChangeRequest(EXAMPLE_A, contextFor(angelica, { employee: null })),
    ).toEqual(notFound);
  });

  it("not a Pending or an Inactive one, nor one with a date missing", () => {
    for (const status of ["Pending", "Inactive"]) {
      expect(check({ status })).toEqual(refusal(400, MESSAGES.notPayable));
    }
    expect(check({ job: { startDate: null } })).toEqual(
      refusal(400, MESSAGES.noStartDate),
    );
    expect(check({ status: "Resigned" })).toEqual(
      refusal(400, MESSAGES.noLastDay),
    );
  });
});

describe("the effectivity date (rule 8)", () => {
  const check = (effectiveFrom, extra = {}) =>
    checkPayChangeRequest(
      change(26000, effectiveFrom),
      contextFor(angelica, extra),
    );

  it.each([
    ["2026-11-05", "2027-05-05"],
    ["2026-12-01", "2027-06-01"],
    ["2026-08-29", "2027-02-28"],
    ["2026-08-31", "2027-02-28"],
    ["2027-08-29", "2028-02-29"],
    ["2027-08-31", "2028-02-29"],
    ["2026-10-31", "2027-04-30"],
    ["2026-07-31", "2027-01-31"],
    ["2026-06-30", "2026-12-30"],
  ])("6 months from %s is %s: that day passes, the next doesn't", (todayKey, latest) => {
    expect(addMonthsKey(todayKey, 6)).toBe(latest);
    expect(check(latest, { todayKey }).effectiveFrom).toBe(latest);
    const [, next] = daysBetween(latest, "2099-12-31").slice(0, 2);
    expect(check(next, { todayKey })).toMatchObject({ status: 400 });
  });

  it("names the limit in the message", () => {
    expect(check("2027-05-06", { todayKey: "2026-11-05" })).toEqual(
      refusal(
        400,
        "The effectivity date can't be more than 6 months from today (May 5, 2027).",
      ),
    );
  });

  it("counts from today in Manila: the limit moves at 16:00 UTC", () => {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
    try {
      jest.setSystemTime(new Date("2026-12-04T15:59:59.999Z"));
      expect(manilaToday()).toBe("2026-12-04");
      expect(check("2027-06-05", { todayKey: manilaToday() }).status).toBe(400);
      jest.setSystemTime(new Date("2026-12-04T16:00:00Z"));
      expect(manilaToday()).toBe("2026-12-05");
      expect(
        check("2027-06-05", { todayKey: manilaToday() }).error,
      ).toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });

  it("starts on the start date, not the day before", () => {
    expect(check("2025-09-01").effectiveFrom).toBe("2025-09-01");
    expect(check("2025-08-31")).toEqual(
      refusal(
        400,
        "The effectivity date can't be before the start date (September 1, 2025).",
      ),
    );
  });

  it("example C: ends on a resigned employee's last working day (Oct 16, not Oct 17)", () => {
    const context = contextFor(liza, { employee: resignedLiza });
    const on = (key) => checkPayChangeRequest(change(19200, key), context);
    expect(on("2026-10-16").effectiveFrom).toBe("2026-10-16");
    expect(on("2026-10-17")).toEqual(
      refusal(
        400,
        "The effectivity date can't be after the last working day (October 16, 2026).",
      ),
    );
  });

  it("ignores a last working day left on an Active account", () => {
    const employee = employeeOf(angelica, {
      job: { resignationDate: day("2026-10-01") },
    });
    expect(check("2026-10-11", { employee }).error).toBeUndefined();
  });

  it.each([
    "2026-02-30",
    "2026-13-01",
    "2025-02-29",
    "2026-1-5",
    "10/11/2026",
    "2026-10-11T00:00:00Z",
    " 2026-10-11",
    "soon",
    "",
    null,
    undefined,
    20261011,
    new Date("2026-10-11T00:00:00Z"),
    ["2026-10-11"],
  ])("refuses %p as a date", (effectiveFrom) => {
    expect(check(effectiveFrom)).toEqual(refusal(400, MESSAGES.date));
  });
});

describe("nothing changed, the reason and the warnings (rules 7, 8, 11 and 12)", () => {
  const check = (body, extra = {}) =>
    checkPayChangeRequest(body, contextFor(angelica, extra));

  it("compares with the pay in force on the date, not with the saved pay", () => {
    const same = refusal(400, MESSAGES.nothingChanges);
    expect(check(change(22000, "2026-10-11"))).toEqual(same);

    const history = [
      record(20000, "2025-09-01"),
      record(22000, "2026-06-01"),
    ];
    expect(check(change(20000, "2026-05-31"), { history })).toEqual(same);
    expect(check(change(22000, "2026-05-31"), { history })).toMatchObject({
      amount: 22000,
      previousAmount: 20000,
    });
    expect(check(change(22000, "2026-06-01"), { history })).toEqual(same);
    expect(check(change(20000, "2026-06-01"), { history })).toMatchObject({
      previousAmount: 22000,
    });
  });

  it("needs a reason, trimmed, of up to 500 characters", () => {
    for (const reason of [undefined, null, "", "   ", 5, "x".repeat(501)]) {
      expect(check(change(24000, "2026-10-11", { reason }))).toEqual(
        refusal(400, MESSAGES.reason),
      );
    }
    const reason = "x".repeat(500);
    expect(
      check(change(24000, "2026-10-11", { reason: ` ${reason} ` })).reason,
    ).toBe(reason);
  });

  it.each([
    [33000, []],
    [33000.01, ["The change is more than 50%."]],
    [11000, []],
    [10999.99, ["The change is more than 50%."]],
  ])("from 22,000 to %p warns: %p (above 50%%, either way)", (amount, warnings) => {
    expect(check(change(amount, "2026-10-11")).warnings).toEqual(warnings);
  });

  it("warns about an earlier year, and only then", () => {
    expect(check(change(24000, "2025-12-31")).warnings).toEqual([
      "The effectivity date is in an earlier year (2025).",
    ]);
    for (const key of ["2026-01-01", "2027-01-01"]) {
      expect(check(change(24000, key)).warnings).toEqual([]);
    }
  });

  it("no percentage and no 50% warning when the old pay is 0 or none (decided n)", () => {
    expect(percentChange(22000, 24000)).toBe(9.09);
    expect(percentChange(22000, 11000)).toBe(-50);
    expect(percentChange(0, 24000)).toBeNull();
    expect(percentChange(null, 24000)).toBeNull();

    const employee = employeeOf(angelica, { job: { basicPay: 0 } });
    expect(check(EXAMPLE_A, { employee })).toMatchObject({
      kind: "Change",
      previousAmount: 0,
      warnings: [],
    });
  });
});

describe("a first pay (rule 12, decided d)", () => {
  const context = contextFor(pia, { employee: signUp });
  const check = (body, extra = {}) =>
    checkPayChangeRequest({ amount: 20000, reason: "Hired", ...body }, {
      ...context,
      ...extra,
    });

  it.each([
    [{ basicPay: 0, payNotSet: true }, "First"],
    [{ basicPay: 22000, payNotSet: true }, "First"],
    [{ basicPay: null }, "First"],
    [{}, "First"],
    [undefined, "First"],
    [{ basicPay: 22000 }, "Change"],
    [{ basicPay: 22000, payNotSet: false }, "Change"],
    [{ basicPay: 0, payNotSet: false }, "Change"],
  ])("the pay of %p makes it a %s", (job, kind) => {
    expect(payKind(job)).toBe(kind);
  });

  it("is dated the start date, with no old amount and no 50% warning", () => {
    const expected = {
      kind: "First",
      amount: 20000,
      effectiveFrom: "2026-11-16",
      previousAmount: null,
      reason: "Hired",
      warnings: [],
    };
    for (const effectiveFrom of [undefined, null, "", "2026-11-16"]) {
      expect(check({ effectiveFrom })).toEqual(expected);
    }
  });

  it("can't be dated another day, earlier or later", () => {
    for (const effectiveFrom of ["2026-11-15", "2026-11-17", "2026-12-01"]) {
      expect(check({ effectiveFrom })).toEqual(
        refusal(
          400,
          "A first pay takes effect on the start date (November 16, 2026).",
        ),
      );
    }
    expect(check({ effectiveFrom: "2026-11-31" })).toEqual(
      refusal(400, MESSAGES.date),
    );
  });

  it("still keeps within 6 months and before the last working day", () => {
    const far = { ...signUp, job: { ...signUp.job, startDate: "2027-06-02" } };
    expect(check({}, { employee: far }).error).toMatch(/6 months from today/);
    const gone = {
      ...signUp,
      status: "Resigned",
      job: { ...signUp.job, resignationDate: day("2026-11-13") },
    };
    expect(check({}, { employee: gone }).error).toMatch(/last working day/);
  });

  it("is refused for someone with earlier pay records (a cleared pay): it would rewrite them", () => {
    for (const key of ["2026-11-01", "2026-11-16", "2026-11-20"]) {
      expect(check({}, { history: [record(18000, key)] })).toEqual(
        refusal(
          409,
          "Pia New has no basic pay but has earlier pay records, so a first pay can't be used.",
        ),
      );
    }
  });
});

// ---- The chain ----

const step = (stage, status, skipReason) => ({
  stage,
  status,
  ...(skipReason ? { skipReason } : {}),
});

describe("the chain (PC1 to PC3; approvers plan 2.7, pay column)", () => {
  const { HR_HEAD, VICE_PRESIDENT, PRESIDENT, SUPER_ADMIN } = STAGES;
  const threeSteps = {
    chain: [
      step(HR_HEAD, "Pending"),
      step(VICE_PRESIDENT, "Waiting"),
      step(PRESIDENT, "Waiting"),
    ],
    step: 1,
  };
  const ownPay = {
    chain: [
      step(HR_HEAD, "Skipped", "own pay"),
      step(VICE_PRESIDENT, "Pending"),
      step(PRESIDENT, "Waiting"),
    ],
    step: 2,
  };
  const presidentAlone = { chain: [step(PRESIDENT, "Pending")], step: 1 };
  const noHrHead = refusal(
    409,
    "No one can approve this change: the HR department has no head.",
  );

  it.each([
    ["the President (C1, decision 14 open)", gregorio, { chain: [step(SUPER_ADMIN, "Pending")], step: 1 }],
    ["the Vice President (C1, decision 14 open)", celia, presidentAlone],
    ["the HR head: her own step is skipped (example 10)", maricel, ownPay],
    ["an HR employee (example 3)", angelica, threeSteps],
    ["a department head (example 9)", ramon, threeSteps],
    ["a probationary employee (example 12)", carlo, threeSteps],
    ["anyone else in the Board (decided d)", clerk, threeSteps],
    ["someone with no department", pia, threeSteps],
  ])("PC1: %s", (_, who, built) => {
    expect(buildChain(contextFor(who))).toEqual(built);
  });

  it("PC1: a resigned employee's goes the same three steps (example 13)", () => {
    const context = contextFor(liza, { employee: resignedLiza });
    expect(buildChain(context)).toEqual(threeSteps);
  });

  it("PC2: the department head and the employee's approver hold no pay step", () => {
    const context = contextFor(carlo);
    expect(stepHolders(STAGES.HEAD, context)).toEqual([]);
    expect(stepHolders(STAGES.APPROVER, context)).toEqual([]);
    expect(stepHolders(HR_HEAD, context)).toEqual([maricel]);
    expect(stepHolders(VICE_PRESIDENT, context)).toEqual([celia]);
    expect(stepHolders(PRESIDENT, context)).toEqual([gregorio]);
    expect(stepHolders(SUPER_ADMIN, context)).toEqual([]);
  });

  it("PC3: refused while HR has no head, however that comes about", () => {
    const moved = PEOPLE.map((one) =>
      one === maricel ? { ...maricel, department: "Operations" } : one,
    );
    for (const changes of [
      { dropdown: { ...DROPDOWN, departmentHeads: {} } },
      { dropdown: { departments: DROPDOWN.departments } },
      // HR no longer on the list
      { dropdown: { ...DROPDOWN, departments: ["Operations", "Board"] } },
      // The head resigned, or moved out of HR
      { people: PEOPLE.filter((one) => one !== maricel) },
      { people: moved },
    ]) {
      for (const who of [angelica, carlo, ramon, clerk, pia]) {
        expect(buildChain(contextFor(who, changes))).toEqual(noHrHead);
      }
      // The Vice President's and the President's own don't need one
      for (const who of [celia, gregorio]) {
        expect(buildChain(contextFor(who, changes)).error).toBeUndefined();
      }
    }
  });

  it("finds the HR head however the list and the people spell HR", () => {
    const listed = {
      departments: ["Operations", " hr", "Board"],
      departmentHeads: { " hr": maricel.userId },
    };
    const respelled = { ...maricel, department: "HR " };
    const people = PEOPLE.map((one) => (one === maricel ? respelled : one));
    const context = contextFor(carlo, { dropdown: listed, people });
    expect(stepHolders(HR_HEAD, context)).toEqual([respelled]);
    expect(buildChain(context)).toEqual(threeSteps);
    for (const department of ["   ", " BOARD "]) {
      const who = person("Rita Resp", department, "Staff");
      expect(buildChain(contextFor(who))).toEqual(threeSteps);
    }
  });

  it("BD1: Admin is an ordinary department, whoever heads it", () => {
    const lorna = person("Lorna Cruz", "Admin", "Admin Assistant");
    const ana = person("Ana Admin", "Admin", "Admin Staff");
    const people = [...PEOPLE, lorna, ana];
    const dropdown = {
      ...DROPDOWN,
      departments: [...DROPDOWN.departments, "Admin"],
      departmentHeads: { ...DROPDOWN.departmentHeads, Admin: lorna.userId },
    };
    expect(buildChain(contextFor(ana, { people, dropdown }))).toEqual(
      threeSteps,
    );
    expect(buildChain(contextFor(ana, { people }))).toEqual(threeSteps);
  });

  it("the title counts before the department, wherever the person works", () => {
    const vp = { ...celia, department: "HR" };
    const people = PEOPLE.map((one) => (one === celia ? vp : one));
    expect(buildChain(contextFor(vp, { people }))).toEqual(presidentAlone);
  });

  it("a resigned former Vice President is not the Vice President", () => {
    const former = person("Fe Former", "HR", "Vice President");
    expect(buildChain(contextFor(former))).toEqual(threeSteps);
  });

  it("rule 10: refused when a step that can't be skipped has nobody", () => {
    const noVp = PEOPLE.filter((one) => one !== celia);
    const noPresident = PEOPLE.filter((one) => one !== gregorio);
    for (const who of [angelica, maricel, clerk, pia]) {
      expect(buildChain(contextFor(who, { people: noVp }))).toEqual(
        refusal(
          409,
          "No one can approve this change: there is no Vice President.",
        ),
      );
    }
    for (const who of [celia, clerk, angelica, maricel]) {
      expect(buildChain(contextFor(who, { people: noPresident }))).toEqual(
        refusal(409, "No one can approve this change: there is no President."),
      );
    }
    // Only the steps of this chain matter
    expect(
      buildChain(contextFor(gregorio, { people: noVp })).error,
    ).toBeUndefined();
  });

  describe("two Vice Presidents or two Presidents: never picks one", () => {
    const secondVp = person("Nina Lopez", "HR", " vice PRESIDENT ");
    const secondPresident = person("Sam Second", "Board", "president");
    const tooMany = (title, names) =>
      refusal(
        409,
        `This change can't go through approval: more than one person is the ${title} (${names}). Correct their positions first.`,
      );

    it("refuses a chain that needs the doubled title, and only that", () => {
      const twoVps = [...PEOPLE, secondVp];
      for (const people of [twoVps, [...twoVps].reverse()]) {
        for (const who of [angelica, maricel, clerk, pia]) {
          expect(buildChain(contextFor(who, { people })).error).toMatch(
            /more than one person is the Vice President/,
          );
        }
        expect(
          buildChain(contextFor(gregorio, { people })).error,
        ).toBeUndefined();
      }
      expect(
        buildChain(contextFor(angelica, { people: twoVps })),
      ).toEqual(tooMany("Vice President", "Celia Navarro, Nina Lopez"));

      const twoPresidents = [...PEOPLE, secondPresident];
      for (const who of [celia, clerk, angelica]) {
        expect(buildChain(contextFor(who, { people: twoPresidents }))).toEqual(
          tooMany("President", "Gregorio Esguerra, Sam Second"),
        );
      }
    });

    it("refuses the change of either of the two", () => {
      for (const who of [celia, secondVp]) {
        expect(
          buildChain(contextFor(who, { people: [...PEOPLE, secondVp] })).error,
        ).toMatch(/more than one person is the Vice President/);
      }
      for (const who of [gregorio, secondPresident]) {
        expect(
          buildChain(
            contextFor(who, { people: [...PEOPLE, secondPresident] }),
          ).error,
        ).toMatch(/more than one person is the President/);
      }
    });

    it("a second one made after the send stops both from deciding", () => {
      const context = contextFor(angelica);
      const request = approve(sent(context), maricel, context);
      const now = { ...context, people: [...PEOPLE, secondVp] };
      for (const who of [celia, secondVp]) {
        for (const act of [approveRequest, rejectRequest, returnRequest]) {
          expect(
            act(
              request,
              asCaller(who),
              { reason: "No", note: "No", amount: 1 },
              now,
            ),
          ).toEqual(tooMany("Vice President", "Celia Navarro, Nina Lopez"));
        }
      }
      // Corrected: it goes on
      expect(actRefusal(request, asCaller(celia), context)).toBeNull();
    });

    it("the same at the President's step", () => {
      const context = contextFor(angelica);
      const request = approve(
        approve(sent(context), maricel, context),
        celia,
        context,
      );
      const now = { ...context, people: [...PEOPLE, secondPresident] };
      expect(actRefusal(request, asCaller(gregorio), now)).toEqual(
        tooMany("President", "Gregorio Esguerra, Sam Second"),
      );
      expect(actRefusal(request, asCaller(gregorio), context)).toBeNull();
    });
  });
});

// ---- Sending a request ----

describe("sendRequest", () => {
  it("gives the whole record: pending, open, with round 1 and its chain", () => {
    const context = contextFor(angelica);
    const result = sendRequest(rhea, EXAMPLE_A, context);
    const figures = {
      amount: 24000,
      effectiveFrom: day("2026-10-11"),
      reason: "Yearly review",
    };
    expect(result).toEqual({
      fields: {
        userId: angelica.userId,
        kind: "Change",
        ...figures,
        previousAmount: 22000,
        status: "Pending",
        open: true,
        step: 1,
        rounds: [
          {
            number: 1,
            ...figures,
            startedBy: rhea._id,
            startedAt: NOW,
            chain: [
              step("HrHead", "Pending"),
              step("VicePresident", "Waiting"),
              step("President", "Waiting"),
            ],
            outcome: null,
          },
        ],
        requestedBy: rhea._id,
        requestedAt: NOW,
      },
      warnings: [],
    });
  });

  it("PC1: a first pay of a sign-up with no department takes the three steps too", () => {
    const context = contextFor(pia, { employee: signUp });
    const request = sent(context, { amount: 20000, reason: "Hired" });
    expect(request).toMatchObject({
      kind: "First",
      previousAmount: null,
      effectiveFrom: day("2026-11-16"),
    });
    expect(stepsOf(request)).toEqual([
      ["HrHead", "Pending"],
      ["VicePresident", "Waiting"],
      ["President", "Waiting"],
    ]);
  });

  it("PC3: refused, and nothing to save, while HR has no head", () => {
    const dropdown = { ...DROPDOWN, departmentHeads: {} };
    expect(sendRequest(rhea, EXAMPLE_A, contextFor(angelica, { dropdown }))).toEqual(
      refusal(409, "No one can approve this change: the HR department has no head."),
    );
  });

  it("rule 9: refused while another request is open", () => {
    const context = contextFor(angelica, { hasOpenRequest: true });
    expect(sendRequest(rhea, EXAMPLE_A, context)).toEqual(
      refusal(
        409,
        "A pay change for Angelica Ramos is already open. Cancel it first.",
      ),
    );
  });

  it("refuses what the checks and the chain refuse", () => {
    const context = contextFor(angelica);
    expect(sendRequest(rhea, change(0, "2026-10-11"), context)).toEqual(
      refusal(400, MESSAGES.amount),
    );
    expect(sendRequest(rhea, undefined, context)).toEqual(
      refusal(400, MESSAGES.amount),
    );
    const people = PEOPLE.filter((one) => one !== celia);
    expect(
      sendRequest(rhea, EXAMPLE_A, { ...context, people }).error,
    ).toMatch(/there is no Vice President/);
  });

  it("N4: refuses an Admin whose linked employee holds any step, and nobody else", () => {
    const refused = refusal(403, MESSAGES.senderApproves);
    const send = (who, sender) =>
      sendRequest(
        sender,
        change(40000, "2026-10-11"),
        contextFor(who),
      );
    for (const [who, holder] of [
      [angelica, maricel],
      [angelica, celia],
      [angelica, gregorio],
      [carlo, maricel],
      [clerk, maricel],
      [maricel, celia],
      [maricel, gregorio],
      [celia, gregorio],
    ]) {
      expect(send(who, linkedTo(holder))).toEqual(refused);
    }
    // PC2: the department head holds no pay step
    for (const [who, other] of [
      [carlo, arnel],
      [angelica, arnel],
      [maricel, arnel],
      [gregorio, celia],
    ]) {
      expect(send(who, linkedTo(other)).error).toBeUndefined();
    }
    for (const sender of [rhea, main]) {
      expect(send(angelica, sender).error).toBeUndefined();
    }
  });

  it("N4 (decision 11): while she is the HR head, her Admin account sends nobody's pay change", () => {
    for (const who of [angelica, carlo, ramon, clerk, pia, liza]) {
      expect(
        sendRequest(
          linkedTo(maricel),
          change(40000, "2026-10-11"),
          contextFor(who),
        ),
      ).toEqual(refusal(403, MESSAGES.senderApproves));
    }
  });

  it("N4: her own skipped step has no holder to clash with (N3 refuses her own at the route)", () => {
    const context = contextFor(maricel);
    expect(
      sendRequest(linkedTo(maricel), EXAMPLE_A, context).error,
    ).toBeUndefined();
  });
});

// ---- Deciding ----

describe("who may decide (rule 13)", () => {
  const context = contextFor(angelica);
  const waitingFor = (stage) =>
    refusal(403, `This pay change is waiting for the ${stage}.`);

  it("only the holder of the waiting step; the main account and Admins don't decide it", () => {
    const request = sent(context);
    expect(actRefusal(request, asCaller(maricel), context)).toBeNull();
    for (const caller of [
      asCaller(celia),
      asCaller(gregorio),
      asCaller(arnel),
      rhea,
      main,
      linkedTo(maricel),
    ]) {
      expect(actRefusal(request, caller, context)).toEqual(
        waitingFor("HR head"),
      );
    }

    const atVp = approve(request, maricel, context);
    expect(actRefusal(atVp, asCaller(celia), context)).toBeNull();
    for (const caller of [asCaller(maricel), asCaller(gregorio), main, rhea]) {
      expect(actRefusal(atVp, caller, context)).toEqual(
        waitingFor("Vice President"),
      );
    }

    const atPresident = approve(atVp, celia, context);
    expect(actRefusal(atPresident, asCaller(gregorio), context)).toBeNull();
    for (const caller of [asCaller(maricel), asCaller(celia), main, rhea]) {
      expect(actRefusal(atPresident, caller, context)).toEqual(
        waitingFor("President"),
      );
    }
  });

  it("PC2: the department head decides no step of their employee's change", () => {
    const ofCarlo = contextFor(carlo);
    const request = sent(ofCarlo, change(26000, "2026-12-21"));
    for (const at of [
      request,
      approve(request, maricel, ofCarlo),
      approve(approve(request, maricel, ofCarlo), celia, ofCarlo),
    ]) {
      expect(actRefusal(at, asCaller(arnel), ofCarlo).status).toBe(403);
    }
  });

  it("PC5: one person holding two steps decides each in turn", () => {
    // Maricel is made the Vice President as well (only one: Celia's position changed)
    const both = { ...maricel, position: "Vice President" };
    const people = [
      ...PEOPLE.filter((one) => one !== maricel && one !== celia),
      both,
      { ...celia, position: "Adviser" },
    ];
    const now = contextFor(angelica, { people });
    const request = sent(now);
    const first = approve(request, both, now);
    expect(first.step).toBe(2);
    expect(stepsOf(first)).toEqual([
      ["HrHead", "Approved"],
      ["VicePresident", "Pending"],
      ["President", "Waiting"],
    ]);
    const second = approve(first, both, now);
    expect(second.step).toBe(3);
    expect(roundOf(second).chain.slice(0, 2)).toEqual([
      expect.objectContaining({ status: "Approved", decidedBy: both.userId }),
      expect.objectContaining({ status: "Approved", decidedBy: both.userId }),
    ]);
    expect(approve(second, gregorio, now).status).toBe("Approved");
  });

  it("the Vice President's change waits for the President, the President's for the main account", () => {
    const ofVp = contextFor(celia);
    const vpRequest = sent(ofVp);
    expect(actRefusal(vpRequest, asCaller(gregorio), ofVp)).toBeNull();
    expect(actRefusal(vpRequest, main, ofVp)).toEqual(waitingFor("President"));

    const ofPresident = contextFor(gregorio);
    const topRequest = sent(ofPresident);
    expect(actRefusal(topRequest, main, ofPresident)).toBeNull();
    for (const caller of [asCaller(celia), rhea]) {
      expect(actRefusal(topRequest, caller, ofPresident)).toEqual(
        waitingFor("main account"),
      );
    }
  });

  it("nobody decides their own pay, in any step or round", () => {
    const own = refusal(
      403,
      "You can't approve a change to your own basic pay.",
    );
    for (const who of [angelica, maricel, celia, gregorio]) {
      const theirs = contextFor(who);
      const request = sent(theirs, change(40000, "2026-10-11"));
      for (const act of [approveRequest, rejectRequest, returnRequest]) {
        expect(
          act(
            request,
            asCaller(who),
            { reason: "x", note: "x", amount: 50000 },
            theirs,
          ),
        ).toEqual(own);
      }
    }

    // Round 2, with the employee since made the Vice President
    const returned = after(
      sent(context),
      returnRequest(
        sent(context),
        asCaller(maricel),
        { amount: 23500, note: "Less" },
        context,
      ),
    );
    const round2 = approve(
      after(returned, acceptChanges(returned, rhea, context)),
      maricel,
      context,
    );
    const people = [
      ...PEOPLE.filter((one) => one !== celia && one !== angelica),
      { ...angelica, position: "Vice President" },
    ];
    expect(round2.rounds).toHaveLength(2);
    expect(
      approveRequest(round2, asCaller(angelica), {}, { ...context, people }),
    ).toEqual(own);
  });

  it("the employee an Admin is linked to can't decide what that Admin sent, though linked or made head later", () => {
    const x = { _id: id(), role: "Admin" };
    const request = sent(context, EXAMPLE_A, x);
    expect(senderIds(request)).toEqual([String(x._id)]);
    const linked = { ...x, linkedEmployeeId: maricel.userId };
    const now = { ...context, senders: [linked] };
    for (const act of [approveRequest, rejectRequest, returnRequest]) {
      expect(
        act(
          request,
          asCaller(maricel),
          { reason: "x", note: "x", amount: 23000 },
          now,
        ),
      ).toEqual(refusal(403, MESSAGES.approverSent));
    }
    // A new head takes over and can
    const dropdown = {
      ...DROPDOWN,
      departmentHeads: { HR: liza.userId },
    };
    const people = [...PEOPLE, liza];
    expect(
      actRefusal(request, asCaller(liza), { ...now, dropdown, people }),
    ).toBeNull();
  });

  it("counts everyone who sent any round as a sender", () => {
    const x = { _id: id(), role: "Admin", linkedEmployeeId: celia.userId };
    const first = sent(context, EXAMPLE_A, { ...x, linkedEmployeeId: null });
    const returned = after(
      first,
      returnRequest(
        first,
        asCaller(maricel),
        { amount: 23500, note: "Less" },
        { ...context, senders: [{ ...x, linkedEmployeeId: null }] },
      ),
    );
    const round2 = after(returned, acceptChanges(returned, rhea, context));
    expect(senderIds(round2)).toEqual([String(x._id), String(rhea._id)]);
    const atVp = approve(round2, maricel, context);
    expect(
      actRefusal(atVp, asCaller(celia), { ...context, senders: [x, rhea] }),
    ).toEqual(refusal(403, MESSAGES.approverSent));
  });

  it("fails rather than skip that check when the senders weren't loaded", () => {
    expect(() =>
      actRefusal(sent(context), asCaller(maricel), {
        ...context,
        senders: undefined,
      }),
    ).toThrow();
  });

  it("a request that isn't waiting for an approver: 409 with what happened", () => {
    const request = sent(context);
    for (const [status, message] of [
      ["Approved", "This pay change was already approved."],
      ["Rejected", "This pay change was already rejected."],
      ["Cancelled", "This pay change was already cancelled."],
      ["Returned", "This step was already decided."],
    ]) {
      const closed = { ...request, status };
      expect(waitingStep(closed, context)).toBeNull();
      for (const act of [approveRequest, rejectRequest, returnRequest]) {
        expect(
          act(closed, asCaller(maricel), { reason: "x", note: "x" }, context),
        ).toEqual(refusal(409, message));
      }
    }
  });
});

describe("the HR head step while a round runs (PC4)", () => {
  const context = contextFor(angelica);
  const waitsForHrHead = refusal(
    403,
    "This pay change is waiting for the HR head.",
  );

  it("a replaced HR head's waiting requests move to the new one", () => {
    const request = sent(context);
    const dropdown = {
      ...DROPDOWN,
      departmentHeads: { HR: liza.userId },
    };
    const now = { ...context, dropdown, people: [...PEOPLE, liza] };
    expect(waitingStep(request, now)).toEqual({
      step: 1,
      stage: "HrHead",
      holders: [liza],
      fields: null,
    });
    expect(actRefusal(request, asCaller(liza), now)).toBeNull();
    expect(actRefusal(request, asCaller(maricel), now).status).toBe(403);
    // Nothing on the request names a holder
    expect(JSON.stringify(request)).not.toContain(String(maricel.userId));
  });

  it.each([
    ["resigned", { people: PEOPLE.filter((one) => one !== maricel) }],
    ["was removed", { dropdown: { ...DROPDOWN, departmentHeads: {} } }],
  ])("waits, and nobody decides it, while the HR head %s", (_, changes) => {
    const request = sent(context);
    const now = { ...context, ...changes };
    expect(waitingStep(request, now)).toEqual({
      step: 1,
      stage: "HrHead",
      holders: [],
      fields: null,
    });
    for (const who of [maricel, celia, gregorio, arnel]) {
      for (const act of [approveRequest, rejectRequest, returnRequest]) {
        expect(
          act(request, asCaller(who), { reason: "x", note: "x", amount: 1 }, now),
        ).toEqual(waitsForHrHead);
      }
    }
    // A new HR head picked later decides it
    expect(actRefusal(request, asCaller(maricel), context)).toBeNull();
  });

  it("RA6 (decision 4, Dec 3 answer 5): waits while the HR head is on leave; the reliever on her leave, or her default one, takes no pay step", () => {
    const paolo = person("Paolo Garcia", "HR", "HR Staff");
    const nina = person("Nina Lopez", "HR", "HR Staff");
    // Her default reliever is Nina; her Approved leave names Paolo
    const away = { ...maricel, relieverId: nina.userId };
    const people = [
      ...PEOPLE.filter((one) => one !== maricel),
      away,
      paolo,
      nina,
    ];
    const herLeave = (relieverId) => ({
      userId: maricel.userId,
      status: "Approved",
      startDate: day("2026-11-30"),
      endDate: day("2026-12-04"),
      appliedAt: day("2026-11-20"),
      relieverId,
    });
    for (const [relieverId, reliever] of [
      [paolo.userId, paolo],
      [null, nina],
    ]) {
      const now = { ...context, people, leaves: [herLeave(relieverId)] };
      // On a filing, that reliever would act for her today
      expect(stepActor(STAGES.HR_HEAD, { userId: angelica.userId }, now)).toMatchObject({
        actor: reliever,
        relieving: true,
      });
      const request = sent(now);
      expect(waitingStep(request, now).holders).toEqual([away]);
      for (const act of [approveRequest, rejectRequest, returnRequest]) {
        expect(
          act(request, asCaller(reliever), { reason: "x", note: "x", amount: 1 }, now),
        ).toEqual(waitsForHrHead);
      }
      expect(actRefusal(request, asCaller(reliever), now)).toEqual(waitsForHrHead);
    }
  });

  it('is skipped ("own pay") when the employee became the HR head, and the Vice President decides', () => {
    const request = sent(context);
    const before = JSON.stringify(request);
    const now = {
      ...context,
      dropdown: { ...DROPDOWN, departmentHeads: { HR: angelica.userId } },
    };

    const waiting = waitingStep(request, now);
    expect(waiting).toMatchObject({
      step: 2,
      stage: "VicePresident",
      holders: [celia],
    });
    const saved = { ...request, ...waiting.fields };
    expect(roundOf(saved).chain).toEqual([
      step("HrHead", "Skipped", "own pay"),
      step("VicePresident", "Pending"),
      step("President", "Waiting"),
    ]);
    expect(saved.step).toBe(2);
    expect(waitingStep(saved, now).fields).toBeNull();

    expect(actRefusal(request, asCaller(maricel), now).status).toBe(403);
    expect(actRefusal(request, asCaller(angelica), now)).toEqual(
      refusal(403, MESSAGES.ownPay),
    );
    // Saved first or not, the decision is the same
    for (const from of [request, saved]) {
      const result = approveRequest(from, asCaller(celia), {}, now);
      expect(result.fields).toMatchObject({ step: 3 });
      expect(result.nextStage).toBe("President");
      expect(result.fields.rounds[0].chain).toEqual([
        step("HrHead", "Skipped", "own pay"),
        {
          ...step("VicePresident", "Approved"),
          decidedBy: celia.userId,
          decidedAt: NOW,
        },
        step("President", "Pending"),
      ]);
    }
    expect(JSON.stringify(request)).toBe(before);
  });

  it("a saved skip stays skipped when someone else is the HR head again", () => {
    const request = sent(context);
    const madeHead = {
      ...context,
      dropdown: { ...DROPDOWN, departmentHeads: { HR: angelica.userId } },
    };
    const saved = { ...request, ...waitingStep(request, madeHead).fields };
    expect(waitingStep(saved, context)).toMatchObject({
      step: 2,
      stage: "VicePresident",
    });
    expect(actRefusal(saved, asCaller(maricel), context).status).toBe(403);
  });

  it("the other steps are never skipped: with nobody there, nobody can decide", () => {
    const request = approve(sent(context), maricel, context);
    const people = PEOPLE.filter((one) => one !== celia);
    const now = { ...context, people };
    expect(waitingStep(request, now)).toEqual({
      step: 2,
      stage: "VicePresident",
      holders: [],
      fields: null,
    });
    for (const caller of [asCaller(maricel), asCaller(celia), main]) {
      expect(actRefusal(request, caller, now).status).toBe(403);
    }
  });
});

// Dec 7 rule change, FP-A and FP-C: a first pay counts from the employee's start date.
// Edit Employee may correct the start date at any time, with no approval: the pay
// follows it, before the final approval (the President's, as for any change) and after.
describe("a first pay follows the start date (FP-A, FP-C)", () => {
  const FIRST_PAY = { amount: 20000, reason: "Hired" };
  const context = contextFor(pia, { employee: signUp });
  const startedOn = (key, job = {}) => ({
    ...context,
    employee: { ...signUp, job: { ...signUp.job, startDate: day(key), ...job } },
  });
  // What the year gives someone who started on `key` at 20,000, with nothing on record
  const fromScratch = (key) =>
    total2026(signUp, [], {
      basicPay: 20000,
      payNotSet: false,
      startDate: day(key),
    });

  it.each([
    ["earlier", "2026-11-02"],
    ["later", "2026-11-23"],
  ])("an open request whose start date is moved %s is approved from the start date as it is then", (_, key) => {
    const request = toPresident(sent(context, FIRST_PAY), context);
    // The earlier steps saved nothing about the date
    expect(request.effectiveFrom).toEqual(day("2026-11-16"));
    const result = approveRequest(request, asCaller(gregorio), {}, startedOn(key));
    expect(result.nextStage).toBeNull();
    expect(result.records).toEqual([
      { amount: 20000, effectiveFrom: key, source: "Approved" },
    ]);
    // The request and its round are saved with the day it was approved from
    expect(result.fields).toMatchObject({
      status: "Approved",
      effectiveFrom: day(key),
    });
    expect(roundOf(result.fields)).toMatchObject({
      outcome: "Approved",
      effectiveFrom: day(key),
    });
  });

  it("a change never follows the start date: its own day is checked, and its fields keep it", () => {
    const own = contextFor(angelica);
    const request = toPresident(sent(own), own);
    const result = approveRequest(request, asCaller(gregorio), {}, {
      ...own,
      employee: employeeOf(angelica, { job: { startDate: day("2025-08-01") } }),
    });
    expect(result.fields).not.toHaveProperty("effectiveFrom");
    expect(result.records[1]).toEqual({
      amount: 24000,
      effectiveFrom: "2026-10-11",
      source: "Approved",
    });
  });

  it("the final approval still refuses a start date more than 6 months ahead", () => {
    const request = toPresident(sent(context, FIRST_PAY), context);
    expect(
      approveRequest(request, asCaller(gregorio), {}, startedOn("2027-06-02")),
    ).toEqual(
      refusal(
        400,
        "This change can't be approved: The effectivity date can't be more than 6 months from today (June 1, 2027).",
      ),
    );
  });

  it("while it is open, the request shows the start date as it is now, and the 13th month from it", () => {
    const request = sent(context, FIRST_PAY);
    expect(requestView(request, context).effectiveFrom).toBe("2026-11-16");
    const moved = startedOn("2026-11-02");
    expect(
      requestView(request, moved, { withThirteenth: true }),
    ).toMatchObject({
      effectiveFrom: "2026-11-02",
      thirteenthMonth: { year: 2026, before: null, after: 3289.14 },
    });
    expect(fromScratch("2026-11-02")).toBe(3289.14);
    // Sent for one year, started in the next: the effect is for that year
    expect(
      requestView(request, startedOn("2027-01-04"), { withThirteenth: true })
        .thirteenthMonth.year,
    ).toBe(2027);

    // An earlier step moves it on and leaves the date to the final approval
    const atVp = approve(request, maricel, moved);
    expect(atVp.effectiveFrom).toEqual(day("2026-11-16"));
    expect(requestView(atVp, moved).effectiveFrom).toBe("2026-11-02");

    // Approved, it keeps the day it was approved from, whatever the start date becomes
    const approved = approve(approve(atVp, celia, moved), gregorio, moved);
    expect(approved).toMatchObject({
      status: "Approved",
      effectiveFrom: day("2026-11-02"),
    });
    expect(requestView(approved, startedOn("2026-12-01")).effectiveFrom).toBe(
      "2026-11-02",
    );
    // A change shows its own date
    const own = contextFor(angelica);
    expect(
      requestView(sent(own), {
        ...own,
        employee: employeeOf(angelica, { job: { startDate: day("2025-08-01") } }),
      }).effectiveFrom,
    ).toBe("2026-10-11");
  });

  it("returned, then the start date corrected: accepting or resending takes the new start date", () => {
    const request = sent(context, FIRST_PAY);
    const returned = after(
      request,
      returnRequest(request, asCaller(maricel), { amount: 19000, note: "x" }, context),
    );
    expect(roundOf(returned).returned.effectiveFrom).toEqual(day("2026-11-16"));
    const now = startedOn("2026-11-09");
    expect(acceptChanges(returned, rhea, now).fields).toMatchObject({
      amount: 19000,
      effectiveFrom: day("2026-11-09"),
    });
    expect(
      resendRequest(returned, rhea, { amount: 19500 }, now).fields,
    ).toMatchObject({ amount: 19500, effectiveFrom: day("2026-11-09") });
    // A date sent by hand must still be the start date
    expect(
      resendRequest(
        returned,
        rhea,
        { amount: 19500, effectiveFrom: "2026-11-16" },
        now,
      ),
    ).toEqual(
      refusal(400, "A first pay takes effect on the start date (November 9, 2026)."),
    );
  });

  it.each([
    ["not moved", "2026-11-16"],
    ["moved earlier", "2026-11-02"],
    ["moved later", "2026-12-01"],
    ["moved months earlier", "2026-03-02"],
  ])("after the approval, start date %s: the 13th month counts from it at the first pay's amount", (_, key) => {
    // Approved from Nov 16; Edit Employee then saves another start date
    const history = [record(20000, "2026-11-16", { source: "Approved" })];
    const job = { basicPay: 20000, payNotSet: false, startDate: day(key) };
    const result = thirteenthMonth(
      { ...signUp.job, ...job },
      { year: 2026, todayKey: TODAY, status: "Active", history },
    );
    expect(result.flags).toEqual([]);
    expect(result.total).toBe(fromScratch(key));
    // No unpaid gap: every day from the start date is paid at 20,000
    const payOn = payInForce(history, 20000);
    expect(
      daysBetween(key, "2026-12-31").filter((one) => payOn(one) !== 20000),
    ).toEqual([]);
    // No day before the start date counts: the cut-offs that end before it give nothing
    const before = result.cutoffs.filter((cutoff) => cutoff.end < key);
    expect(before.length).toBeGreaterThan(0);
    expect(
      before.filter((cutoff) => cutoff.amount !== 0 || cutoff.weekdaysEmployed !== 0),
    ).toEqual([]);
  });

  it("an earlier start date gives more, a later one less", () => {
    expect(fromScratch("2026-11-02")).toBe(3289.14);
    expect(fromScratch("2026-11-02")).toBeGreaterThan(fromScratch("2026-11-16"));
    expect(fromScratch("2026-11-16")).toBeGreaterThan(fromScratch("2026-12-01"));
    expect(fromScratch("2026-03-02")).toBeGreaterThan(fromScratch("2026-11-02"));
  });

  it("a later change after a moved start date: the Baseline is the first pay, from the new start date", () => {
    // Approved from Nov 16, start date then corrected to Nov 2; a raise from Dec 1
    const history = [record(20000, "2026-11-16", { source: "Approved" })];
    const employee = {
      ...signUp,
      job: { ...signUp.job, basicPay: 20000, payNotSet: false, startDate: day("2026-11-02") },
    };
    const { records } = applyApproval({
      kind: "Change",
      amount: 22000,
      effectiveFrom: "2026-12-01",
      job: employee.job,
      history,
    });
    expect(records).toEqual([
      { amount: 20000, effectiveFrom: "2026-11-02", source: "Baseline" },
      { amount: 22000, effectiveFrom: "2026-12-01", source: "Approved" },
    ]);
    const payOn = payInForce(saveRecords(history, records), 22000);
    expect(["2026-11-02", "2026-11-15", "2026-11-16", "2026-11-30", "2026-12-01"].map(payOn)).toEqual([
      20000, 20000, 20000, 20000, 22000,
    ]);
  });
});

describe("approving (rules 14 and 17)", () => {
  const context = contextFor(angelica);

  it("the HR head's approval passes it on and writes no pay", () => {
    const request = sent(context);
    const before = JSON.stringify(request);
    const result = approveRequest(
      request,
      asCaller(maricel),
      { note: " Good work " },
      context,
    );
    expect(result).toEqual({
      fields: {
        step: 2,
        rounds: [
          {
            ...request.rounds[0],
            chain: [
              {
                ...step("HrHead", "Approved"),
                decidedBy: maricel.userId,
                decidedAt: NOW,
                note: "Good work",
              },
              step("VicePresident", "Pending"),
              step("President", "Waiting"),
            ],
          },
        ],
      },
      nextStage: "VicePresident",
      records: null,
    });
    expect(JSON.stringify(request)).toBe(before);
  });

  it("the Vice President's approval passes it on to the President", () => {
    const result = approveRequest(
      approve(sent(context), maricel, context),
      asCaller(celia),
      {},
      context,
    );
    expect(result).toMatchObject({ nextStage: "President", records: null });
    expect(result.fields.step).toBe(3);
  });

  it("the last approval, the President's, closes it and gives the records to write", () => {
    const request = toPresident(sent(context), context);
    const result = approveRequest(request, asCaller(gregorio), {}, context);
    expect(result.nextStage).toBeNull();
    expect(result.records).toEqual([
      { amount: 22000, effectiveFrom: "2025-09-01", source: "Baseline" },
      { amount: 24000, effectiveFrom: "2026-10-11", source: "Approved" },
    ]);
    expect(result.fields).toMatchObject({
      status: "Approved",
      open: false,
      step: 3,
      replacedAmount: null,
    });
    expect(result.fields).not.toHaveProperty("sentAndApprovedBySameAccount");
    expect(result.fields.rounds[0].outcome).toBe("Approved");
    expect(stepsOf(result.fields)).toEqual([
      ["HrHead", "Approved"],
      ["VicePresident", "Approved"],
      ["President", "Approved"],
    ]);
  });

  it("refuses a note that is too long or isn't text", () => {
    for (const note of ["x".repeat(501), 5]) {
      expect(
        approveRequest(sent(context), asCaller(maricel), { note }, context),
      ).toEqual(refusal(400, MESSAGES.longNote));
    }
  });

  it.each([
    ["rule 6", { status: "Inactive" }, {}, MESSAGES.notPayable],
    ["rule 6", { job: { startDate: null } }, {}, MESSAGES.noStartDate],
    [
      "rule 8, a later start date",
      { job: { startDate: day("2026-10-12") } },
      {},
      "The effectivity date can't be before the start date (October 12, 2026).",
    ],
    [
      "rule 8, a resignation",
      {
        status: "Resigned",
        job: { resignationDate: day("2026-10-09") },
      },
      {},
      "The effectivity date can't be after the last working day (October 9, 2026).",
    ],
    [
      "rule 11",
      {},
      { history: [record(24000, "2026-10-01")] },
      MESSAGES.nothingChanges,
    ],
    [
      "a pay cleared meanwhile",
      { job: { basicPay: null } },
      {},
      MESSAGES.kindChanged,
    ],
  ])("the last approval checks %s again", (_, changes, extra, message) => {
    const request = toPresident(sent(context), context);
    const now = {
      ...context,
      employee: employeeOf(angelica, changes),
      ...extra,
    };
    expect(approveRequest(request, asCaller(gregorio), {}, now)).toEqual(
      refusal(400, `This change can't be approved: ${message}`),
    );
  });

  it("a first pay is refused when a pay was set, or the start date removed, meanwhile", () => {
    const first = contextFor(pia, { employee: signUp });
    const request = toPresident(
      sent(first, { amount: 20000, reason: "Hired" }),
      first,
    );
    const now = (job) => ({
      ...first,
      employee: { ...signUp, job: { ...signUp.job, ...job } },
    });
    const approveNow = (job) =>
      approveRequest(request, asCaller(gregorio), {}, now(job));
    expect(approveNow({ basicPay: 19000, payNotSet: false })).toEqual(
      refusal(400, MESSAGES.cantApprove(MESSAGES.kindChanged)),
    );
    expect(approveNow({ startDate: null })).toEqual(
      refusal(400, MESSAGES.cantApprove(MESSAGES.noStartDate)),
    );
    // A start date moved meanwhile is followed, not refused: "a first pay follows the
    // start date" below
    expect(approveNow({ startDate: day("2026-11-02") }).error).toBeUndefined();
  });

  it("N5 (decision 7): the main account approves the President's change it sent, marked", () => {
    const top = contextFor(gregorio);
    const body = change(160000, "2026-10-11");
    const own = approveRequest(sent(top, body, main), main, {}, top);
    expect(own.fields).toMatchObject({
      status: "Approved",
      sentAndApprovedBySameAccount: true,
    });
    // Sent by an Admin: approved, not marked
    const other = approveRequest(sent(top, body, rhea), main, {}, top);
    expect(other.fields.status).toBe("Approved");
    expect(other.fields).not.toHaveProperty("sentAndApprovedBySameAccount");
  });

  it("N5: marked when the main account sent any round, and only on its own approval", () => {
    const top = contextFor(gregorio);
    const request = sent(top, change(160000, "2026-10-11"), rhea);
    const returned = after(
      request,
      returnRequest(request, main, { amount: 155000, note: "Less" }, top),
    );
    const accepted = after(returned, acceptChanges(returned, main, top));
    expect(
      approveRequest(accepted, main, {}, top).fields
        .sentAndApprovedBySameAccount,
    ).toBe(true);

    // Sent by the main account but approved by the usual people
    const usual = toPresident(sent(context, EXAMPLE_A, main), context);
    expect(
      approveRequest(usual, asCaller(gregorio), {}, context).fields,
    ).not.toHaveProperty("sentAndApprovedBySameAccount");
  });
});

describe("rejecting (rule 15)", () => {
  const context = contextFor(angelica);

  it.each([
    ["HR head", maricel, (request) => request, 1],
    ["Vice President", celia, (request) => approve(request, maricel, context), 2],
    ["last", gregorio, (request) => toPresident(request, context), 3],
  ])("at the %s step ends it, with the reason", (_, who, until, at) => {
    const request = until(sent(context));
    const result = rejectRequest(
      request,
      asCaller(who),
      { reason: " Not this year " },
      context,
    );
    expect(result).not.toHaveProperty("records");
    expect(result.fields).toMatchObject({
      status: "Rejected",
      open: false,
      step: at,
    });
    expect(result.fields.rounds[0].outcome).toBe("Rejected");
    expect(result.fields.rounds[0].chain[at - 1]).toMatchObject({
      status: "Rejected",
      decidedBy: who.userId,
      note: "Not this year",
    });
  });

  it("needs a reason of up to 500 characters", () => {
    for (const reason of [undefined, "", "  ", 5, "x".repeat(501)]) {
      expect(
        rejectRequest(sent(context), asCaller(maricel), { reason }, context),
      ).toEqual(
        refusal(
          400,
          "Enter the reason for rejecting, up to 500 characters.",
        ),
      );
    }
    expect(
      rejectRequest(sent(context), asCaller(maricel), undefined, context)
        .status,
    ).toBe(400);
  });
});

// ---- Rounds ----

describe("change and return (rule 16)", () => {
  const context = contextFor(angelica);
  const giveBack = (request, who, body, now = context) =>
    returnRequest(request, asCaller(who), body, now);

  it("records the figures, the step and the note; the request stays open with its own figures", () => {
    const request = sent(context);
    const result = giveBack(request, maricel, {
      amount: "23500",
      effectiveFrom: "2026-10-26",
      note: " After the evaluation ",
    });
    expect(result).not.toHaveProperty("records");
    const returned = after(request, result);
    expect(returned).toMatchObject({
      status: "Returned",
      open: true,
      step: 1,
      amount: 24000,
      effectiveFrom: day("2026-10-11"),
    });
    expect(returned.rounds).toHaveLength(1);
    expect(returned.rounds[0]).toMatchObject({
      amount: 24000,
      outcome: "Returned",
      returned: {
        by: maricel.userId,
        stage: "HrHead",
        at: NOW,
        amount: 23500,
        effectiveFrom: day("2026-10-26"),
        note: "After the evaluation",
      },
    });
    expect(returned.rounds[0].chain[0]).toMatchObject({
      status: "Returned",
      decidedBy: maricel.userId,
    });
  });

  it("the amount or the date alone is enough; the other stays as sent", () => {
    const { returned: newAmount } = roundOf(
      giveBack(sent(context), maricel, { amount: 23500, note: "x" }).fields,
    );
    expect(newAmount).toMatchObject({
      amount: 23500,
      effectiveFrom: day("2026-10-11"),
    });
    const { returned: newDate } = roundOf(
      giveBack(sent(context), maricel, {
        amount: "",
        effectiveFrom: "2026-10-26",
        note: "x",
      }).fields,
    );
    expect(newDate).toMatchObject({
      amount: 24000,
      effectiveFrom: day("2026-10-26"),
    });
  });

  it("every holder can: the Vice President, the President and the main account too (answer 30)", () => {
    const body = { amount: 40000, note: "x" };
    const atVp = approve(sent(context), maricel, context);
    expect(roundOf(giveBack(atVp, celia, body).fields).returned.stage).toBe(
      "VicePresident",
    );
    const ofVp = contextFor(celia);
    expect(
      roundOf(giveBack(sent(ofVp), gregorio, body, ofVp).fields).returned.stage,
    ).toBe("President");
    const top = contextFor(gregorio);
    expect(
      roundOf(returnRequest(sent(top), main, body, top).fields).returned.stage,
    ).toBe("SuperAdmin");
  });

  it("refuses nothing changed, and a missing or long note", () => {
    const nothing = refusal(
      400,
      "Change the amount or the effectivity date, or approve it as sent.",
    );
    for (const body of [
      {},
      { amount: 24000 },
      { amount: "24000.00", effectiveFrom: "2026-10-11" },
      { amount: null, effectiveFrom: "" },
    ]) {
      expect(
        giveBack(sent(context), maricel, { ...body, note: "x" }),
      ).toEqual(nothing);
    }
    for (const note of [undefined, " ", 5, "x".repeat(501)]) {
      expect(
        giveBack(sent(context), maricel, { amount: 23500, note }),
      ).toEqual(
        refusal(
          400,
          "Enter a note explaining the change, up to 500 characters.",
        ),
      );
    }
  });

  it("the new figures go through the send checks", () => {
    for (const [body, message] of [
      [{ amount: 0 }, MESSAGES.amount],
      [{ amount: 23500.005 }, MESSAGES.amount],
      [{ amount: 22000 }, MESSAGES.nothingChanges],
      [{ effectiveFrom: "2026-02-30" }, MESSAGES.date],
      [{ effectiveFrom: "2025-08-31" }, /before the start date/],
      [{ effectiveFrom: "2027-06-02" }, /6 months from today/],
    ]) {
      const { error, status } = giveBack(sent(context), maricel, {
        ...body,
        note: "x",
      });
      expect(status).toBe(400);
      expect(error).toMatch(message);
    }
  });

  it("a first pay keeps its start date: only the amount can change", () => {
    const first = contextFor(pia, { employee: signUp });
    const request = sent(first, { amount: 20000, reason: "Hired" });
    expect(
      giveBack(
        request,
        maricel,
        { effectiveFrom: "2026-12-01", note: "x" },
        first,
      ).error,
    ).toMatch(/A first pay takes effect on the start date/);
    expect(
      giveBack(
        request,
        maricel,
        { effectiveFrom: "2026-11-16", note: "x" },
        first,
      ),
    ).toEqual(refusal(400, MESSAGES.returnNothing));
    const result = giveBack(
      request,
      maricel,
      { amount: 19000, note: "x" },
      first,
    );
    expect(roundOf(result.fields).returned).toMatchObject({
      amount: 19000,
      effectiveFrom: day("2026-11-16"),
    });
  });
});

describe("the requester's answer", () => {
  const context = contextFor(angelica);
  const returnedBy = (who, until = (request) => request) => {
    const request = until(sent(context));
    return after(
      request,
      returnRequest(
        request,
        asCaller(who),
        { amount: 23500, effectiveFrom: "2026-10-26", note: "Less" },
        context,
      ),
    );
  };
  const toVp = (request) => approve(request, maricel, context);

  it.each([
    ["the HR head", maricel, undefined],
    ["the Vice President", celia, toVp],
    ["the President", gregorio, (request) => toPresident(request, context)],
  ])("accept after %s returned it: round 2 starts again at the HR head", (_, who, until) => {
    const returned = returnedBy(who, until);
    const result = acceptChanges(returned, main, context);
    const request = after(returned, result);
    expect(result.warnings).toEqual([]);
    expect(request).toMatchObject({
      status: "Pending",
      open: true,
      step: 1,
      amount: 23500,
      effectiveFrom: day("2026-10-26"),
      previousAmount: 22000,
      reason: "Yearly review",
      // Who first sent it stays
      requestedBy: rhea._id,
    });
    expect(request.rounds).toHaveLength(2);
    // Round 1 stays as it was, with the answer added
    expect(request.rounds[0]).toEqual({
      ...returned.rounds[0],
      response: { action: "Accepted", by: main._id, at: NOW },
    });
    expect(request.rounds[1]).toEqual({
      number: 2,
      amount: 23500,
      effectiveFrom: day("2026-10-26"),
      reason: "Yearly review",
      startedBy: main._id,
      startedAt: NOW,
      chain: [
        step("HrHead", "Pending"),
        step("VicePresident", "Waiting"),
        step("President", "Waiting"),
      ],
      outcome: null,
    });
    // The approver who returned it may decide it now
    expect(actRefusal(toVp(request), asCaller(celia), context)).toBeNull();
    expect(actRefusal(request, asCaller(maricel), context)).toBeNull();
  });

  it("edit and resend: round 2 with the requester's own figures", () => {
    const returned = returnedBy(maricel);
    const body = change("23800", "2026-11-11", { reason: "New role" });
    const request = after(
      returned,
      resendRequest(returned, rhea, body, context),
    );
    expect(request).toMatchObject({
      status: "Pending",
      step: 1,
      amount: 23800,
      effectiveFrom: day("2026-11-11"),
      reason: "New role",
    });
    expect(request.rounds[0].response.action).toBe("Edited");
    expect(request.rounds[0].reason).toBe("Yearly review");
    expect(request.rounds[1]).toMatchObject({ number: 2, reason: "New role" });

    const { reason, ...sameReason } = body;
    expect(reason).toBe("New role");
    expect(
      resendRequest(returned, rhea, sameReason, context).fields.reason,
    ).toBe("Yearly review");
  });

  it("resend never guesses a figure: the amount and the date must both be sent", () => {
    const returned = returnedBy(maricel);
    for (const [body, message] of [
      [undefined, MESSAGES.amount],
      [{}, MESSAGES.amount],
      [{ effectiveFrom: "2026-11-11" }, MESSAGES.amount],
      [{ amount: 23800 }, MESSAGES.date],
      [change(23800, "2026-11-11", { reason: "" }), MESSAGES.reason],
      [change(0, "2026-11-11"), MESSAGES.amount],
      [change(22000, "2026-11-11"), MESSAGES.nothingChanges],
    ]) {
      expect(resendRequest(returned, rhea, body, context)).toEqual(
        refusal(400, message),
      );
    }
  });

  it("accept and resend build the chain again from who everyone is now", () => {
    const returned = returnedBy(maricel);
    const noHrHead = {
      ...context,
      dropdown: { ...DROPDOWN, departmentHeads: {} },
    };
    const noVp = {
      ...context,
      people: PEOPLE.filter((one) => one !== celia),
    };
    const madeHead = {
      ...context,
      dropdown: { ...DROPDOWN, departmentHeads: { HR: angelica.userId } },
    };
    const answers = [
      (now) => acceptChanges(returned, rhea, now),
      (now) => resendRequest(returned, rhea, EXAMPLE_A, now),
    ];
    for (const answer of answers) {
      expect(answer(noHrHead)).toEqual(
        refusal(409, MESSAGES.noHrHead),
      );
      expect(answer(madeHead).fields.step).toBe(2);
      expect(stepsOf(answer(madeHead).fields)).toEqual([
        ["HrHead", "Skipped"],
        ["VicePresident", "Pending"],
        ["President", "Waiting"],
      ]);
      expect(answer(noVp).error).toMatch(/there is no Vice President/);
    }
  });

  it("N4: accept and resend check the sender against the new chain, not the old one", () => {
    const returned = returnedBy(maricel);
    const dropdown = { ...DROPDOWN, departmentHeads: { HR: liza.userId } };
    const now = { ...context, dropdown, people: [...PEOPLE, liza] };
    const answers = [
      (sender, ctx) => acceptChanges(returned, sender, ctx),
      (sender, ctx) => resendRequest(returned, sender, EXAMPLE_A, ctx),
    ];
    for (const answer of answers) {
      const refused = refusal(403, MESSAGES.senderApproves);
      expect(answer(linkedTo(liza), now)).toEqual(refused);
      expect(answer(linkedTo(celia), now)).toEqual(refused);
      expect(answer(linkedTo(maricel), now).error).toBeUndefined();
      expect(answer(linkedTo(maricel), context)).toEqual(refused);
      expect(answer(linkedTo(liza), context).error).toBeUndefined();
    }
  });

  it("accept checks the returned figures again", () => {
    const returned = returnedBy(maricel);
    const employee = employeeOf(angelica, {
      status: "Resigned",
      job: { resignationDate: day("2026-10-20") },
    });
    expect(
      acceptChanges(returned, rhea, { ...context, employee }).error,
    ).toMatch(/after the last working day \(October 20, 2026\)/);
    const cleared = employeeOf(angelica, { job: { basicPay: null } });
    expect(
      acceptChanges(returned, rhea, { ...context, employee: cleared }),
    ).toEqual(refusal(409, MESSAGES.kindChanged));
  });

  it("a first pay is accepted or sent again from the start date", () => {
    const first = contextFor(pia, { employee: signUp });
    const request = sent(first, { amount: 20000, reason: "Hired" });
    const returned = after(
      request,
      returnRequest(
        request,
        asCaller(maricel),
        { amount: 19000, note: "x" },
        first,
      ),
    );
    expect(acceptChanges(returned, rhea, first).fields).toMatchObject({
      amount: 19000,
      effectiveFrom: day("2026-11-16"),
      previousAmount: null,
    });
    expect(
      resendRequest(returned, rhea, { amount: 19500 }, first).fields,
    ).toMatchObject({ amount: 19500, effectiveFrom: day("2026-11-16") });
  });

  it("decline cancels the request; an extra note is kept on the answer", () => {
    const returned = returnedBy(maricel);
    const note = "x".repeat(500);
    const { fields } = declineChanges(returned, main, { note }, context);
    expect(fields).toEqual({
      status: "Cancelled",
      open: false,
      cancelledBy: main._id,
      cancelledAt: NOW,
      cancelReason: "Declined the returned changes",
      rounds: [
        {
          ...returned.rounds[0],
          response: { action: "Declined", by: main._id, at: NOW, note },
        },
      ],
    });
    expect(DECLINED_REASON).toBe("Declined the returned changes");
    expect(fields.rounds[0].outcome).toBe("Returned");
    expect(
      declineChanges(returned, main, undefined, context).fields.rounds[0]
        .response,
    ).toEqual({ action: "Declined", by: main._id, at: NOW });
    expect(
      declineChanges(returned, main, { note: `${note}x` }, context),
    ).toEqual(refusal(400, MESSAGES.longNote));
  });

  it("accept, resend and decline need a returned request", () => {
    const request = sent(context);
    const refused = refusal(
      409,
      "This request is not waiting for your answer.",
    );
    for (const status of ["Pending", "Approved", "Rejected", "Cancelled"]) {
      const other = { ...request, status };
      expect(acceptChanges(other, rhea, context)).toEqual(refused);
      expect(resendRequest(other, rhea, EXAMPLE_A, context)).toEqual(refused);
      expect(declineChanges(other, rhea, {}, context)).toEqual(refused);
    }
  });

  it("any number of rounds: round 3 works like round 2", () => {
    let request = returnedBy(maricel);
    for (const amount of [23600, 23700]) {
      request = after(request, acceptChanges(request, rhea, context));
      request = after(
        request,
        returnRequest(
          request,
          asCaller(maricel),
          { amount, note: "Again" },
          context,
        ),
      );
    }
    request = after(request, acceptChanges(request, rhea, context));
    expect(request.rounds.map(({ number }) => number)).toEqual([1, 2, 3, 4]);
    expect(request).toMatchObject({ amount: 23700, step: 1 });
    expect(request.rounds.map(({ outcome }) => outcome)).toEqual([
      "Returned",
      "Returned",
      "Returned",
      null,
    ]);
  });
});

describe("cancelling (rule 20)", () => {
  const context = contextFor(angelica);
  const closed = {
    status: "Cancelled",
    open: false,
    cancelledBy: main._id,
    cancelledAt: NOW,
  };

  it("cancels a pending request, with or without a reason", () => {
    const request = sent(context);
    expect(
      cancelRequest(request, main, { reason: " Sent by mistake " }, context)
        .fields,
    ).toEqual({
      ...closed,
      cancelReason: "Sent by mistake",
      rounds: [{ ...request.rounds[0], outcome: "Cancelled" }],
    });
    expect(
      cancelRequest(request, main, undefined, context).fields.cancelReason,
    ).toBe("");
  });

  it("cancels a returned one, whose round keeps its outcome", () => {
    const request = sent(context);
    const returned = after(
      request,
      returnRequest(
        request,
        asCaller(maricel),
        { amount: 23500, note: "x" },
        context,
      ),
    );
    const { fields } = cancelRequest(returned, main, {}, context);
    expect(fields).toMatchObject(closed);
    expect(fields.rounds).toEqual(returned.rounds);
  });

  it("refuses a closed one (an approved change has no undo) and a long reason", () => {
    const request = sent(context);
    for (const status of ["Approved", "Rejected", "Cancelled"]) {
      expect(
        cancelRequest({ ...request, status }, main, {}, context),
      ).toEqual(
        refusal(409, `This pay change was already ${status.toLowerCase()}.`),
      );
    }
    expect(
      cancelRequest(request, main, { reason: "x".repeat(501) }, context),
    ).toEqual(refusal(400, MESSAGES.longNote));
  });
});

// ---- What the final approval writes ----

describe("the starting record (N9, decided e)", () => {
  const START = "2026-01-05";
  const job = (basicPay) => ({ basicPay, startDate: day(START) });
  const approval = (extra) =>
    applyApproval({
      kind: "Change",
      amount: 30000,
      effectiveFrom: "2026-06-15",
      job: job(22000),
      history: [],
      ...extra,
    });
  const approved = (effectiveFrom = "2026-06-15", amount = 30000) => ({
    amount,
    effectiveFrom,
    source: "Approved",
  });
  const baseline = (amount) => ({
    amount,
    effectiveFrom: START,
    source: "Baseline",
  });

  it("no history: the saved pay from the start date", () => {
    expect(approval()).toEqual({
      records: [baseline(22000), approved()],
      replacedAmount: null,
    });
  });

  it("a history that starts later: its earliest amount, not the saved pay or the new one", () => {
    const history = [
      record(26000, "2026-11-20"),
      record(20000, "2026-11-04"),
    ];
    expect(approval({ job: job(26000), history }).records).toEqual([
      baseline(20000),
      approved(),
    ]);
  });

  it("a record on or before the start date: no Baseline", () => {
    for (const key of [START, "2025-12-01"]) {
      const history = [record(20000, key), record(26000, "2026-11-20")];
      expect(approval({ history }).records).toEqual([approved()]);
    }
  });

  it("never for a first pay", () => {
    expect(
      approval({
        kind: "First",
        effectiveFrom: START,
        job: { ...job(0), payNotSet: true },
      }).records,
    ).toEqual([approved(START)]);
  });

  it("dated on the start date: one record for that day, and no day comes before it", () => {
    expect(approval({ effectiveFrom: START })).toEqual({
      records: [approved(START)],
      replacedAmount: null,
    });
    const later = [record(20000, "2026-11-04")];
    expect(approval({ effectiveFrom: START, history: later })).toEqual({
      records: [approved(START)],
      replacedAmount: null,
    });
    // The later record still counts from its own day
    const payOn = payInForce(
      saveRecords(later, approval({ effectiveFrom: START, history: later }).records),
      26000,
    );
    expect([payOn(START), payOn("2026-11-03"), payOn("2026-11-04")]).toEqual([
      30000, 30000, 20000,
    ]);

    const onTheDay = [record(20000, START)];
    expect(approval({ effectiveFrom: START, history: onTheDay })).toEqual({
      records: [approved(START)],
      replacedAmount: 20000,
    });
  });

  it("keeps a real pay of 0 as the starting pay", () => {
    expect(approval({ job: job(0) }).records[0]).toEqual(baseline(0));
  });

  it("baselineToRecord needs a start date and a pay, and changes no day's pay", () => {
    const start = day(START);
    expect(
      baselineToRecord({ history: [], savedPay: 22000, startDate: null }),
    ).toBeNull();
    for (const savedPay of [null, undefined]) {
      expect(
        baselineToRecord({ history: [], savedPay, startDate: start }),
      ).toBeNull();
    }
    for (const history of [[], [record(20000, "2026-03-02")]]) {
      const added = baselineToRecord({
        history,
        savedPay: 22000,
        startDate: start,
      });
      const before = payInForce(history, 22000);
      const now = payInForce([...history, added], 22000);
      for (const key of daysBetween("2025-12-01", "2026-12-31")) {
        expect([key, now(key)]).toEqual([key, before(key)]);
      }
    }
  });

  const HISTORIES = [
    ["no history", 22000, []],
    ["a history that starts after the start date", 26000, [
      record(20000, "2026-11-04"),
      record(26000, "2026-11-20"),
    ]],
    ["a record on the start date", 26000, [
      record(20000, START),
      record(26000, "2026-06-15"),
    ]],
    ["a record before the start date", 26000, [
      record(18000, "2025-12-01"),
      record(26000, "2026-03-02"),
    ]],
  ];
  const DATES = [START, "2026-01-06", "2026-06-15", "2026-11-04", "2027-01-04"];
  const CASES = HISTORIES.flatMap(([label, savedPay, history]) =>
    DATES.map((date) => [label, date, savedPay, history]),
  );

  it.each(CASES)(
    "with %s, a change from %s leaves every earlier day, and every day from the next record on, as it was",
    (_, effectiveFrom, savedPay, history) => {
      const { records } = applyApproval({
        kind: "Change",
        amount: 30000,
        effectiveFrom,
        job: job(savedPay),
        history,
      });
      const before = payInForce(history, savedPay);
      const saved = saveRecords(history, records);
      const now = payInForce(saved, savedPay);
      const until = payUntil(saved, effectiveFrom);

      for (const key of daysBetween(START, "2027-03-31")) {
        const isNew =
          key >= effectiveFrom && (until === null || key <= until);
        expect([key, now(key)]).toEqual([key, isNew ? 30000 : before(key)]);
      }
    },
  );
});

describe("the examples, from the send to the 13th month (refresh section 4)", () => {
  // Sends, approves at every step, and gives the history that results
  const runThrough = (context, body, approvers) => {
    let request = sent(context, body);
    let result;
    for (const who of approvers) {
      result = approveRequest(request, asCaller(who), {}, context);
      request = after(request, result);
    }
    expect(request.status).toBe("Approved");
    return saveRecords(context.history, result.records);
  };
  // Example rows 1, 3 and 12: the HR head, the Vice President, the President
  const HR = [maricel, celia, gregorio];

  it("A: 22,000.00 becomes 22,446.97 with the Baseline, and would be 24,000.00 without it", () => {
    const context = contextFor(angelica);
    const history = runThrough(context, EXAMPLE_A, HR);
    expect(total2026(context.employee, [])).toBe(22000);
    expect(total2026(context.employee, history)).toBe(22446.97);
    // With the saved pay updated too: the history decides
    expect(total2026(context.employee, history, { basicPay: 24000 })).toBe(
      22446.97,
    );
    const noBaseline = history.filter(({ source }) => source !== "Baseline");
    expect(total2026(context.employee, noBaseline)).toBe(24000);
  });

  it("A2: returned with changes and accepted, 22,272.73", () => {
    const context = contextFor(angelica);
    const first = sent(context);
    const returned = after(
      first,
      returnRequest(
        first,
        asCaller(maricel),
        {
          amount: 23500,
          effectiveFrom: "2026-10-26",
          note: "Raise starts after the evaluation period",
        },
        context,
      ),
    );
    const round2 = after(returned, acceptChanges(returned, rhea, context));
    const atPresident = toPresident(round2, context);
    const { records } = approveRequest(
      atPresident,
      asCaller(gregorio),
      {},
      context,
    );
    expect(total2026(context.employee, saveRecords([], records))).toBe(
      22272.73,
    );
  });

  it("B: future-dated, 9,909.09 becomes 9,977.27; the pay in force changes on Dec 21", () => {
    const context = contextFor(carlo);
    // PC2: his department head, Arnel Reyes, takes no step
    const history = runThrough(context, change(26000, "2026-12-21"), HR);
    expect(total2026(context.employee, [])).toBe(9909.09);
    expect(total2026(context.employee, history)).toBe(9977.27);
    expect(currentPay(history, 24000, "2026-12-20")).toBe(24000);
    expect(currentPay(history, 24000, "2026-12-21")).toBe(26000);
  });

  it("C: resigned in the middle of a cut-off, 6,875.00 becomes 6,900.00", () => {
    const context = contextFor(liza, { employee: resignedLiza });
    const history = runThrough(context, change(19200, "2026-10-12"), HR);
    expect(total2026(resignedLiza, [])).toBe(6875);
    expect(total2026(resignedLiza, history)).toBe(6900);
  });

  it("D: a later record already there isn't touched, and 2026 still comes to 22,446.97 (rule 18)", () => {
    const context = contextFor(angelica);
    const first = runThrough(context, change(25000, "2027-01-01"), HR);
    const history = runThrough({ ...context, history: first }, EXAMPLE_A, HR);
    const payOn = payInForce(history, 22000);
    expect(
      ["2026-10-10", "2026-10-11", "2026-12-31", "2027-01-01"].map(payOn),
    ).toEqual([22000, 24000, 24000, 25000]);
    expect(history).toHaveLength(3);
    for (const entry of first) expect(history).toContain(entry);
    expect(total2026(context.employee, history)).toBe(22446.97);
  });

  it("a second change on the same day replaces that record only, and keeps the old amount", () => {
    const context = contextFor(angelica);
    const history = runThrough(context, EXAMPLE_A, HR);
    const again = { ...context, history };
    const atPresident = toPresident(
      sent(again, change(24500, "2026-10-11")),
      again,
    );
    const result = approveRequest(atPresident, asCaller(gregorio), {}, again);
    expect(result.fields.replacedAmount).toBe(24000);
    expect(result.records).toEqual([
      { amount: 24500, effectiveFrom: "2026-10-11", source: "Approved" },
    ]);
  });
});

describe("the pay in force and the saved pay (rules 19 and 27, N10)", () => {
  const history = [
    record(22000, "2025-09-01", { source: "Baseline" }),
    record(24000, "2026-12-21", { source: "Approved" }),
  ];

  it("payUntil is the day before the next record, across months and years", () => {
    expect(payUntil(history, "2025-09-01")).toBe("2026-12-20");
    expect(payUntil(history, "2026-12-21")).toBeNull();
    expect(payUntil([], "2026-12-21")).toBeNull();
    expect(payUntil([record(1, "2027-01-01")], "2026-10-11")).toBe(
      "2026-12-31",
    );
    expect(payUntil([record(1, "2028-03-01")], "2028-02-01")).toBe(
      "2028-02-29",
    );
  });

  it("currentPay is the saved pay with no history, and the first record's before it", () => {
    expect(currentPay([], 22000, TODAY)).toBe(22000);
    expect(currentPay([record(26000, "2027-01-04")], 22000, TODAY)).toBe(26000);
  });

  it("a future-dated pay is saved on its day, once", () => {
    const userId = id();
    const row = { userId, job: { basicPay: 22000, payNotSet: false }, history };
    expect(currentPayUpdates([row], "2026-12-20")).toEqual([]);
    const update = { userId, basicPay: 24000, payNotSet: false };
    expect(currentPayUpdates([row], "2026-12-21")).toEqual([update]);
    expect(
      currentPayUpdates([{ ...row, job: update }], "2026-12-21"),
    ).toEqual([]);
  });

  it("N10: an approved first pay clears the mark, even on the same amount", () => {
    const userId = id();
    const approved = [record(20000, "2026-11-16", { source: "Approved" })];
    for (const job of [
      { basicPay: 0, payNotSet: true },
      { basicPay: 20000, payNotSet: true },
      { basicPay: null },
    ]) {
      expect(
        currentPayUpdates([{ userId, job, history: approved }], TODAY),
      ).toEqual([{ userId, basicPay: 20000, payNotSet: false }]);
    }
  });

  it("N10: with nothing approved the mark stays, and the 13th month stays flagged", () => {
    const row = { userId: pia.userId, job: signUp.job, history: [] };
    expect(currentPayUpdates([row], TODAY)).toEqual([]);
    expect(
      thirteenthMonth(signUp.job, { year: 2026, todayKey: TODAY }).flags,
    ).toEqual(["NO_BASIC_PAY"]);

    const context = contextFor(pia, { employee: signUp });
    const request = sent(context, { amount: 20000, reason: "Hired" });
    const rejected = rejectRequest(
      request,
      asCaller(maricel),
      { reason: "No" },
      context,
    );
    expect(rejected.fields.status).toBe("Rejected");
    expect(rejected).not.toHaveProperty("records");
  });

  it("older records alone never bring back a pay that was cleared", () => {
    const old = [record(22000, "2026-11-04"), record(1, "2026-11-05", { source: "Direct" })];
    const row = { userId: id(), job: { basicPay: null }, history: old };
    expect(currentPayUpdates([row], TODAY)).toEqual([]);
  });

  it("someone with no history is left alone, and only the rows that differ come back", () => {
    const rows = [
      { userId: id(), job: { basicPay: 30000 }, history: [] },
      { userId: id(), job: { basicPay: 30000 } },
      { userId: id(), job: { basicPay: 22000 }, history },
      { userId: id(), job: { basicPay: 1 }, history },
    ];
    expect(currentPayUpdates(rows, TODAY)).toEqual([
      { userId: rows[3].userId, basicPay: 22000, payNotSet: false },
    ]);
  });
});

// ---- The records ----

describe("the saved records (in-memory database)", () => {
  let mongo;

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    await Promise.all([PayChangeRequest.init(), BasicPayChange.init()]);
  });

  afterEach(async () => {
    await PayChangeRequest.deleteMany({});
    await BasicPayChange.deleteMany({});
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongo.stop();
  });

  const context = contextFor(angelica);
  const newRequest = (extra = {}) => ({
    ...sendRequest(rhea, EXAMPLE_A, context).fields,
    ...extra,
  });
  const create = async (extra) => {
    const { _id } = await PayChangeRequest.create(newRequest(extra));
    return PayChangeRequest.findById(_id).lean();
  };
  // Saves an action's fields the way a route will
  const save = (request, result) => {
    expect(result.error).toBeUndefined();
    return PayChangeRequest.findOneAndUpdate(
      stateFilter(request),
      { $set: result.fields },
      { new: true, runValidators: true },
    ).lean();
  };

  it("keeps everything the rules produce, through a whole request read back each time", async () => {
    let request = await create();
    expect(request).toMatchObject(newRequest());
    const longest = "x".repeat(MAX_REASON);

    const returned = returnRequest(
      request,
      asCaller(maricel),
      { amount: 23500, effectiveFrom: "2026-10-26", note: longest },
      context,
    );
    request = await save(request, returned);
    expect(request).toMatchObject(returned.fields);
    expect(request.open).toBe(true);

    const accepted = acceptChanges(request, rhea, context);
    request = await save(request, accepted);
    expect(request).toMatchObject(accepted.fields);

    request = await save(
      request,
      approveRequest(request, asCaller(maricel), { note: longest }, context),
    );
    request = await save(
      request,
      approveRequest(request, asCaller(celia), {}, context),
    );
    const last = approveRequest(request, asCaller(gregorio), {}, context);
    request = await save(request, last);
    expect(request).toMatchObject({
      status: "Approved",
      open: false,
      amount: 23500,
      replacedAmount: null,
      step: 3,
    });
    expect(request.rounds.map(({ outcome }) => outcome)).toEqual([
      "Returned",
      "Approved",
    ]);
    expect(last.records).toHaveLength(2);
  });

  it("keeps a decline, a cancel, a skip and the same-account mark", async () => {
    const request = await create();
    const returned = await save(
      request,
      returnRequest(
        request,
        asCaller(maricel),
        { amount: 23500, note: "x" },
        context,
      ),
    );
    const declined = await save(
      returned,
      declineChanges(returned, main, { note: "No" }, context),
    );
    expect(declined).toMatchObject({
      status: "Cancelled",
      open: false,
      cancelReason: DECLINED_REASON,
    });
    expect(declined.rounds[0].response.note).toBe("No");

    const second = await create();
    const madeHead = {
      ...context,
      dropdown: { ...DROPDOWN, departmentHeads: { HR: angelica.userId } },
    };
    const skipped = await save(second, waitingStep(second, madeHead));
    expect(roundOf(skipped).chain[0]).toEqual(
      step("HrHead", "Skipped", "own pay"),
    );
    const cancelled = await save(
      skipped,
      cancelRequest(skipped, main, {}, context),
    );
    expect(cancelled).toMatchObject({ status: "Cancelled", cancelReason: "" });

    const top = contextFor(gregorio);
    const { _id } = await PayChangeRequest.create(
      sendRequest(main, EXAMPLE_A, top).fields,
    );
    const topRequest = await PayChangeRequest.findById(_id).lean();
    const marked = await save(
      topRequest,
      approveRequest(topRequest, main, {}, top),
    );
    expect(marked.sentAndApprovedBySameAccount).toBe(true);
    expect(cancelled).not.toHaveProperty("sentAndApprovedBySameAccount");
  });

  it("rule 17: of two actions on the same loaded request, only the first is saved", async () => {
    const request = await create();
    const approval = approveRequest(request, asCaller(maricel), {}, context);
    const others = [
      approval,
      rejectRequest(request, asCaller(maricel), { reason: "x" }, context),
      cancelRequest(request, main, {}, context),
    ];
    const saved = await save(request, approval);
    expect(saved.step).toBe(2);
    for (const other of others) expect(await save(request, other)).toBeNull();

    // The same status and step in a later round is another state too
    const back = await create({ userId: id() });
    const returned = await save(
      back,
      returnRequest(
        back,
        asCaller(maricel),
        { amount: 23500, note: "x" },
        context,
      ),
    );
    const round2 = await save(
      returned,
      acceptChanges(returned, rhea, context),
    );
    expect([round2.status, round2.step]).toEqual([back.status, back.step]);
    expect(
      await save(back, cancelRequest(back, main, {}, context)),
    ).toBeNull();
  });

  it("rule 9: one open request per employee, a returned one included; closed ones don't count", async () => {
    const [first, second] = await Promise.allSettled([create(), create()]);
    const results = [first, second].map(({ status }) => status).sort();
    expect(results).toEqual(["fulfilled", "rejected"]);
    const failed = [first, second].find(({ reason }) => reason);
    expect(failed.reason.code).toBe(11000);

    await PayChangeRequest.updateMany({}, { $set: { status: "Returned" } });
    await expect(create()).rejects.toMatchObject({ code: 11000 });
    // Another employee's is fine
    await create({ userId: id() });

    await PayChangeRequest.updateMany(
      { userId: angelica.userId },
      { $set: { status: "Rejected", open: false } },
    );
    await create({ status: "Approved", open: false });
    await create({ status: "Cancelled", open: false });
    await create();
    expect(
      await PayChangeRequest.countDocuments({ userId: angelica.userId }),
    ).toBe(4);
  });

  it("has the plan's three indexes, in its own collection", async () => {
    expect(PayChangeRequest.collection.name).toBe("paychangerequests");
    const indexes = await PayChangeRequest.collection.indexes();
    expect(indexes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: { userId: 1, status: 1 } }),
        expect.objectContaining({ key: { status: 1, step: 1 } }),
        expect.objectContaining({
          key: { userId: 1 },
          unique: true,
          partialFilterExpression: { open: true },
        }),
      ]),
    );
  });

  const [round] = newRequest().rounds;
  it.each([
    ["an amount of 0", { amount: 0 }, "amount"],
    ["an amount below a centavo", { amount: 24000.005 }, "amount"],
    ["an unknown kind", { kind: "Raise" }, "kind"],
    ["an unknown status", { status: "Open" }, "status"],
    ["no open flag", { open: undefined }, "open"],
    ["step 0", { step: 0 }, "step"],
    ["no rounds", { rounds: [] }, "rounds"],
    ["no reason", { reason: "" }, "reason"],
    ["a long reason", { reason: "x".repeat(501) }, "reason"],
    ["no employee", { userId: undefined }, "userId"],
    ["no sender", { requestedBy: undefined }, "requestedBy"],
    ["no date", { effectiveFrom: undefined }, "effectiveFrom"],
    [
      "a round with an amount of 0",
      { rounds: [{ ...round, amount: 0 }] },
      "rounds.0.amount",
    ],
    [
      "a round with no chain",
      { rounds: [{ ...round, chain: [] }] },
      "rounds.0.chain",
    ],
    [
      "an unknown step",
      { rounds: [{ ...round, chain: [step("Manager", "Pending")] }] },
      "rounds.0.chain.0.stage",
    ],
    [
      "an unknown outcome",
      { rounds: [{ ...round, outcome: "Lost" }] },
      "rounds.0.outcome",
    ],
    [
      'the old "no head" skip (decided c)',
      { rounds: [{ ...round, chain: [step("HrHead", "Skipped", "no head")] }] },
      "rounds.0.chain.0.skipReason",
    ],
  ])("refuses %s", (_, extra, field) => {
    const error = new PayChangeRequest(newRequest(extra)).validateSync();
    expect(Object.keys(error.errors)).toContain(field);
  });

  it("a pay history record keeps its shape when the new fields aren't set", async () => {
    const userId = id();
    const { _id } = await BasicPayChange.create({
      userId,
      amount: 0,
      effectiveFrom: day("2026-11-04"),
    });
    const saved = await BasicPayChange.findById(_id).lean();
    expect(Object.keys(saved).sort()).toEqual([
      "__v",
      "_id",
      "amount",
      "changedAt",
      "effectiveFrom",
      "userId",
    ]);

    // An old Edit Employee save (before C7a; Edit Employee saves no pay now) wrote its
    // record this way: an upsert with none of the new fields
    await BasicPayChange.findOneAndUpdate(
      { userId, effectiveFrom: day("2026-12-01") },
      { $set: { amount: 5, changedBy: main._id, changedAt: NOW } },
      { upsert: true, runValidators: true, setDefaultsOnInsert: true },
    );
    const upserted = await BasicPayChange.findOne({ amount: 5 }).lean();
    for (const field of ["source", "requestId", "approvedBy"]) {
      expect(upserted).not.toHaveProperty(field);
    }
  });

  it("a pay history record can say where it came from, from the list only, once per day", async () => {
    const userId = id();
    const entry = {
      userId,
      amount: 24000,
      effectiveFrom: day("2026-10-11"),
      source: "Approved",
      requestId: id(),
      approvedBy: celia.userId,
    };
    await BasicPayChange.create(entry);
    expect(await BasicPayChange.findOne({ userId }).lean()).toMatchObject(
      entry,
    );
    for (const source of ["Baseline", "Direct"]) {
      expect(
        new BasicPayChange({ ...entry, source }).validateSync(),
      ).toBeUndefined();
    }
    expect(
      new BasicPayChange({ ...entry, source: "Seed" }).validateSync().errors,
    ).toHaveProperty("source");
    await expect(
      BasicPayChange.create({ ...entry, source: "Baseline" }),
    ).rejects.toMatchObject({ code: 11000 });
  });
});
