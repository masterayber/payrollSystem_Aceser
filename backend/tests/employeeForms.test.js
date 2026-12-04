import {
  matchesEmployeeSearch,
  missingAddEmployeeFields,
  missingFieldsMessage,
} from "../../frontend/src/utils/employees";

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
