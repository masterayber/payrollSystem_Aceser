const {
  BASIC_PAY_REQUIRED,
  checkJobDetails,
  checkNewEmployeeJob,
  checkResignation,
} = require("../utils/jobDetails");

// Add Employee: basic pay is required, whoever adds (replaces rule 22); since C7b (AE1,
// N12) it is a pay change's amount, more than 0 with at most 2 decimals, never rounded,
// and it is never part of the saved fields: it is sent for approval
const AMOUNT = "Enter a basic pay of more than ₱0, with no more than 2 decimals.";

describe("checkNewEmployeeJob", () => {
  it.each([[{}], [{ basicPay: undefined }], [{ basicPay: null }], [{ basicPay: "" }], [{ basicPay: "   " }], [undefined]])(
    "refuses %p as no basic pay",
    (body) => {
      expect(checkNewEmployeeJob(body)).toEqual({ error: BASIC_PAY_REQUIRED });
      expect(BASIC_PAY_REQUIRED).toBe("Basic pay is required.");
    },
  );

  it("checks the basic pay before the other job rules", () => {
    expect(checkNewEmployeeJob({ employmentType: "Regular" })).toEqual({
      error: BASIC_PAY_REQUIRED,
    });
  });

  it.each([
    0,
    "0",
    "0.00",
    -1,
    "-0.01",
    "abc",
    "1e4",
    "25,000",
    25000.555,
    "25000.555",
    0.001,
    NaN,
    Infinity,
    true,
    [25000],
    { amount: 25000 },
  ])("AE1: refuses %p with the pay change's amount message", (basicPay) => {
    expect(checkNewEmployeeJob({ basicPay })).toEqual({ error: AMOUNT });
  });

  it("AE1: the message is the pay change rule's own (utils/payChange.js)", () => {
    expect(require("../utils/payChange").MESSAGES.amount).toBe(AMOUNT);
  });

  it("AE1: the amount is checked before the other job rules", () => {
    expect(
      checkNewEmployeeJob({ basicPay: 0, employmentType: "Regular" }),
    ).toEqual({ error: AMOUNT });
  });

  it("then runs the usual job rules", () => {
    expect(
      checkNewEmployeeJob({ basicPay: 20000, employmentType: "Regular" }).error,
    ).toMatch(/date of regularization/);
  });

  it.each([
    [20000, 20000],
    ["20000", 20000],
    [" 25000 ", 25000],
    ["25000.5", 25000.5],
    ["25000.50", 25000.5],
    [25000.55, 25000.55],
    ["0.01", 0.01],
  ])("AE1: accepts %p, never rounded: the amount to send is %p, and no pay is in the fields", (basicPay, amount) => {
    expect(checkNewEmployeeJob({ basicPay })).toEqual({ fields: {}, amount });
  });

  it("AE2: the other job fields are kept, the basic pay is not", () => {
    expect(
      checkNewEmployeeJob({
        basicPay: "25000",
        employmentType: "Regular",
        startDate: "2026-12-14",
        regularizationDate: "2027-06-14",
        vacationLeaveOpening: "2",
      }),
    ).toEqual({
      fields: { regularizationDate: "2027-06-14", vacationLeaveOpening: 2 },
      amount: 25000,
    });
  });
});

describe("checkJobDetails", () => {
  it("keeps basic pay as a number rounded to centavos", () => {
    expect(checkJobDetails({ basicPay: "25000.555" })).toEqual({
      fields: { basicPay: 25000.56 },
    });
  });

  it("keeps the VL opening balance as whole days (empty means 0)", () => {
    expect(checkJobDetails({ vacationLeaveOpening: "4" })).toEqual({
      fields: { vacationLeaveOpening: 4 },
    });
    expect(checkJobDetails({ vacationLeaveOpening: "" })).toEqual({
      fields: { vacationLeaveOpening: 0 },
    });
    expect(checkJobDetails({ vacationLeaveOpening: "2.5" }).error).toMatch(
      /whole number/,
    );
  });

  it("clears basic pay and the date when sent empty", () => {
    expect(checkJobDetails({ basicPay: "", regularizationDate: "" })).toEqual({
      fields: { basicPay: null, regularizationDate: null },
    });
  });

  it("rejects negative or non-number basic pay", () => {
    expect(checkJobDetails({ basicPay: -1 }).error).toMatch(/Basic pay/);
    expect(checkJobDetails({ basicPay: "abc" }).error).toMatch(/Basic pay/);
  });

  it("rejects a date that isn't YYYY-MM-DD", () => {
    expect(checkJobDetails({ regularizationDate: "10/26/2026" }).error).toMatch(
      /valid date/,
    );
    expect(checkJobDetails({ regularizationDate: "2026-13-40" }).error).toMatch(
      /valid date/,
    );
  });

  it("needs a date of regularization for a regular employee", () => {
    expect(checkJobDetails({ employmentType: "Regular" }).error).toMatch(
      /needs a date of regularization/,
    );
    expect(
      checkJobDetails({
        employmentType: "Regular",
        regularizationDate: "2026-10-26",
      }),
    ).toEqual({ fields: { regularizationDate: "2026-10-26" } });
  });

  it("uses the saved date when the edit doesn't send one", () => {
    const current = {
      employmentType: "Probationary",
      regularizationDate: new Date("2026-04-01"),
    };
    expect(checkJobDetails({ employmentType: "Regular" }, current)).toEqual({
      fields: {},
    });
  });

  it("rejects a date of regularization before the start date", () => {
    expect(
      checkJobDetails({
        startDate: "2026-05-01",
        regularizationDate: "2026-04-30",
      }).error,
    ).toMatch(/before the start date/);
  });

  it("skips the employment rules on a personal-details edit", () => {
    const current = { employmentType: "Regular", regularizationDate: null };
    expect(checkJobDetails({ contactNumber: "0917" }, current)).toEqual({
      fields: {},
    });
  });
});

describe("checkResignation", () => {
  it("keeps the date and a trimmed reason", () => {
    expect(
      checkResignation({
        resignationDate: "2026-10-30",
        resignationReason: "  Moving abroad ",
      }),
    ).toEqual({
      fields: {
        resignationDate: "2026-10-30",
        resignationReason: "Moving abroad",
      },
    });
  });

  it("needs a valid last working day", () => {
    expect(checkResignation({}).error).toMatch(/last working day/);
    expect(checkResignation({ resignationDate: "2026-02-30x" }).error).toMatch(
      /last working day/,
    );
  });

  it("rejects a last working day before the start date", () => {
    const job = { startDate: new Date("2026-05-01") };
    expect(
      checkResignation({ resignationDate: "2026-04-30" }, job).error,
    ).toMatch(/before the start date/);
  });
});
