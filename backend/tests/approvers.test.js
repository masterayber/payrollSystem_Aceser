// Who holds each approval step, and who may act for it today (approvers and roles plan,
// PRs R2 and R3b; utils/approvers.js): the people lookups shared by filings and pay
// changes, FC1 (can act) and RA1 to RA5 (revision 7: while a holder is on an Approved
// leave, the reliever named on it, else their default reliever, acts for them). The
// people are the plan's sample company (section 2.7). Rule numbers are the plan's.
// Nothing calls these yet: the routes come in F1.
const mongoose = require("mongoose");

const { STAGES } = require("../config/approvals");
const {
  isHrDepartment,
  departmentHeadOf,
  hrHeadOf,
  approverOf,
  stageHolders,
  relieverOf,
  stepActor,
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

// A leave of `who`, as the loader gives it: Approved unless `status` says otherwise. It
// names `reliever` when given one (null: names none); with no `reliever` key at all it
// has no field, as every leave filed before F1.
const leaveOf = (who, from, to, { status = "Approved", appliedAt, ...rest } = {}) => ({
  userId: who.userId,
  status,
  startDate: day(from),
  endDate: day(to),
  ...(appliedAt ? { appliedAt: new Date(appliedAt) } : {}),
  ...("reliever" in rest ? { relieverId: rest.reliever?.userId ?? null } : {}),
});
// Maricel's Approved VL Dec 7 to 9 naming Paolo (example 6)
const maricelAway = (extra = { reliever: paolo }) =>
  leaveOf(maricel, "2026-12-07", "2026-12-09", extra);
// The holder with a default reliever (Settings > Approvers)
const withDefault = (holder, reliever) => ({
  ...holder,
  relieverId: reliever.userId,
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

describe("relieverOf (RA1 to RA3, RA5: who acts for a holder on leave)", () => {
  const names = (holder, extra) =>
    relieverOf(holder, contextFor(extra))?.name ?? null;

  it.each([
    ["2026-12-06", null],
    ["2026-12-07", "Paolo Garcia"],
    ["2026-12-08", "Paolo Garcia"],
    ["2026-12-09", "Paolo Garcia"],
    ["2026-12-10", null],
  ])("RA1: only on the days of her Approved leave: on %s, %p", (todayKey, name) => {
    expect(names(maricel, { leaves: [maricelAway()], todayKey })).toBe(name);
  });

  it("RA1 (example 17): a Pending or Disapproved leave doesn't count, nor being away without one", () => {
    const holder = withDefault(maricel, angelica);
    for (const status of ["Pending", "Disapproved"]) {
      expect(names(holder, { leaves: [maricelAway({ status, reliever: paolo })] })).toBeNull();
    }
    // Away with no leave at all: the default reliever doesn't act either
    expect(names(holder, {})).toBeNull();
    // Someone else's leave naming Paolo doesn't make him hers
    expect(names(holder, { leaves: [leaveOf(arnel, "2026-12-08", "2026-12-08", { reliever: paolo })] })).toBeNull();
  });

  it("RA2: the reliever named on the leave comes first, even with a default reliever set", () => {
    const holder = withDefault(maricel, angelica);
    expect(names(holder, { leaves: [maricelAway()] })).toBe("Paolo Garcia");
    // The id as text, as a lean read may give it
    const asText = { ...maricelAway(), relieverId: String(paolo.userId) };
    expect(names(holder, { leaves: [asText] })).toBe("Paolo Garcia");
  });

  it("RA2 (example 6b, decided bb): a leave naming none, or with no field (before F1), falls to the default reliever as set now", () => {
    for (const leave of [maricelAway({ reliever: null }), maricelAway({})]) {
      expect(names(withDefault(maricel, angelica), { leaves: [leave] })).toBe("Angelica Ramos");
      // A default reliever changed during the leave takes over at once
      expect(names(withDefault(maricel, paolo), { leaves: [leave] })).toBe("Paolo Garcia");
      // Example 7: none named, none set
      expect(names(maricel, { leaves: [leave] })).toBeNull();
    }
  });

  it("RA2 (decided z): two Approved leaves covering the day: the one filed last names the reliever", () => {
    const first = maricelAway({ reliever: paolo, appliedAt: "2026-12-01T01:00:00Z" });
    const last = leaveOf(maricel, "2026-12-08", "2026-12-08", {
      reliever: angelica,
      appliedAt: "2026-12-02T01:00:00Z",
    });
    expect(names(maricel, { leaves: [first, last] })).toBe("Angelica Ramos");
    expect(names(maricel, { leaves: [last, first] })).toBe("Angelica Ramos");
    // The last one names none: the default reliever, not the earlier leave's
    const lastNamesNone = { ...last, relieverId: null };
    expect(
      names(withDefault(maricel, paolo), { leaves: [first, lastNamesNone] }),
    ).toBe("Paolo Garcia");
    expect(names(maricel, { leaves: [first, lastNamesNone] })).toBeNull();
    // On Dec 9 only the first covers the day
    expect(names(maricel, { leaves: [first, last], todayKey: "2026-12-09" })).toBe(
      "Paolo Garcia",
    );
  });

  it("RA3 (example 19, Dec 3 question 1): a named reliever who resigned or moved department is nobody; no fallback to the default reliever", () => {
    const holder = withDefault(maricel, angelica);
    // Resigned: not among the Active people
    expect(names(holder, { leaves: [maricelAway({ reliever: liza })] })).toBeNull();
    expect(
      names(holder, {
        leaves: [maricelAway()],
        people: PEOPLE.filter((one) => one !== paolo),
      }),
    ).toBeNull();
    // Moved to Operations during her leave
    const movedPaolo = { ...paolo, department: "Operations" };
    expect(
      names(holder, { leaves: [maricelAway()], people: replace(PEOPLE, movedPaolo) }),
    ).toBeNull();
    // Another department's employee named on the leave
    expect(names(holder, { leaves: [maricelAway({ reliever: ramon })] })).toBeNull();
  });

  it("RA3: the default reliever must qualify too; the holder named as their own reliever is nobody", () => {
    const leaves = [maricelAway({ reliever: null })];
    expect(names(withDefault(maricel, liza), { leaves })).toBeNull();
    expect(names(withDefault(maricel, ramon), { leaves })).toBeNull();
    expect(names(withDefault(maricel, maricel), { leaves })).toBeNull();
    expect(names(maricel, { leaves: [maricelAway({ reliever: maricel })] })).toBeNull();
    // Spelled differently, still the same department
    const respelled = { ...paolo, department: " hr " };
    expect(
      names(maricel, { leaves: [maricelAway()], people: replace(PEOPLE, respelled) }),
    ).toBe("Paolo Garcia");
  });

  it("RA5 (decided dd): never for a holder in the Board, whoever the leave or the default names", () => {
    const clerk = person("Cora Clerk", "Board", "Clerk");
    const people = [...PEOPLE, clerk];
    for (const holder of [celia, gregorio]) {
      const leaves = [leaveOf(holder, "2026-12-08", "2026-12-08", { reliever: clerk })];
      expect(names(withDefault(holder, clerk), { people, leaves })).toBeNull();
    }
    expect(relieverOf(null, contextFor())).toBeNull();
  });
});

describe("stepActor: who acts for a stage today (FC1, FC9, RA1 to RA5)", () => {
  const leaves = [maricelAway()];
  const actor = (stage, filer, extra) => {
    const { holder, actor: who, relieving } = stepActor(
      stage,
      filer,
      contextFor(extra),
    );
    return [holder?.name ?? null, who?.name ?? null, relieving];
  };

  it("the holder, when they can act", () => {
    expect(actor(STAGES.HR_HEAD, filerOf(rowena), {})).toEqual([
      "Maricel Santos",
      "Maricel Santos",
      false,
    ]);
  });

  it("example 6: the holder on an Approved leave today, and the reliever named on it acts for them", () => {
    for (const todayKey of ["2026-12-07", "2026-12-08", "2026-12-09"]) {
      expect(actor(STAGES.HR_HEAD, filerOf(rowena), { leaves, todayKey })).toEqual([
        "Maricel Santos",
        "Paolo Garcia",
        true,
      ]);
    }
    // Back on Dec 10
    expect(
      actor(STAGES.HR_HEAD, filerOf(rowena), { leaves, todayKey: "2026-12-10" }),
    ).toEqual(["Maricel Santos", "Maricel Santos", false]);
  });

  it("example 6b: her leave names none, and her default reliever acts", () => {
    expect(
      actor(STAGES.HR_HEAD, filerOf(rowena), {
        people: replace(PEOPLE, withDefault(maricel, angelica)),
        leaves: [maricelAway({ reliever: null })],
      }),
    ).toEqual(["Maricel Santos", "Angelica Ramos", true]);
  });

  it("RA1 reach (decision 3, decided cc): every filing step the holder has; an approver's reliever takes step 1", () => {
    // The HR head's reliever: step 1 of HR staff too
    expect(actor(STAGES.HEAD, filerOf(angelica), { leaves })).toEqual([
      "Maricel Santos",
      "Paolo Garcia",
      true,
    ]);
    // Rowena's approver Tomas on leave, naming Ramon
    const tomas = person("Tomas Lim", "Operations", "Foreman");
    expect(
      actor(STAGES.APPROVER, filerOf(rowena, { approverId: tomas.userId }), {
        people: [...PEOPLE, tomas],
        leaves: [leaveOf(tomas, "2026-12-08", "2026-12-08", { reliever: ramon })],
      }),
    ).toEqual(["Tomas Lim", "Ramon Domingo", true]);
  });

  it("example 7: nobody, and the step waits, when her leave names none and she has no default reliever", () => {
    expect(
      actor(STAGES.HR_HEAD, filerOf(rowena), {
        leaves: [maricelAway({ reliever: null })],
      }),
    ).toEqual(["Maricel Santos", null, false]);
  });

  it("RA4 (Dec 3 answer 6, example 16): nobody when the reliever is on leave too; nothing passes on to their own reliever", () => {
    const both = [
      ...leaves,
      leaveOf(paolo, "2026-12-08", "2026-12-08", { reliever: angelica }),
    ];
    const people = replace(PEOPLE, withDefault(paolo, angelica));
    expect(actor(STAGES.HR_HEAD, filerOf(rowena), { people, leaves: both })).toEqual([
      "Maricel Santos",
      null,
      false,
    ]);
    // Dec 9: Paolo is back and acts again
    expect(
      actor(STAGES.HR_HEAD, filerOf(rowena), {
        people,
        leaves: both,
        todayKey: "2026-12-09",
      }),
    ).toEqual(["Maricel Santos", "Paolo Garcia", true]);
  });

  it("RA1 (example 17): a Pending or Disapproved leave doesn't keep anyone from acting", () => {
    for (const status of ["Pending", "Disapproved"]) {
      expect(
        actor(STAGES.HR_HEAD, filerOf(rowena), {
          leaves: [maricelAway({ status, reliever: paolo })],
        }),
      ).toEqual(["Maricel Santos", "Maricel Santos", false]);
    }
  });

  it("FC1, RA4: never the filer; example 8, the reliever who filed, leaves nobody", () => {
    // Paolo files while he is the reliever on Maricel's leave
    expect(actor(STAGES.HR_HEAD, filerOf(paolo), { leaves })).toEqual([
      "Maricel Santos",
      null,
      false,
    ]);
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

  it("example 11, RA5 (Dec 3 answer 4): no reliever for the Vice President or the President; the President acts for the VP (Question 3)", () => {
    const clerk = person("Cora Clerk", "Board", "Clerk");
    const away = (holder) => ({
      people: [...replace(PEOPLE, withDefault(holder, clerk)), clerk],
      leaves: [leaveOf(holder, "2026-12-08", "2026-12-08", { reliever: clerk })],
    });
    expect(actor(STAGES.VICE_PRESIDENT, filerOf(rowena), away(celia))).toEqual([
      "Celia Navarro",
      "Gregorio Esguerra",
      true,
    ]);
    expect(actor(STAGES.PRESIDENT, filerOf(rowena), away(gregorio))).toEqual([
      "Gregorio Esguerra",
      null,
      false,
    ]);
  });

  it("Question 3: the President acts for the VP only while she is on an Approved leave and he can act", () => {
    const pending = leaveOf(celia, "2026-12-08", "2026-12-08", { status: "Pending" });
    expect(actor(STAGES.VICE_PRESIDENT, filerOf(rowena), { leaves: [pending] })).toEqual([
      "Celia Navarro",
      "Celia Navarro",
      false,
    ]);
    const bothAway = [
      leaveOf(celia, "2026-12-08", "2026-12-08"),
      leaveOf(gregorio, "2026-12-08", "2026-12-08"),
    ];
    expect(actor(STAGES.VICE_PRESIDENT, filerOf(rowena), { leaves: bothAway })).toEqual([
      "Celia Navarro",
      null,
      false,
    ]);
    // The President's own filing never reaches the VP step; a filer can't decide anyway
    const celiaAway = [leaveOf(celia, "2026-12-08", "2026-12-08")];
    expect(actor(STAGES.VICE_PRESIDENT, filerOf(gregorio), { leaves: celiaAway })).toEqual([
      "Celia Navarro",
      null,
      false,
    ]);
  });

  it("RA5 (decided dd): checked by stage, so a Vice President recorded under HR gets no reliever either (the President acts for her)", () => {
    const hrVp = { ...celia, department: "HR" };
    expect(
      actor(STAGES.VICE_PRESIDENT, filerOf(rowena), {
        people: replace(PEOPLE, withDefault(hrVp, angelica)),
        leaves: [leaveOf(celia, "2026-12-08", "2026-12-08", { reliever: paolo })],
      }),
    ).toEqual(["Celia Navarro", "Gregorio Esguerra", true]);
  });
});
