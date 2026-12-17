// See as employee for the main account (Super Admin), through the API (Super Admin all
// pages brief, Dec 17, PR SA3, rules 6 to 8; utils/viewAs.js, routes/auth.js,
// routes/filing.js). Decision 2(a): the main account reads an employee's own pages,
// read only; nothing is stored and nothing can be saved.
// - rule 6: GET /api/auth/view-as/:userId gives that person's /me reply, main account only
// - rule 7: the Filing lists take `?userId=` from the main account only
// - rule 8: admin accounts can't file, edit or delete a leave or overtime of their own
// The worked example is the brief's: Angelica Ramos calls about her VL balance, and the
// main account sees her pages as she does.
jest.mock("../utils/nodemailer", () => jest.fn().mockResolvedValue());

const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const { MongoMemoryServer } = require("mongodb-memory-server");

const app = require("../app");
const User = require("../models/authUsers");
const Employee = require("../models/employees");
const Settings = require("../models/settings");
const Dropdown = require("../models/dropdownOption");
const ActivityLog = require("../models/activityLog");
const Attendance = require("../models/attendance");
const LeaveApplication = require("../models/leaveApplication");
const OvertimeApplication = require("../models/overtimeApplication");
const {
  MESSAGES,
  CODES,
  viewAsRefusal,
  namesSomeone,
  adminFilingRefusal,
} = require("../utils/viewAs");

const LWOP = "Leave Without Pay (LWOP)";
// Mon to Wed, far enough ahead that nobody is on leave then
const DAYS = { startDate: "2027-03-01", endDate: "2027-03-03" };

// The refusals, word for word
const NO_ACCESS = {
  message: "You do not have access to this page",
  code: "PAGE_ACCESS_DENIED",
};
const NO_ACCESS_FILING = {
  error: "You do not have access to this page",
  code: "PAGE_ACCESS_DENIED",
};
const ADMIN_NO_RECORD = {
  error: "Admin accounts have no employee record.",
  code: "ADMIN_NO_EMPLOYEE_RECORD",
};

let mongo;
let boss;
let rhea;
const db = {};

const day = (key) => new Date(`${key}T00:00:00Z`);

const tokenFor = (user) =>
  jwt.sign(
    { userId: String(user._id), role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "1h" },
  );

const account = async (fields) => {
  const [user] = await User.insertMany([
    {
      password: "not-used-to-sign-in",
      email: `${fields.username}@example.com`,
      status: "Active",
      ...fields,
    },
  ]);
  return { user, id: String(user._id), token: tokenFor(user) };
};

let lastNumber = 0;
const employee = async (username, fullName, department, position, extra = {}) => {
  const [firstName, lastName] = fullName.split(" ");
  lastNumber += 1;
  const who = await account({ username, role: "Employee", ...extra });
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
        employmentType: "Regular",
        startDate: day("2025-01-06"),
        regularizationDate: day("2025-07-06"),
        basicPay: 22000,
      },
    },
  });
  return { ...who, name: fullName };
};

const call = (method, url, who, body) => {
  const req = request(app)
    [method](url)
    .set({ Authorization: `Bearer ${who.token}` });
  return body === undefined ? req : req.send(body);
};

const LEAVE = { leaveType: LWOP, leaveDetails: "Personal", ...DAYS };
const OVERTIME = {
  selectedOvertime: "2027-03-01",
  start: "18:00",
  end: "20:00",
  overtimeDetails: "Pour",
};

const fileLeave = async (who) => {
  const res = await call("post", "/api/filing/apply-leave", who, LEAVE);
  expect(res.status).toBe(201);
  return res.body;
};
const fileOvertime = async (who) => {
  const res = await call("post", "/api/filing/apply-overtime", who, OVERTIME);
  expect(res.status).toBe(201);
  return res.body;
};

// Every record in the collections a read could touch, as stored, to show nothing changed
const everything = async () => {
  const [users, employees, settings, attendance, leaves, overtime, log] =
    await Promise.all([
      User.find().sort({ _id: 1 }).lean(),
      Employee.find().sort({ _id: 1 }).lean(),
      Settings.find().sort({ _id: 1 }).lean(),
      Attendance.find().sort({ _id: 1 }).lean(),
      LeaveApplication.find().sort({ _id: 1 }).lean(),
      OvertimeApplication.find().sort({ _id: 1 }).lean(),
      ActivityLog.find().lean(),
    ]);
  return JSON.parse(
    JSON.stringify({ users, employees, settings, attendance, leaves, overtime, log }),
  );
};

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});

beforeEach(async () => {
  lastNumber = 0;
  boss = await account({ username: "admin", role: "Super Admin" });
  db.maricel = await employee("msantos", "Maricel Santos", "HR", "HR Head");
  db.angelica = await employee("aramos", "Angelica Ramos", "HR", "HR Staff");
  db.paolo = await employee("pgarcia", "Paolo Garcia", "HR", "HR Staff");
  // An Admin account with every tick these pages need: it still can't see as anyone
  rhea = await account({
    username: "hr.rhea",
    role: "Admin",
    firstName: "Rhea",
    lastName: "Cruz",
    pageAccess: ["employees", "admin-filing", "filing"],
    payAccess: [db.angelica.id, db.paolo.id],
  });
  await Dropdown.create({
    designations: ["Head Office"],
    departments: ["HR"],
    employmentTypes: ["Regular"],
    departmentHeads: { HR: db.maricel.id },
  });
});

afterEach(async () => {
  await Promise.all(
    [
      User,
      Employee,
      Settings,
      Dropdown,
      ActivityLog,
      Attendance,
      LeaveApplication,
      OvertimeApplication,
    ].map((Model) => Model.deleteMany({})),
  );
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

describe("utils/viewAs.js, the parts with no database", () => {
  const id = new mongoose.Types.ObjectId().toString();

  it("viewAsRefusal: the main account with a good id passes", () => {
    expect(viewAsRefusal({ role: "Super Admin" }, id)).toBeNull();
  });

  it("viewAsRefusal: an Employee or an Admin gets 403, whatever the id (role first)", () => {
    const refused = {
      status: 403,
      message: "You do not have access to this page",
      code: "PAGE_ACCESS_DENIED",
    };
    for (const role of ["Employee", "Admin", undefined]) {
      expect(viewAsRefusal({ role }, id)).toEqual(refused);
      expect(viewAsRefusal({ role }, "not-an-id")).toEqual(refused);
    }
    expect(viewAsRefusal(null, id)).toEqual(refused);
  });

  it("viewAsRefusal: the main account with a bad, empty or repeated id gets 400 Invalid user ID", () => {
    for (const bad of ["not-an-id", "", undefined, [id, id]]) {
      expect(viewAsRefusal({ role: "Super Admin" }, bad)).toEqual({
        status: 400,
        message: "Invalid user ID",
      });
    }
  });

  it("namesSomeone: only a request that sends `userId`, even empty", () => {
    expect(namesSomeone({})).toBe(false);
    expect(namesSomeone(undefined)).toBe(false);
    expect(namesSomeone({ userId: "" })).toBe(true);
    expect(namesSomeone({ userId: id })).toBe(true);
  });

  it("adminFilingRefusal: both admin roles refused, an Employee passes", () => {
    const refused = {
      status: 403,
      message: "Admin accounts have no employee record.",
      code: "ADMIN_NO_EMPLOYEE_RECORD",
    };
    expect(adminFilingRefusal({ role: "Super Admin" })).toEqual(refused);
    expect(adminFilingRefusal({ role: "Admin" })).toEqual(refused);
    expect(adminFilingRefusal({ role: "Employee" })).toBeNull();
    expect([MESSAGES.adminNoRecord, CODES.adminNoRecord]).toEqual([
      refused.message,
      refused.code,
    ]);
  });
});

describe("rule 6: GET /api/auth/view-as/:userId", () => {
  const viewAs = (who, userId) => call("get", `/api/auth/view-as/${userId}`, who);
  const me = async (who) => {
    const res = await call("get", "/api/auth/me", who);
    expect(res.status).toBe(200);
    return res.body.user;
  };

  // Angelica as she is when she calls: an attendance day, a Pending leave and overtime
  const angelicasRecords = async () => {
    await Attendance.create({
      userId: db.angelica.id,
      date: day("2026-12-14"),
      timeIn: new Date("2026-12-14T00:05:00Z"),
      timeOut: new Date("2026-12-14T09:10:00Z"),
      behavior: "On-Time",
    });
    await fileLeave(db.angelica);
    await fileOvertime(db.angelica);
  };

  it("the main account gets her /me reply: her employee, settings, attendance, leaves and overtime", async () => {
    await angelicasRecords();
    const own = await me(db.angelica);

    const res = await viewAs(boss, db.angelica.id);

    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(["user"]);
    const { mustChangePassword, ...rest } = own;
    expect(mustChangePassword).toBe(false);
    expect(res.body.user).toEqual(rest);
    expect(res.body.user.employee.firstName).toBe("Angelica");
    expect(res.body.user.settings.general.jobDescription.position).toBe("HR Staff");
    expect(res.body.user.attendance).toHaveLength(1);
    expect(res.body.user.leaveRequests).toHaveLength(1);
    expect(res.body.user.overtimeRequests).toHaveLength(1);
    expect(res.body.user.role).toBe("Employee");
  });

  it("carries no password fields, reset token or sign-in token, even while her password change is due", async () => {
    await User.updateOne(
      { _id: db.angelica.id },
      { resetToken: "a-reset-token", mustChangePassword: true },
    );

    const res = await viewAs(boss, db.angelica.id);

    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty("token");
    for (const field of ["password", "resetToken", "mustChangePassword", "token", "otp"]) {
      expect(res.body.user).not.toHaveProperty(field);
    }
    expect(JSON.stringify(res.body)).not.toContain("a-reset-token");
    expect(JSON.stringify(res.body)).not.toContain("not-used-to-sign-in");
  });

  it("saves nothing: no sign-in time, no activity log, every record as it was", async () => {
    await angelicasRecords();
    const before = await everything();

    expect((await viewAs(boss, db.angelica.id)).status).toBe(200);

    expect(await everything()).toEqual(before);
  });

  it("a Resigned employee can be seen as too", async () => {
    await User.updateOne({ _id: db.paolo.id }, { status: "Resigned" });

    const res = await viewAs(boss, db.paolo.id);

    expect(res.status).toBe(200);
    expect(res.body.user.employee.firstName).toBe("Paolo");
  });

  it("a bad id gets 400 Invalid user ID", async () => {
    const res = await viewAs(boss, "not-an-id");

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: "Invalid user ID" });
  });

  it("a missing id, an Admin account and the main account itself get 404 Employee not found", async () => {
    for (const userId of [new mongoose.Types.ObjectId().toString(), rhea.id, boss.id]) {
      const res = await viewAs(boss, userId);
      expect([userId, res.status, res.body]).toEqual([
        userId,
        404,
        { message: "Employee not found" },
      ]);
    }
  });

  it("an Employee gets 403, for a colleague, for herself and for a bad id", async () => {
    for (const userId of [db.paolo.id, db.angelica.id, "not-an-id"]) {
      const res = await viewAs(db.angelica, userId);
      expect([userId, res.status, res.body]).toEqual([userId, 403, NO_ACCESS]);
    }
  });

  it("an Admin account gets 403, even with the Employees and Filing ticks", async () => {
    const res = await viewAs(rhea, db.angelica.id);

    expect(res.status).toBe(403);
    expect(res.body).toEqual(NO_ACCESS);
  });

  it("refuses a request without a sign-in token", async () => {
    const res = await request(app).get(`/api/auth/view-as/${db.angelica.id}`);

    expect(res.status).toBe(401);
  });
});

describe("rule 7: the Filing lists with `?userId=`", () => {
  const LISTS = {
    leave: "/api/filing/user-leave-requests",
    overtime: "/api/filing/user-overtime-requests",
  };
  const list = (who, kind, query = "") => call("get", `${LISTS[kind]}${query}`, who);

  beforeEach(async () => {
    await fileLeave(db.angelica);
    await fileOvertime(db.angelica);
    await fileLeave(db.paolo);
  });

  for (const kind of ["leave", "overtime"]) {
    describe(kind, () => {
      it("the main account gets her list exactly as she gets it, chain and all", async () => {
        const own = await list(db.angelica, kind);
        expect(own.status).toBe(200);
        expect(own.body).toHaveLength(1);
        expect(own.body[0].waiting).toBeTruthy();

        const res = await list(boss, kind, `?userId=${db.angelica.id}`);

        expect(res.status).toBe(200);
        expect(res.body).toEqual(own.body);
      });

      it("without `userId` everyone reads their own, as before (the main account has none)", async () => {
        expect((await list(boss, kind)).body).toEqual([]);
        expect((await list(rhea, kind)).body).toEqual([]);
        expect((await list(db.angelica, kind)).body).toHaveLength(1);
      });

      it("an Employee who sends `userId` gets 403, for a colleague and for herself", async () => {
        for (const userId of [db.paolo.id, db.angelica.id, ""]) {
          const res = await list(db.angelica, kind, `?userId=${userId}`);
          expect([userId, res.status, res.body]).toEqual([
            userId,
            403,
            NO_ACCESS_FILING,
          ]);
        }
      });

      it("an Admin account that sends `userId` gets 403, even with the Filing ticks", async () => {
        const res = await list(rhea, kind, `?userId=${db.angelica.id}`);

        expect(res.status).toBe(403);
        expect(res.body).toEqual(NO_ACCESS_FILING);
      });

      it("the main account: a bad or empty id gets 400, a missing or Admin account 404", async () => {
        for (const bad of ["not-an-id", ""]) {
          const res = await list(boss, kind, `?userId=${bad}`);
          expect([bad, res.status, res.body]).toEqual([
            bad,
            400,
            { error: "Invalid user ID" },
          ]);
        }
        for (const userId of [new mongoose.Types.ObjectId().toString(), rhea.id, boss.id]) {
          const res = await list(boss, kind, `?userId=${userId}`);
          expect([userId, res.status, res.body]).toEqual([
            userId,
            404,
            { error: "Employee not found" },
          ]);
        }
      });
    });
  }

  it("saves nothing", async () => {
    const before = await everything();

    expect((await list(boss, "leave", `?userId=${db.angelica.id}`)).status).toBe(200);
    expect((await list(boss, "overtime", `?userId=${db.angelica.id}`)).status).toBe(200);

    expect(await everything()).toEqual(before);
  });
});

describe("rule 8: admin accounts can't file, edit or delete a leave or overtime", () => {
  const admins = () => [
    ["the main account", boss],
    ["an Admin with the Filing ticks", rhea],
  ];

  // A leave and an overtime stored under the admin's own (hidden) id, with its overtime
  // day marked filed, as a call before this rule could have left them
  const ownFilings = async (who) => {
    const attendance = await Attendance.create({
      userId: who.id,
      date: day("2027-03-01"),
      behavior: "On-Time",
      overtime: { isEligible: true, hours: 2, isFiled: true },
    });
    const leave = await LeaveApplication.create({ userId: who.id, ...LEAVE });
    const overtime = await OvertimeApplication.create({
      userId: who.id,
      attendanceId: attendance._id,
      ...OVERTIME,
    });
    return { leave, overtime, attendance };
  };

  it("filing a leave or an overtime is refused, and nothing is saved", async () => {
    for (const [, who] of admins()) {
      const before = await everything();

      const leave = await call("post", "/api/filing/apply-leave", who, LEAVE);
      const overtime = await call("post", "/api/filing/apply-overtime", who, OVERTIME);

      expect([leave.status, leave.body]).toEqual([403, ADMIN_NO_RECORD]);
      expect([overtime.status, overtime.body]).toEqual([403, ADMIN_NO_RECORD]);
      expect(await everything()).toEqual(before);
    }
  });

  it("editing or deleting its own leave or overtime is refused, and nothing changes", async () => {
    for (const [, who] of admins()) {
      const { leave, overtime } = await ownFilings(who);
      const before = await everything();

      const replies = await Promise.all([
        call("patch", `/api/filing/edit-leave/${leave._id}`, who, {
          leaveDetails: "Changed",
        }),
        call("delete", `/api/filing/leave/${leave._id}`, who),
        call("patch", `/api/filing/edit-overtime/${overtime._id}`, who, {
          ...OVERTIME,
          overtimeDetails: "Changed",
        }),
        call("delete", `/api/filing/overtime/${overtime._id}`, who),
      ]);

      for (const res of replies) {
        expect([res.status, res.body]).toEqual([403, ADMIN_NO_RECORD]);
      }
      expect(await everything()).toEqual(before);
    }
  });

  it("is refused before anything is read: a bad or unknown id still gets the same 403", async () => {
    const unknown = new mongoose.Types.ObjectId();
    for (const [, who] of admins()) {
      for (const id of ["not-an-id", unknown]) {
        const replies = await Promise.all([
          call("patch", `/api/filing/edit-leave/${id}`, who, { leaveDetails: "x" }),
          call("delete", `/api/filing/leave/${id}`, who),
          call("patch", `/api/filing/edit-overtime/${id}`, who, OVERTIME),
          call("delete", `/api/filing/overtime/${id}`, who),
        ]);
        for (const res of replies) {
          expect([res.status, res.body]).toEqual([403, ADMIN_NO_RECORD]);
        }
      }
    }
  });

  it("an Admin without the Filing tick gets the same refusal", async () => {
    await User.updateOne({ _id: rhea.id }, { pageAccess: [] });

    const res = await call("post", "/api/filing/apply-leave", rhea, LEAVE);

    expect([res.status, res.body]).toEqual([403, ADMIN_NO_RECORD]);
    expect(await LeaveApplication.countDocuments()).toBe(0);
  });

  it("an Employee still files, edits and deletes her own leave and overtime", async () => {
    const leave = await fileLeave(db.angelica);
    const overtime = await fileOvertime(db.angelica);

    const edited = await call("patch", `/api/filing/edit-leave/${leave._id}`, db.angelica, {
      leaveDetails: "Family matter",
    });
    expect([edited.status, edited.body.leaveDetails]).toEqual([200, "Family matter"]);
    const editedOvertime = await call(
      "patch",
      `/api/filing/edit-overtime/${overtime._id}`,
      db.angelica,
      { ...OVERTIME, overtimeDetails: "Slab" },
    );
    expect([editedOvertime.status, editedOvertime.body.overtimeDetails]).toEqual([
      200,
      "Slab",
    ]);

    expect((await call("delete", `/api/filing/leave/${leave._id}`, db.angelica)).status).toBe(200);
    expect(
      (await call("delete", `/api/filing/overtime/${overtime._id}`, db.angelica)).status,
    ).toBe(200);
    expect(await LeaveApplication.countDocuments()).toBe(0);
    expect(await OvertimeApplication.countDocuments()).toBe(0);
  });

  it("the main account still decides a filing on the Filing page (rule 8 covers own filings only)", async () => {
    const leave = await fileLeave(db.angelica);

    const res = await call("patch", `/api/filing/leave/${leave._id}/status`, boss, {
      status: "Disapproved",
    });

    expect([res.status, res.body.status]).toEqual([200, "Disapproved"]);
  });
});
