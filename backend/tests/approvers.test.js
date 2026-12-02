// Who holds each approval step, and who may act for it today (approvers and roles plan,
// PR R2; utils/approvers.js): the people lookups shared by filings and pay changes, FC1
// and FC2 (can act, stand-ins in and out of their range) and SI1 to SI5 (picking a
// stand-in). The people are the plan's sample company (section 2.7). Rule numbers are
// the plan's. Nothing calls these yet: the routes come in R3 and F1.
const mongoose = require("mongoose");

const { STAGES } = require("../config/approvals");
const {
  MESSAGES,
  isHrDepartment,
  departmentHeadOf,
  hrHeadOf,
  approverOf,
  stageHolders,
  standInOf,
  stepActor,
  standInPickerRefusal,
  checkStandIn,
} = require("../utils/approvers");

const id = () => new mongoose.Types.ObjectId();
const day = (key) => new Date(`${key}T00:00:00Z`);

const person = (name, department, position, extra = {}) => ({
  userId: id(),
  name,
  department,
  position,
  ...extra,
});
const gregorio = person("Gregorio Esguerra", "Board", "President");
const celia = person("Celia Navarro", "Board", "Vice President");
const maricel = person("Maricel Santos", "HR", "HR Head");
const angelica = person("Angelica Ramos", "HR", "HR Staff");
const paolo = person("Paolo Garcia", "HR", "HR Staff");
const ramon = person("Ramon Domingo", "Operations", "Project In-Charge");
const rowena = person("Rowena Aquino", "Operations", "Foreman");
const arnel = person("Arnel Reyes", "Procurement", "Procurement Head");
const carlo = person("Carlo Mercado", "Procurement", "Procurement Staff");
const mia = person("Mia Cruz", "Marketing", "Staff");
const PEOPLE = [
  gregorio,
  celia,
  maricel,
  angelica,
  paolo,
  ramon,
  rowena,
  arnel,
  carlo,
  mia,
];
// Resigned: not among the Active people
const liza = person("Liza Fernandez", "HR", "HR Staff");

const DROPDOWN = {
  departments: ["HR", "Operations", "Procurement", "Marketing", "Board"],
  departmentHeads: {
    HR: maricel.userId,
    Operations: ramon.userId,
    Procurement: arnel.userId,
  },
};

// Maricel away Dec 7 to 9, with Paolo picked as her stand-in for those days (example 6)
const AWAY = { from: "2026-12-07", to: "2026-12-09" };
const approvedLeave = (who, from, to, status = "Approved") => ({
  userId: who.userId,
  status,
  startDate: day(from),
  endDate: day(to),
});
const withStandIn = (holder, standIn, range = AWAY) => ({
  ...holder,
  standIn: {
    userId: standIn.userId,
    from: day(range.from),
    to: day(range.to),
  },
});
const replace = (people, ...changed) =>
  people.map(
    (one) => changed.find((other) => other.userId === one.userId) ?? one,
  );

const contextFor = (extra = {}) => ({
  people: PEOPLE,
  dropdown: DROPDOWN,
  leaves: [],
  todayKey: "2026-12-08",
  ...extra,
});
// A filer as the loader gives it, from their own record
const filerOf = (who, extra = {}) => ({
  userId: who.userId,
  department: who.department,
  position: who.position,
  ...extra,
});

const refusal = (status, error) => ({ status, error });

describe("the HR department (BD2)", () => {
  it.each([
    ["HR", true],
    [" hr ", true],
    ["Hr", true],
    ["HR Support", false],
    ["Human Resources", false],
    ["", false],
    [undefined, false],
  ])("%p is HR: %p", (department, expected) => {
    expect(isHrDepartment(department)).toBe(expected);
  });
});

describe("who heads a department, and the HR head", () => {
  const context = contextFor();

  it("the stored head, read under the list's spelling, while still one of its Active people", () => {
    expect(departmentHeadOf("Operations", context)).toBe(ramon);
    expect(departmentHeadOf(" operations ", context)).toBe(ramon);
    expect(departmentHeadOf("Procurement", context)).toBe(arnel);
    const respelled = {
      departments: [" OPERATIONS"],
      departmentHeads: { " OPERATIONS": ramon.userId },
    };
    expect(
      departmentHeadOf("Operations", contextFor({ dropdown: respelled })),
    ).toBe(ramon);
  });

  it("nobody: no head stored, a department not on the list, a head who left or moved, and the Board", () => {
    expect(departmentHeadOf("Marketing", context)).toBeNull();
    expect(departmentHeadOf("Sales", context)).toBeNull();
    expect(departmentHeadOf("", context)).toBeNull();
    expect(
      departmentHeadOf(
        "Operations",
        contextFor({ people: PEOPLE.filter((one) => one !== ramon) }),
      ),
    ).toBeNull();
    const moved = { ...ramon, department: "Marketing" };
    expect(
      departmentHeadOf("Operations", contextFor({ people: replace(PEOPLE, moved) })),
    ).toBeNull();
    // The Board's people go to the President, found by title, never as a head
    expect(departmentHeadOf("Board", context)).toBeNull();
    expect(departmentHeadOf(" board ", context)).toBeNull();
    expect(departmentHeadOf("Operations", { people: PEOPLE })).toBeNull();
  });

  it("the HR head is the head of HR, and nobody while HR has none", () => {
    expect(hrHeadOf(context)).toBe(maricel);
    for (const dropdown of [
      { ...DROPDOWN, departmentHeads: {} },
      { ...DROPDOWN, departments: ["Operations", "Board"] },
    ]) {
      expect(hrHeadOf(contextFor({ dropdown }))).toBeNull();
    }
    expect(
      hrHeadOf(contextFor({ people: PEOPLE.filter((one) => one !== maricel) })),
    ).toBeNull();
    const newHead = {
      ...DROPDOWN,
      departmentHeads: { ...DROPDOWN.departmentHeads, HR: paolo.userId },
    };
    expect(hrHeadOf(contextFor({ dropdown: newHead }))).toBe(paolo);
  });
});

describe("the employee's approver (decision 2 A, decided f)", () => {
  const context = contextFor();

  it("counts while an Active colleague of the same department, however it is spelled", () => {
    expect(approverOf(filerOf(angelica, { approverId: paolo.userId }), context)).toBe(paolo);
    expect(
      approverOf(
        filerOf(angelica, { department: " hr ", approverId: String(paolo.userId) }),
        context,
      ),
    ).toBe(paolo);
  });

  it("is passed over (null) when not set, resigned, in another department, the employee, or in the Board or no department", () => {
    const passedOver = [
      filerOf(angelica),
      filerOf(angelica, { approverId: null }),
      filerOf(angelica, { approverId: liza.userId }),
      filerOf(angelica, { approverId: ramon.userId }),
      filerOf(angelica, { approverId: angelica.userId }),
      filerOf(person("Bo Board", "Board", "Clerk"), { approverId: celia.userId }),
      filerOf(person("No Dept", "", "Staff"), { approverId: id() }),
    ];
    for (const filer of passedOver) {
      expect(approverOf(filer, context)).toBeNull();
    }
    const blank = person("Bea Blank", "  ", "Staff");
    const people = [...PEOPLE, blank, person("Bo Blank", "", "Staff")];
    expect(
      approverOf(
        filerOf(people[people.length - 1], { approverId: blank.userId }),
        contextFor({ people }),
      ),
    ).toBeNull();
  });
});

describe("stageHolders: who holds a stage now (FC3: worked out each time)", () => {
  const { APPROVER, HEAD, HR_HEAD, VICE_PRESIDENT, PRESIDENT, SUPER_ADMIN } =
    STAGES;
  const context = contextFor();

  it("step 1 is the approver when one counts, else the department head (Approver and Head alike)", () => {
    for (const stage of [APPROVER, HEAD]) {
      expect(stageHolders(stage, filerOf(rowena), context)).toEqual([ramon]);
      expect(stageHolders(stage, filerOf(carlo), context)).toEqual([arnel]);
      expect(
        stageHolders(stage, filerOf(angelica, { approverId: paolo.userId }), context),
      ).toEqual([paolo]);
      expect(stageHolders(stage, filerOf(angelica), context)).toEqual([maricel]);
      // A resigned approver: the head again
      expect(
        stageHolders(stage, filerOf(rowena, { approverId: liza.userId }), context),
      ).toEqual([ramon]);
      expect(stageHolders(stage, filerOf(mia), context)).toEqual([]);
    }
  });

  it("the HR head, the Vice President and the President don't depend on the filer", () => {
    expect(stageHolders(HR_HEAD, null, context)).toEqual([maricel]);
    expect(stageHolders(VICE_PRESIDENT, null, context)).toEqual([celia]);
    expect(stageHolders(PRESIDENT, null, context)).toEqual([gregorio]);
    expect(stageHolders(SUPER_ADMIN, null, context)).toEqual([]);
    expect(stageHolders("Manager", filerOf(rowena), context)).toEqual([]);
  });

  it("a title two people hold: both, so neither is picked", () => {
    const nina = person("Nina Lopez", "HR", " vice PRESIDENT ");
    const people = [...PEOPLE, nina];
    expect(stageHolders(VICE_PRESIDENT, null, contextFor({ people }))).toEqual([
      celia,
      nina,
    ]);
  });
});

describe("standInOf (FC2: only inside the stand-in's range)", () => {
  const away = withStandIn(maricel, paolo);
  const people = replace(PEOPLE, away);

  it.each([
    ["2026-12-06", null],
    ["2026-12-07", "Paolo Garcia"],
    ["2026-12-08", "Paolo Garcia"],
    ["2026-12-09", "Paolo Garcia"],
    ["2026-12-10", null],
  ])("on %s: %p", (todayKey, name) => {
    const standIn = standInOf(away, contextFor({ people, todayKey }));
    expect(standIn?.name ?? null).toBe(name);
  });

  it("reads days sent as text too, and a one-day range", () => {
    const oneDay = {
      ...maricel,
      standIn: { userId: paolo.userId, from: "2026-12-08", to: "2026-12-08" },
    };
    expect(standInOf(oneDay, contextFor())).toBe(paolo);
    expect(standInOf(oneDay, contextFor({ todayKey: "2026-12-09" }))).toBeNull();
  });

  it("none when not set, resigned, moved to another department, the holder themself, or in the Board", () => {
    const context = contextFor();
    expect(standInOf(maricel, context)).toBeNull();
    expect(standInOf({ ...maricel, standIn: null }, context)).toBeNull();
    expect(standInOf(withStandIn(maricel, liza), context)).toBeNull();
    expect(standInOf(withStandIn(maricel, ramon), context)).toBeNull();
    expect(standInOf(withStandIn(maricel, maricel), context)).toBeNull();
    const movedPaolo = { ...paolo, department: "Operations" };
    expect(
      standInOf(away, contextFor({ people: replace(PEOPLE, movedPaolo) })),
    ).toBeNull();
    // Answer 9: no stand-ins in the Board, even one stored
    const clerk = person("Cora Clerk", "Board", "Clerk");
    expect(
      standInOf(withStandIn(celia, clerk), contextFor({ people: [...PEOPLE, clerk] })),
    ).toBeNull();
    // A range with a missing day
    expect(
      standInOf({ ...maricel, standIn: { userId: paolo.userId, from: day("2026-12-07") } }, context),
    ).toBeNull();
  });
});

describe("stepActor: who acts for a stage today (FC1, FC2, FC9)", () => {
  const away = withStandIn(maricel, paolo);
  const leaves = [approvedLeave(maricel, "2026-12-07", "2026-12-09")];
  const people = replace(PEOPLE, away);
  const actor = (stage, filer, extra) => {
    const { holder, actor: who, standingIn } = stepActor(
      stage,
      filer,
      contextFor(extra),
    );
    return [holder?.name ?? null, who?.name ?? null, standingIn];
  };

  it("the holder, when they can act", () => {
    expect(actor(STAGES.HR_HEAD, filerOf(rowena), { people })).toEqual([
      "Maricel Santos",
      "Maricel Santos",
      false,
    ]);
  });

  it("example 6: the holder on an Approved leave today, and the stand-in in range acts for them", () => {
    for (const todayKey of ["2026-12-07", "2026-12-08", "2026-12-09"]) {
      expect(
        actor(STAGES.HR_HEAD, filerOf(rowena), { people, leaves, todayKey }),
      ).toEqual(["Maricel Santos", "Paolo Garcia", true]);
    }
    // Back on Dec 10
    expect(
      actor(STAGES.HR_HEAD, filerOf(rowena), {
        people,
        leaves,
        todayKey: "2026-12-10",
      }),
    ).toEqual(["Maricel Santos", "Maricel Santos", false]);
  });

  it("decision 3: the stand-in takes every filing step the holder has, step 1 for HR staff included", () => {
    expect(
      actor(STAGES.HEAD, filerOf(angelica), { people, leaves }),
    ).toEqual(["Maricel Santos", "Paolo Garcia", true]);
  });

  it("example 7: nobody, and the step waits, with no stand-in or one out of range", () => {
    expect(actor(STAGES.HR_HEAD, filerOf(rowena), { leaves })).toEqual([
      "Maricel Santos",
      null,
      false,
    ]);
    const later = withStandIn(maricel, paolo, { from: "2026-12-09", to: "2026-12-11" });
    expect(
      actor(STAGES.HR_HEAD, filerOf(rowena), {
        people: replace(PEOPLE, later),
        leaves,
      }),
    ).toEqual(["Maricel Santos", null, false]);
  });

  it("nobody when the stand-in is on leave too", () => {
    const both = [...leaves, approvedLeave(paolo, "2026-12-08", "2026-12-08")];
    expect(
      actor(STAGES.HR_HEAD, filerOf(rowena), { people, leaves: both }),
    ).toEqual(["Maricel Santos", null, false]);
  });

  it("a Pending or Disapproved leave doesn't keep anyone from acting", () => {
    for (const status of ["Pending", "Disapproved"]) {
      const asked = [approvedLeave(maricel, "2026-12-07", "2026-12-09", status)];
      expect(
        actor(STAGES.HR_HEAD, filerOf(rowena), { people, leaves: asked }),
      ).toEqual(["Maricel Santos", "Maricel Santos", false]);
    }
  });

  it("FC1: never the filer; example 8, the stand-in who filed, leaves nobody", () => {
    // Paolo files while he stands in for Maricel, who is away
    expect(
      actor(STAGES.HR_HEAD, filerOf(paolo), { people, leaves }),
    ).toEqual(["Maricel Santos", null, false]);
    // A holder who is the filer (made the head after filing) can't act on it either
    expect(actor(STAGES.HEAD, filerOf(ramon), {})).toEqual([
      "Ramon Domingo",
      null,
      false,
    ]);
  });

  it("FC1 and FC9: nobody holds it (resigned, removed, none stored, two of one title): nobody acts", () => {
    expect(
      actor(STAGES.HR_HEAD, filerOf(rowena), {
        people: PEOPLE.filter((one) => one !== maricel),
      }),
    ).toEqual([null, null, false]);
    expect(actor(STAGES.HEAD, filerOf(mia), {})).toEqual([null, null, false]);
    const nina = person("Nina Lopez", "HR", "Vice President");
    expect(
      actor(STAGES.VICE_PRESIDENT, filerOf(rowena), { people: [...PEOPLE, nina] }),
    ).toEqual([null, null, false]);
  });

  it("example 11: the Vice President away has no stand-in (answer 9)", () => {
    const clerk = person("Cora Clerk", "Board", "Clerk");
    const vpAway = withStandIn(celia, clerk);
    expect(
      actor(STAGES.VICE_PRESIDENT, filerOf(rowena), {
        people: [...replace(PEOPLE, vpAway), clerk],
        leaves: [approvedLeave(celia, "2026-12-08", "2026-12-08")],
      }),
    ).toEqual(["Celia Navarro", null, false]);
  });
});

describe("who may pick a stand-in (SI1, AP7)", () => {
  const context = contextFor();
  const main = { _id: id(), role: "Super Admin" };
  const rhea = { _id: id(), role: "Admin" };
  const asCaller = ({ userId }) => ({ _id: userId, role: "Employee" });
  const notYours = refusal(403, "You can't pick a stand-in for this employee.");

  it("the main account, and an Admin with the Approvers tick", () => {
    expect(standInPickerRefusal(main, rowena, context)).toBeNull();
    expect(
      standInPickerRefusal(rhea, rowena, { ...context, canManageApprovers: true }),
    ).toBeNull();
  });

  it("AP7: not that Admin for its own linked employee", () => {
    const linked = { ...rhea, linkedEmployeeId: rowena.userId };
    expect(
      standInPickerRefusal(linked, rowena, { ...context, canManageApprovers: true }),
    ).toEqual(refusal(403, "You can't act on your own employee record."));
    // The main account has no linked employee
    expect(
      standInPickerRefusal({ ...main, linkedEmployeeId: rowena.userId }, rowena, context),
    ).toBeNull();
  });

  it("decision 5: the head of the person's department, for anyone in it, the head included", () => {
    expect(standInPickerRefusal(asCaller(ramon), rowena, context)).toBeNull();
    expect(standInPickerRefusal(asCaller(ramon), ramon, context)).toBeNull();
    expect(standInPickerRefusal(asCaller(maricel), paolo, context)).toBeNull();
  });

  it("nobody else: an Admin without the tick, another department's head, the HR head outside HR, a colleague", () => {
    for (const [caller, who] of [
      [rhea, rowena],
      [asCaller(arnel), rowena],
      [asCaller(maricel), rowena],
      [asCaller(rowena), ramon],
      [asCaller(rowena), rowena],
      [asCaller(celia), mia],
      [asCaller(gregorio), celia],
    ]) {
      expect(standInPickerRefusal(caller, who, context)).toEqual(notYours);
    }
    // A head who has since left the department
    const moved = { ...ramon, department: "Marketing" };
    expect(
      standInPickerRefusal(asCaller(moved), rowena, {
        ...context,
        people: replace(PEOPLE, moved),
      }),
    ).toEqual(notYours);
  });
});

describe("checkStandIn (SI2 to SI5)", () => {
  const ramonCaller = { _id: ramon.userId, role: "Employee" };
  const context = contextFor();
  const check = (who, body, extra = {}) =>
    checkStandIn(who.userId, body, ramonCaller, { ...context, ...extra });
  const days = refusal(
    400,
    "Enter the stand-in's first and last day, ending today or later.",
  );

  it("gives what to save: the stand-in, the days as Dates at 00:00 UTC, and who set it", () => {
    expect(
      check(ramon, { userId: String(rowena.userId), from: "2026-12-07", to: "2026-12-09" }),
    ).toEqual({
      standIn: {
        userId: rowena.userId,
        from: day("2026-12-07"),
        to: day("2026-12-09"),
        setBy: ramon.userId,
      },
    });
  });

  it("SI3: a range that started earlier is fine while it ends today or later; one day is fine", () => {
    for (const [from, to] of [
      ["2026-12-01", "2026-12-08"],
      ["2026-12-08", "2026-12-08"],
      ["2027-01-04", "2027-01-08"],
    ]) {
      expect(check(paolo, { userId: angelica.userId, from, to }).error).toBeUndefined();
    }
  });

  it("SI5: null clears it", () => {
    expect(check(maricel, { userId: null })).toEqual({ standIn: null });
  });

  it("AP2: the person must be an Active employee", () => {
    for (const userId of [liza.userId, id(), null, undefined]) {
      expect(
        checkStandIn(userId, { userId: paolo.userId, ...AWAY }, ramonCaller, context),
      ).toEqual(refusal(404, "Employee not found."));
    }
  });

  it("SI4: no stand-ins in the Board, to set or to clear", () => {
    for (const body of [{ userId: gregorio.userId, ...AWAY }, { userId: null }]) {
      expect(check(celia, body)).toEqual(
        refusal(400, "Board members' requests are decided by the President."),
      );
    }
  });

  it("SI2: not the person; an Active colleague of the same department", () => {
    expect(check(maricel, { userId: maricel.userId, ...AWAY })).toEqual(
      refusal(400, "An employee can't be their own stand-in."),
    );
    const pickHr = refusal(
      400,
      "Pick an active employee of the HR department as the stand-in.",
    );
    for (const userId of [ramon.userId, liza.userId, id(), undefined, "x"]) {
      expect(check(maricel, { userId, ...AWAY })).toEqual(pickHr);
    }
    expect(check(maricel, undefined)).toEqual(pickHr);
    const loner = person("Lou Loner", "", "Staff");
    const other = person("Oli Other", "", "Staff");
    expect(
      check(loner, { userId: other.userId, ...AWAY }, { people: [...PEOPLE, loner, other] }),
    ).toEqual(
      refusal(400, "Pick an active employee of the same department as the stand-in."),
    );
  });

  it("SI3: real days, the first on or before the last, the last today or later", () => {
    for (const [from, to] of [
      [undefined, undefined],
      ["2026-12-07", undefined],
      ["2026-02-30", "2026-03-02"],
      ["Dec 7", "Dec 9"],
      ["2026-12-09", "2026-12-07"],
      ["2026-12-01", "2026-12-07"],
      [20261207, 20261209],
    ]) {
      expect(check(maricel, { userId: paolo.userId, from, to })).toEqual(days);
    }
  });

  it("messages say nothing of \"her\" or \"his\"", () => {
    const texts = Object.values(MESSAGES).map((message) =>
      typeof message === "function" ? message("HR") : message,
    );
    expect(texts.join("\n")).not.toMatch(/\b(her|his|him|she|he)\b/i);
  });
});
