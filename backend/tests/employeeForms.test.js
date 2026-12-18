import fs from "fs";
import path from "path";
import {
  ADD_EMPLOYEE_DONE,
  addEmployeeDoneLines,
  addEmployeeDoneMessage,
  BASIC_PAY_AMOUNT_MESSAGE,
  BASIC_PAY_HINT,
  checkBasicPay,
  matchesEmployeeSearch,
  missingAddEmployeeFields,
  missingFieldsMessage,
  onStaff,
  hireDateKey,
} from "../../frontend/src/utils/employees";
import { isPayAmount, MESSAGES } from "../utils/payChange";

// Add Employee's form state starts with every key blank
const emptyForm = {
  firstName: "",
  lastName: "",
  employeeId: "",
  gender: "",
  email: "",
  username: "",
  password: "",
  designation: "",
  department: "",
  position: "",
  employmentType: "",
  startDate: "",
  regularizationDate: "",
  basicPay: "",
  timeIn: "",
  timeOut: "",
};

const fullForm = {
  firstName: "Ana",
  lastName: "Cruz",
  employeeId: "ACE-0042",
  gender: "Female",
  email: "ana.cruz@example.com",
  username: "anacruz",
  password: "Secret#2026",
  designation: "Staff",
  department: "Accounting",
  position: "Accountant",
  employmentType: "Probationary",
  startDate: "2026-12-07",
  regularizationDate: "",
  basicPay: "25000",
  timeIn: "08:00",
  timeOut: "17:00",
};

const ALWAYS_REQUIRED = [
  "First Name",
  "Last Name",
  "Employee ID",
  "Gender",
  "Email",
  "Username",
  "Password",
  "Designation",
  "Department",
  "Position",
  "Employment Type",
  "Start Date",
  "Basic Pay",
  "Scheduled Time In",
  "Scheduled Time Out",
];

describe("Add Employee's required fields", () => {
  test("an empty form lists all 15 always-required labels in form order", () => {
    expect(missingAddEmployeeFields(emptyForm)).toEqual(ALWAYS_REQUIRED);
    expect(ALWAYS_REQUIRED).toHaveLength(15);
  });

  test("a missing form (no state yet) lists the same 15", () => {
    expect(missingAddEmployeeFields()).toEqual(ALWAYS_REQUIRED);
  });

  test("Regular with no regularization date adds Date of Regularization after Start Date", () => {
    const missing = missingAddEmployeeFields({
      ...emptyForm,
      employmentType: "Regular",
    });
    expect(missing).toContain("Date of Regularization");
    expect(missing.indexOf("Date of Regularization")).toBe(
      missing.indexOf("Start Date") + 1,
    );
    expect(
      missingAddEmployeeFields({
        ...fullForm,
        employmentType: "Regular",
        regularizationDate: "",
      }),
    ).toEqual(["Date of Regularization"]);
  });

  test("Probationary with no regularization date doesn't need one", () => {
    expect(
      missingAddEmployeeFields({
        ...fullForm,
        employmentType: "Probationary",
        regularizationDate: "",
      }),
    ).toEqual([]);
  });

  test("Regular with a regularization date is complete", () => {
    expect(
      missingAddEmployeeFields({
        ...fullForm,
        employmentType: "Regular",
        regularizationDate: "2026-12-07",
      }),
    ).toEqual([]);
  });

  test("a field of spaces only counts as blank", () => {
    expect(
      missingAddEmployeeFields({
        ...fullForm,
        gender: "   ",
        department: " ",
        basicPay: "  ",
      }),
    ).toEqual(["Gender", "Department", "Basic Pay"]);
  });

  test("a full form returns nothing", () => {
    expect(missingAddEmployeeFields(fullForm)).toEqual([]);
  });

  test("a basic pay of 0 (a number) is filled in", () => {
    expect(missingAddEmployeeFields({ ...fullForm, basicPay: 0 })).toEqual([]);
  });

  test("the red line names the missing labels, joined with commas", () => {
    expect(missingFieldsMessage(["Gender", "Department"])).toBe(
      "Fill in every field marked *: Gender, Department.",
    );
  });
});

describe("Employees page search", () => {
  const rows = [
    {
      _id: "64f1a2b3c4d5e6f708192a3b",
      employeeId: "ACE-0001",
      firstName: "Ramon",
      lastName: "Esguerra",
      email: "ramon.esguerra@example.com",
      username: "resguerra",
      gender: "Male",
      status: "Active",
      jobDescription: {
        designation: "Executive",
        department: "Board",
        position: "President",
        employmentType: "Regular",
        startDate: "2020-01-06T00:00:00.000Z",
      },
    },
    {
      _id: "64f1a2b3c4d5e6f708192a3c",
      employeeId: "ACE-0002",
      firstName: "Lea",
      lastName: "Navarro",
      email: "lea.navarro@example.com",
      username: "lnavarro",
      gender: "Female",
      status: "Active",
      jobDescription: {
        designation: "Executive",
        department: "Board",
        position: "Vice President",
        employmentType: "Regular",
        startDate: "2021-03-01T00:00:00.000Z",
      },
    },
    {
      _id: "64f1a2b3c4d5e6f708192a3d",
      employeeId: "ACE-0003",
      firstName: "Joy",
      lastName: "Santos",
      email: "joy.santos@example.com",
      username: "jsantos",
      gender: "Female",
      status: "Resigned",
      jobDescription: {
        designation: "Supervisor",
        department: "Accounting",
        position: "Accountant",
        employmentType: "Probationary",
        startDate: "2026-06-01T00:00:00.000Z",
      },
    },
  ];
  const search = (query) =>
    rows
      .filter((row) => matchesEmployeeSearch(row, query))
      .map((row) => row.lastName);

  test("finds rows by department, ignoring capitals", () => {
    expect(search("board")).toEqual(["Esguerra", "Navarro"]);
    expect(search("BOARD")).toEqual(["Esguerra", "Navarro"]);
  });

  test("finds rows by position, ignoring capitals", () => {
    expect(search("vice")).toEqual(["Navarro"]);
    expect(search("Vice President")).toEqual(["Navarro"]);
  });

  test("finds rows by designation", () => {
    expect(search("supervisor")).toEqual(["Santos"]);
    expect(search("executive")).toEqual(["Esguerra", "Navarro"]);
  });

  test("finds rows by ID, names, employment type, email and username", () => {
    expect(search("ace-0003")).toEqual(["Santos"]);
    expect(search("navarro")).toEqual(["Navarro"]);
    expect(search("ramon")).toEqual(["Esguerra"]);
    expect(search("probationary")).toEqual(["Santos"]);
    expect(search("joy.santos@")).toEqual(["Santos"]);
    expect(search("resguerra")).toEqual(["Esguerra"]);
  });

  test("trims the query", () => {
    expect(search("  board  ")).toEqual(["Esguerra", "Navarro"]);
  });

  test("an empty search keeps every row", () => {
    expect(search("")).toHaveLength(3);
    expect(search("   ")).toHaveLength(3);
    expect(search(undefined)).toHaveLength(3);
  });

  test("ids, dates, gender and status are not searched", () => {
    expect(search("192a3")).toEqual([]);
    expect(search("2021-03")).toEqual([]);
    expect(search("male")).toEqual([]);
    expect(search("resigned")).toEqual([]);
  });

  test("a row with gender null or no jobDescription doesn't throw", () => {
    const odd = [
      { employeeId: "ACE-0009", firstName: "Nil", lastName: "Gender", gender: null },
      { employeeId: "ACE-0010", firstName: "No", lastName: "Job", email: null },
      { employeeId: null, firstName: undefined, jobDescription: null },
    ];
    expect(() =>
      odd.filter((row) => matchesEmployeeSearch(row, "job")),
    ).not.toThrow();
    expect(
      odd
        .filter((row) => matchesEmployeeSearch(row, "job"))
        .map((row) => row.lastName),
    ).toEqual(["Job"]);
    expect(matchesEmployeeSearch(null, "anything")).toBe(false);
  });
});

// ======== C7b: Add Employee's basic pay (brief "2026-12-15 C7", rules S1 to S3) ========

describe("S1: Add Employee's basic pay amount", () => {
  test("the message is the server's own", () => {
    expect(BASIC_PAY_AMOUNT_MESSAGE).toBe(
      "Enter a basic pay of more than ₱0, with no more than 2 decimals.",
    );
    expect(BASIC_PAY_AMOUNT_MESSAGE).toBe(MESSAGES.amount);
  });

  test.each([
    ["0", "0"],
    ["0 as a number", 0],
    ["0.00", "0.00"],
    ["-5", "-5"],
    ["-5 as a number", -5],
    ["text", "abc"],
    ["more than 2 decimals", "25000.555"],
    ["more than 2 decimals as a number", 25000.555],
    ["0.001", "0.001"],
    ["a comma", "25,000"],
    ["an exponent", "1e4"],
    ["no digit before the point", ".5"],
    ["a point with no decimals", "25000."],
    ["a plus sign", "+25000"],
    ["a peso sign", "₱25000"],
    ["digits with a space inside", "25 000"],
    ["too large to be exact to the centavo", "99999999999999999"],
    ["not a number", NaN],
    ["Infinity", Infinity],
  ])("refuses %s", (_label, value) => {
    expect(checkBasicPay(value)).toBe(BASIC_PAY_AMOUNT_MESSAGE);
  });

  test.each([
    ["25000", "25000"],
    ["25000 as a number", 25000],
    ["25000.50", "25000.50"],
    ["25000.5", "25000.5"],
    ["0.01", "0.01"],
    ["1.15 (a float that is not exact times 100)", "1.15"],
    ["spaces around it", " 25000 "],
    ["leading zeros", "025000"],
  ])("accepts %s", (_label, value) => {
    expect(checkBasicPay(value)).toBeNull();
  });

  test("never rounds: 25000.555 is refused, not read as 25000.56", () => {
    expect(checkBasicPay("25000.555")).toBe(BASIC_PAY_AMOUNT_MESSAGE);
    expect(checkBasicPay("25000.56")).toBeNull();
  });

  test("a blank box is left to the missing-fields line", () => {
    for (const blank of ["", "   ", null, undefined]) {
      expect(checkBasicPay(blank)).toBeNull();
      expect(missingAddEmployeeFields({ ...fullForm, basicPay: blank })).toEqual([
        "Basic Pay",
      ]);
    }
  });

  test("numbers agree with the server's isPayAmount", () => {
    for (const value of [0, -5, 0.01, 1.15, 25000, 25000.5, 25000.555, 0.001]) {
      expect(checkBasicPay(value) === null).toBe(isPayAmount(value));
    }
  });
});

describe("S2: Add Employee's done window", () => {
  const NOT_SENT = "Employee account created. The basic pay was not sent for approval.";
  const notSent = (reason) => ({
    message: NOT_SENT,
    user: {},
    employee: {},
    settings: {},
    payRequest: { sent: false, reason },
  });

  test("sent: the server's message", () => {
    const reply = {
      message: "Employee account created. The basic pay was sent for approval.",
      user: {},
      employee: {},
      settings: {},
      payRequest: { sent: true },
    };
    expect(addEmployeeDoneLines(reply)).toEqual([
      "Employee account created. The basic pay was sent for approval.",
    ]);
    expect(addEmployeeDoneMessage(reply)).toBe(
      "Employee account created. The basic pay was sent for approval.",
    );
  });

  test.each([
    ["no HR head", MESSAGES.noHrHead],
    ["no Vice President", MESSAGES.nobody("Vice President")],
    ["no President", MESSAGES.nobody("President")],
    [
      "two Vice Presidents",
      MESSAGES.tooMany("Vice President", "Celia Navarro, Ana Cruz"),
    ],
    ["an Admin linked to an approver", MESSAGES.senderApproves],
    ["no start date", MESSAGES.noStartDate],
    ["a start date more than 6 months ahead", MESSAGES.tooFar("June 16, 2027")],
    ["a database fault", "The request could not be saved."],
  ])("not sent, %s: the message with a colon, the reason, then Set basic pay", (_label, reason) => {
    expect(addEmployeeDoneLines(notSent(reason))).toEqual([
      "Employee account created. The basic pay was not sent for approval:",
      reason,
      "Use Set basic pay on the employee's profile.",
    ]);
    expect(addEmployeeDoneMessage(notSent(reason))).toBe(
      `Employee account created. The basic pay was not sent for approval: ${reason} Use Set basic pay on the employee's profile.`,
    );
  });

  test("the brief's example reads as one paragraph", () => {
    expect(
      addEmployeeDoneMessage(
        notSent(
          "Your linked employee approves this change. Another Admin or the main account must send it.",
        ),
      ),
    ).toBe(
      "Employee account created. The basic pay was not sent for approval: Your linked employee approves this change. Another Admin or the main account must send it. Use Set basic pay on the employee's profile.",
    );
  });

  test("not sent with no reason: the message, then Set basic pay", () => {
    expect(addEmployeeDoneLines(notSent(""))).toEqual([NOT_SENT, ADD_EMPLOYEE_DONE.setPay]);
    expect(addEmployeeDoneLines(notSent(undefined))).toEqual([
      NOT_SENT,
      ADD_EMPLOYEE_DONE.setPay,
    ]);
  });

  test("no message in the reply: the server's wording is used", () => {
    expect(addEmployeeDoneLines({ payRequest: { sent: true } })).toEqual([
      ADD_EMPLOYEE_DONE.sent,
    ]);
    expect(
      addEmployeeDoneLines({ payRequest: { sent: false, reason: MESSAGES.noHrHead } }),
    ).toEqual([
      "Employee account created. The basic pay was not sent for approval:",
      MESSAGES.noHrHead,
      ADD_EMPLOYEE_DONE.setPay,
    ]);
  });

  test("no payRequest: the server's message as it is, with no Set basic pay line", () => {
    expect(addEmployeeDoneLines({ message: "Employee added." })).toEqual(["Employee added."]);
    expect(addEmployeeDoneLines({ message: "Employee added.", payRequest: {} })).toEqual([
      "Employee added.",
    ]);
    expect(addEmployeeDoneLines({})).toEqual(["Employee account created."]);
    expect(addEmployeeDoneLines(undefined)).toEqual(["Employee account created."]);
    expect(addEmployeeDoneLines(null)).toEqual(["Employee account created."]);
    expect(addEmployeeDoneMessage(undefined)).toBe("Employee account created.");
  });

  test("the reply's amount is never shown (it carries none)", () => {
    const lines = addEmployeeDoneLines({
      ...notSent(MESSAGES.noHrHead),
      employee: { basicPay: 25000 },
    });
    expect(lines.join(" ")).not.toMatch(/25,?000|₱\d/);
  });
});

describe("S3: the Add Employee window", () => {
  const modal = fs.readFileSync(
    path.join(
      __dirname,
      "../../frontend/src/components/Modals/AddEmployee/AddEmployeeModal.jsx",
    ),
    "utf8",
  );

  test("the hint under the Basic Pay box", () => {
    expect(BASIC_PAY_HINT).toBe(
      "Sent for approval when you add the employee. It counts from the start date once approved.",
    );
    const box = modal.indexOf('name="basicPay"');
    const hint = modal.indexOf("{BASIC_PAY_HINT}");
    expect(box).toBeGreaterThan(-1);
    expect(hint).toBeGreaterThan(box);
    // Before the next field (Scheduled Time In)
    expect(hint).toBeLessThan(modal.indexOf('name="timeIn"'));
  });

  test("the amount check runs before the confirm window opens", () => {
    expect(modal).toContain("checkBasicPay(addEmployee.basicPay)");
    const check = modal.indexOf("checkBasicPay(addEmployee.basicPay)");
    expect(check).toBeLessThan(modal.indexOf("setIsConfirmModalOpen(true)"));
  });

  test("the done window shows the reply's text", () => {
    expect(modal).toContain("addEmployeeDoneMessage(response.data)");
    expect(modal).toContain("message={doneMessage}");
    expect(modal).not.toContain("Added Successfully!");
  });

  test('no longer says "0 or more", and the Basic Pay box stays required', () => {
    expect(modal).not.toContain("0 or more");
    expect(modal).toMatch(/name="basicPay"[^>]*\brequired\b/);
  });

  test("raises no browser pop-up", () => {
    expect(modal).not.toMatch(/\b(alert|confirm|prompt)\(/);
  });
});

describe("Group 1, decision 4: onStaff, the people on staff today", () => {
  const TODAY = "2026-12-18";
  const person = (id, extra = {}) => ({
    employeeId: id,
    status: "Active",
    createdAt: "2026-01-05T01:00:00.000Z",
    ...extra,
  });
  const ids = (list) => list.map((employee) => employee.employeeId);

  test("a start date of 2027-07-05 is left out on 2026-12-18", () => {
    const later = person("AC-101", { jobDescription: { startDate: "2027-07-05" } });
    expect(onStaff([later], TODAY)).toEqual([]);
  });

  test("a start date of 2026-12-18 is counted on that day", () => {
    const today = person("AC-102", { jobDescription: { startDate: "2026-12-18" } });
    expect(ids(onStaff([today], TODAY))).toEqual(["AC-102"]);
  });

  test("a start date of 2026-12-19 is left out on 2026-12-18", () => {
    const tomorrow = person("AC-103", { jobDescription: { startDate: "2026-12-19" } });
    expect(onStaff([tomorrow], TODAY)).toEqual([]);
  });

  test("a Resigned person is left out, even one who started long ago", () => {
    const resigned = person("AC-104", {
      status: "Resigned",
      jobDescription: { startDate: "2024-03-01", resignationDate: "2026-10-16" },
    });
    expect(onStaff([resigned], TODAY)).toEqual([]);
  });

  test("with no start date, it falls back to createdAt as hireDateKey does", () => {
    const createdBefore = person("AC-105", { jobDescription: {} });
    const createdAfter = person("AC-106", {
      createdAt: "2027-01-04T01:00:00.000Z",
    });
    expect(hireDateKey(createdBefore)).toBe("2026-01-05");
    expect(hireDateKey(createdAfter)).toBe("2027-01-04");
    expect(ids(onStaff([createdBefore, createdAfter], TODAY))).toEqual([
      "AC-105",
    ]);
  });

  test("createdAt is read as a Manila day: 2026-12-18 16:30 UTC is Dec 19 in Manila", () => {
    const lateNight = person("AC-107", { createdAt: "2026-12-18T16:30:00.000Z" });
    expect(hireDateKey(lateNight)).toBe("2026-12-19");
    expect(onStaff([lateNight], TODAY)).toEqual([]);
  });

  test("with neither a start date nor a createdAt, the person is counted", () => {
    const noDates = { employeeId: "AC-108", status: "Active" };
    expect(hireDateKey(noDates)).toBe("");
    expect(ids(onStaff([noDates], TODAY))).toEqual(["AC-108"]);
  });

  test("a mixed list keeps the order and only the people on staff", () => {
    const list = [
      person("AC-001", { jobDescription: { startDate: "2024-01-08" } }),
      person("AC-013", {
        status: "Resigned",
        jobDescription: { startDate: "2025-02-03", resignationDate: "2026-10-16" },
      }),
      person("AC-014", { jobDescription: { startDate: "2027-07-05" } }),
      person("AC-009", { jobDescription: { startDate: "2026-08-03" } }),
    ];
    expect(ids(onStaff(list, TODAY))).toEqual(["AC-001", "AC-009"]);
  });

  test("the Reports page's first tile is \"Active employees\" and counts onStaff on Manila's today", () => {
    const reports = fs.readFileSync(
      path.join(__dirname, "..", "..", "frontend", "src", "pages", "AdminPage", "Reports.jsx"),
      "utf8",
    );
    expect(reports).toContain('<div className="data-title">Active employees</div>');
    expect(reports).toContain("onStaff(employeeData, manilaToday()).length");
    expect(reports).not.toMatch(/activeOnly\(employeeData\)\.length/);
  });
});
