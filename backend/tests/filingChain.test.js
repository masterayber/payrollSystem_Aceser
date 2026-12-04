// The filing chain (approvers and roles plan, PRs R2 and R3b; utils/filingChain.js):
// every row of the chain table (2.2) and the filing column of the worked examples (2.7,
// rows 1 to 14 and 16 to 19) as pure data, FC1 to FC4 (asked once, at build and at a
// decision), FC9 (a step nobody can act on waits; a filing is never refused for it) and
// RA1 to RA7 (revision 7: the reliever on the holder's Approved leave, else their
// default reliever, acts for them, and the step records for whom). Leave and overtime
// take the same chain. Nothing calls these yet: the routes come in F1, the switch in F2.
const mongoose = require("mongoose");

const { STAGES } = require("../config/approvals");
const {
  CHAIN_KINDS,
  chainKind,
  buildFilingChain,
  waitingFilingStep,
  decideFilingStep,
} = require("../utils/filingChain");

const id = () => new mongoose.Types.ObjectId();
const day = (key) => new Date(`${key}T00:00:00Z`);
const { APPROVER, HEAD, HR_HEAD, VICE_PRESIDENT, PRESIDENT } = STAGES;

// ---- The sample company (2.7) ----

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
const paolo = person("Paolo Garcia", "HR", "HR Staff");
const ramon = person("Ramon Domingo", "Operations", "Project In-Charge");
const rowena = person("Rowena Aquino", "Operations", "Foreman");
const arnel = person("Arnel Reyes", "Procurement", "Procurement Head");
const carlo = person("Carlo Mercado", "Procurement", "Procurement Staff");
const mia = person("Mia Cruz", "Marketing", "Staff");
const clerk = person("Cora Clerk", "Board", "Clerk");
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
  clerk,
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

const NOW = new Date("2026-12-08T02:00:00Z");
const contextFor = (extra = {}) => ({
  people: PEOPLE,
  dropdown: DROPDOWN,
  leaves: [],
  todayKey: "2026-12-08",
  now: NOW,
  ...extra,
});
const filerOf = (who, extra = {}) => ({
  userId: who.userId,
  department: who.department,
  position: who.position,
  ...extra,
});
const asCaller = ({ userId }) => ({ _id: userId, role: "Employee" });
const replace = (people, ...changed) =>
  people.map(
    (one) => changed.find((other) => other.userId === one.userId) ?? one,
  );
// A leave of `who`: Approved unless `status` says otherwise, naming `reliever` when
// given (null: names none; no key: no field, as before F1)
const approvedLeave = (who, from, to, { status = "Approved", ...rest } = {}) => ({
  userId: who.userId,
  status,
  startDate: day(from),
  endDate: day(to),
  ...("reliever" in rest ? { relieverId: rest.reliever?.userId ?? null } : {}),
});
// The holder with a default reliever (Settings > Approvers)
const withDefault = (holder, reliever) => ({
  ...holder,
  relieverId: reliever.userId,
});

// A filing just sent, as F1 will save it
const filed = (filer, context = contextFor()) => ({
  status: "Pending",
  ...buildFilingChain(filer, context),
});
// The filing after a decision that must have gone through
const decide = (filing, filer, who, decision, context = contextFor()) => {
  const result = decideFilingStep(filing, filer, asCaller(who), decision, context);
  expect(result).not.toBeNull();
  const { done, ...fields } = result;
  return { ...filing, ...fields, done };
};
const approve = (filing, filer, who, context) =>
  decide(filing, filer, who, "Approved", context);
const stagesOf = ({ steps }) => steps.map(({ stage }) => stage);
const statusesOf = ({ steps }) => steps.map(({ status }) => status);
// Who acts for the waiting step now, by name (null: nobody)
const waitingFor = (filing, filer, context = contextFor()) =>
  waitingFilingStep(filing, filer, context)?.actor?.name ?? null;

// ---- 2.2: the chain table ----

describe("the chain table (2.2, FC3): built when sent, as stages only", () => {
  it.each([
    ["an employee of another department", rowena, CHAIN_KINDS.REGULAR, [HEAD, HR_HEAD, VICE_PRESIDENT]],
    ["a probationary employee", carlo, CHAIN_KINDS.REGULAR, [HEAD, HR_HEAD, VICE_PRESIDENT]],
    ["a department with no head", mia, CHAIN_KINDS.REGULAR, [HEAD, HR_HEAD, VICE_PRESIDENT]],
    ["an HR employee (head and HR head are one step, FC4)", angelica, CHAIN_KINDS.HR, [HR_HEAD, VICE_PRESIDENT]],
    ["a department head", ramon, CHAIN_KINDS.HEAD, [VICE_PRESIDENT]],
    ["another department head", arnel, CHAIN_KINDS.HEAD, [VICE_PRESIDENT]],
    ["the HR head", maricel, CHAIN_KINDS.HR_HEAD, [VICE_PRESIDENT]],
    ["a blank department (decided d)", person("Bea Blank", "  ", "Staff"), CHAIN_KINDS.NO_DEPARTMENT, [HR_HEAD, VICE_PRESIDENT]],
    ["a Board member (decided d)", clerk, CHAIN_KINDS.BOARD, [PRESIDENT]],
    ["the Vice President (decision 14: the President)", celia, CHAIN_KINDS.VICE_PRESIDENT, [PRESIDENT]],
    ["the President (decision 14: the Filing page)", gregorio, CHAIN_KINDS.PRESIDENT, []],
  ])("%s", (_, who, kind, stages) => {
    const context = contextFor();
    expect(chainKind(filerOf(who), context)).toBe(kind);
    const built = buildFilingChain(filerOf(who), context);
    expect(stagesOf(built)).toEqual(stages);
    expect(statusesOf(built)).toEqual(
      stages.map((_, index) => (index === 0 ? "Pending" : "Waiting")),
    );
    expect(built.step).toBe(stages.length > 0 ? 1 : 0);
  });

  it("decision 2 A: an approver who counts takes the head's place as step 1", () => {
    const context = contextFor();
    const ofRowena = filerOf(rowena, { approverId: person("x", "y", "z").userId });
    // Not an Active colleague: the head stays step 1
    expect(stagesOf(buildFilingChain(ofRowena, context))).toEqual([
      HEAD,
      HR_HEAD,
      VICE_PRESIDENT,
    ]);
    const tomas = person("Tomas Lim", "Operations", "Foreman");
    const people = [...PEOPLE, tomas];
    expect(
      stagesOf(
        buildFilingChain(
          filerOf(rowena, { approverId: tomas.userId }),
          contextFor({ people }),
        ),
      ),
    ).toEqual([APPROVER, HR_HEAD, VICE_PRESIDENT]);
    expect(
      stagesOf(buildFilingChain(filerOf(angelica, { approverId: paolo.userId }), context)),
    ).toEqual([APPROVER, HR_HEAD, VICE_PRESIDENT]);
  });

  it("decided v and AP5: no approver for a head, the HR head or a Board member, even one stored", () => {
    const context = contextFor();
    for (const [who, approverId, stages] of [
      [ramon, rowena.userId, [VICE_PRESIDENT]],
      [maricel, paolo.userId, [VICE_PRESIDENT]],
      [clerk, celia.userId, [PRESIDENT]],
    ]) {
      expect(
        stagesOf(buildFilingChain(filerOf(who, { approverId }), context)),
      ).toEqual(stages);
    }
  });

  it("the title counts before the department; a resigned former holder has no title", () => {
    const vp = { ...celia, department: "HR" };
    expect(
      chainKind(filerOf(vp), contextFor({ people: replace(PEOPLE, vp) })),
    ).toBe(CHAIN_KINDS.VICE_PRESIDENT);
    const former = person("Fe Former", "Operations", "Vice President");
    expect(chainKind(filerOf(former), contextFor())).toBe(CHAIN_KINDS.REGULAR);
  });

  it("finds heads and HR however the department is spelled", () => {
    const context = contextFor();
    expect(chainKind(filerOf(rowena, { department: " OPERATIONS " }), context)).toBe(
      CHAIN_KINDS.REGULAR,
    );
    expect(chainKind(filerOf(angelica, { department: "hr" }), context)).toBe(
      CHAIN_KINDS.HR,
    );
    expect(chainKind(filerOf(ramon, { department: "operations" }), context)).toBe(
      CHAIN_KINDS.HEAD,
    );
    expect(chainKind(filerOf(clerk, { department: " board" }), context)).toBe(
      CHAIN_KINDS.BOARD,
    );
  });

  it("FC9: never refused, whoever is missing; the missing step waits", () => {
    const empty = contextFor({ people: [], dropdown: { departments: [] } });
    expect(buildFilingChain(filerOf(rowena), empty)).toEqual({
      steps: [
        { stage: HEAD, status: "Pending" },
        { stage: HR_HEAD, status: "Waiting" },
        { stage: VICE_PRESIDENT, status: "Waiting" },
      ],
      step: 1,
    });
    // Marketing has no head: step 1 waits for nobody
    const ofMia = filerOf(mia);
    const filing = filed(ofMia);
    expect(waitingFilingStep(filing, ofMia, contextFor())).toEqual({
      step: 1,
      stage: HEAD,
      holder: null,
      actor: null,
      actingFor: null,
    });
  });

  it("an HR employee while HR has no head: HR head, then the Vice President, the first waiting", () => {
    const context = contextFor({ dropdown: { ...DROPDOWN, departmentHeads: {} } });
    const ofAngelica = filerOf(angelica);
    expect(chainKind(ofAngelica, context)).toBe(CHAIN_KINDS.HR);
    const filing = filed(ofAngelica, context);
    expect(stagesOf(filing)).toEqual([HR_HEAD, VICE_PRESIDENT]);
    expect(waitingFor(filing, ofAngelica, context)).toBeNull();
  });
});

// ---- 2.7: the worked examples, filing column ----

describe("the worked examples (2.7, filing column)", () => {
  it("1: Rowena's VL: Ramon, then Maricel, then Celia; Approved only at Celia's click", () => {
    const filer = filerOf(rowena);
    let filing = filed(filer);
    expect(waitingFor(filing, filer)).toBe("Ramon Domingo");
    filing = approve(filing, filer, ramon);
    expect(filing).toMatchObject({ status: "Pending", step: 2, done: false });
    expect(waitingFor(filing, filer)).toBe("Maricel Santos");
    filing = approve(filing, filer, maricel);
    expect(filing).toMatchObject({ status: "Pending", step: 3, done: false });
    expect(waitingFor(filing, filer)).toBe("Celia Navarro");
    filing = approve(filing, filer, celia);
    expect(filing).toMatchObject({ status: "Approved", step: 3, done: true });
    expect(filing.steps).toEqual([
      { stage: HEAD, status: "Approved", decidedBy: ramon.userId, decidedAt: NOW, via: "Approvals" },
      { stage: HR_HEAD, status: "Approved", decidedBy: maricel.userId, decidedAt: NOW, via: "Approvals" },
      { stage: VICE_PRESIDENT, status: "Approved", decidedBy: celia.userId, decidedAt: NOW, via: "Approvals" },
    ]);
    expect(waitingFilingStep(filing, filer, contextFor())).toBeNull();
  });

  it("2: Rowena's overtime, Ramon disapproves: it ends, Maricel and Celia not reached", () => {
    const filer = filerOf(rowena);
    const filing = decide(filed(filer), filer, ramon, "Disapproved");
    expect(filing).toMatchObject({ status: "Disapproved", step: 1, done: true });
    expect(statusesOf(filing)).toEqual(["Disapproved", "Waiting", "Waiting"]);
    expect(filing.steps[0]).toMatchObject({ decidedBy: ramon.userId, via: "Approvals" });
    expect(waitingFilingStep(filing, filer, contextFor())).toBeNull();
  });

  it("FC7: a disapproval at a later step ends it too", () => {
    const filer = filerOf(rowena);
    const atStep2 = approve(filed(filer), filer, ramon);
    const filing = decide(atStep2, filer, maricel, "Disapproved");
    expect(filing).toMatchObject({ status: "Disapproved", step: 2, done: true });
    expect(statusesOf(filing)).toEqual(["Approved", "Disapproved", "Waiting"]);
  });

  it("3: Angelica (HR staff): Maricel once, as head and HR head, then Celia", () => {
    const filer = filerOf(angelica);
    let filing = filed(filer);
    expect(stagesOf(filing)).toEqual([HR_HEAD, VICE_PRESIDENT]);
    expect(waitingFor(filing, filer)).toBe("Maricel Santos");
    filing = approve(filing, filer, maricel);
    expect(waitingFor(filing, filer)).toBe("Celia Navarro");
    expect(approve(filing, filer, celia)).toMatchObject({ status: "Approved", step: 2 });
  });

  it("4: Angelica with approver Paolo: Paolo, then Maricel, then Celia", () => {
    const filer = filerOf(angelica, { approverId: paolo.userId });
    let filing = filed(filer);
    const names = [];
    while (filing.status === "Pending") {
      const name = waitingFor(filing, filer);
      names.push(name);
      filing = approve(filing, filer, PEOPLE.find((one) => one.name === name));
    }
    expect(names).toEqual(["Paolo Garcia", "Maricel Santos", "Celia Navarro"]);
    expect(filing.status).toBe("Approved");
  });

  it("5 (FC4 at a decision, decision 1): Angelica with approver Maricel: asked once, then Celia", () => {
    const filer = filerOf(angelica, { approverId: maricel.userId });
    let filing = filed(filer);
    expect(stagesOf(filing)).toEqual([APPROVER, HR_HEAD, VICE_PRESIDENT]);
    filing = approve(filing, filer, maricel);
    expect(filing).toMatchObject({ status: "Pending", step: 3, done: false });
    expect(filing.steps.slice(0, 2)).toEqual([
      { stage: APPROVER, status: "Approved", decidedBy: maricel.userId, decidedAt: NOW, via: "Approvals" },
      {
        stage: HR_HEAD,
        status: "Approved",
        skipReason: "same person",
        decidedBy: maricel.userId,
        decidedAt: NOW,
        via: "Approvals",
      },
    ]);
    expect(waitingFor(filing, filer)).toBe("Celia Navarro");
  });

  describe("6 to 8 and 16 to 19: Maricel on an Approved leave Dec 7 to 9 (RA1 to RA7)", () => {
    const herLeave = (extra = { reliever: paolo }) =>
      approvedLeave(maricel, "2026-12-07", "2026-12-09", extra);
    const on = (todayKey, { people = PEOPLE, leaves = [herLeave()] } = {}) =>
      contextFor({ people, leaves, todayKey, now: day(todayKey) });

    it("6: her leave names Paolo: Ramon (Dec 7), Paolo for Maricel (Dec 8), Celia", () => {
      const filer = filerOf(rowena);
      let filing = approve(filed(filer, on("2026-12-07")), filer, ramon, on("2026-12-07"));
      expect(waitingFilingStep(filing, filer, on("2026-12-08"))).toMatchObject({
        step: 2,
        stage: HR_HEAD,
        holder: { name: "Maricel Santos" },
        actor: { name: "Paolo Garcia" },
        actingFor: { name: "Maricel Santos" },
      });
      // Maricel herself can't act while away
      expect(
        decideFilingStep(filing, filer, asCaller(maricel), "Approved", on("2026-12-08")),
      ).toBeNull();
      filing = approve(filing, filer, paolo, on("2026-12-08"));
      // RA7: the reliever decided, for the holder
      expect(filing.steps[1]).toEqual({
        stage: HR_HEAD,
        status: "Approved",
        decidedBy: paolo.userId,
        decidedAt: day("2026-12-08"),
        via: "Approvals",
        actingFor: maricel.userId,
      });
      expect(waitingFor(filing, filer, on("2026-12-08"))).toBe("Celia Navarro");
      expect(approve(filing, filer, celia, on("2026-12-08")).status).toBe("Approved");
    });

    it("6b: her leave names none and her default reliever is Angelica: Ramon, Angelica for Maricel, Celia", () => {
      const people = replace(PEOPLE, withDefault(maricel, angelica));
      const leaves = [herLeave({ reliever: null })];
      const filer = filerOf(rowena);
      const atStep2 = approve(filed(filer), filer, ramon);
      const context = on("2026-12-08", { people, leaves });
      expect(waitingFilingStep(atStep2, filer, context)).toMatchObject({
        actor: { name: "Angelica Ramos" },
        actingFor: { name: "Maricel Santos" },
      });
      // Paolo, named on no leave, can't
      expect(decideFilingStep(atStep2, filer, asCaller(paolo), "Approved", context)).toBeNull();
      const filing = approve(atStep2, filer, angelica, context);
      expect(filing.steps[1]).toMatchObject({
        decidedBy: angelica.userId,
        actingFor: maricel.userId,
      });
      expect(waitingFor(filing, filer, context)).toBe("Celia Navarro");
      // A leave with no field at all (filed before F1) reads the same
      expect(
        waitingFor(atStep2, filer, on("2026-12-08", { people, leaves: [herLeave({})] })),
      ).toBe("Angelica Ramos");
    });

    it("7: her leave names none and she has no default reliever: step 2 waits until she is back on Dec 10 (FC9)", () => {
      const leaves = [herLeave({ reliever: null })];
      const filer = filerOf(rowena);
      const filing = approve(filed(filer), filer, ramon);
      for (const key of ["2026-12-07", "2026-12-08", "2026-12-09"]) {
        expect(waitingFilingStep(filing, filer, on(key, { leaves }))).toMatchObject({
          step: 2,
          holder: { name: "Maricel Santos" },
          actor: null,
          actingFor: null,
        });
        for (const who of [maricel, paolo, angelica, ramon, celia]) {
          expect(
            decideFilingStep(filing, filer, asCaller(who), "Approved", on(key, { leaves })),
          ).toBeNull();
        }
      }
      expect(waitingFor(filing, filer, on("2026-12-10", { leaves }))).toBe("Maricel Santos");
    });

    it("RA1: the reliever acts only on her leave days", () => {
      const filer = filerOf(rowena);
      const filing = approve(filed(filer), filer, ramon);
      expect(waitingFor(filing, filer, on("2026-12-06"))).toBe("Maricel Santos");
      expect(waitingFor(filing, filer, on("2026-12-07"))).toBe("Paolo Garcia");
      expect(waitingFor(filing, filer, on("2026-12-09"))).toBe("Paolo Garcia");
      expect(waitingFor(filing, filer, on("2026-12-10"))).toBe("Maricel Santos");
      expect(
        decideFilingStep(filing, filer, asCaller(paolo), "Approved", on("2026-12-10")),
      ).toBeNull();
    });

    it("decision 3: the reliever takes step 1 of the HR staff's filings too", () => {
      const filer = filerOf(angelica);
      const filing = approve(filed(filer, on("2026-12-08")), filer, paolo, on("2026-12-08"));
      expect(filing.steps[0]).toMatchObject({ decidedBy: paolo.userId, actingFor: maricel.userId });
      expect(waitingFor(filing, filer, on("2026-12-08"))).toBe("Celia Navarro");
    });

    it("8: Paolo files while he is the reliever on her leave: nobody can act on step 1, it waits", () => {
      const filer = filerOf(paolo);
      const filing = filed(filer, on("2026-12-08"));
      expect(stagesOf(filing)).toEqual([HR_HEAD, VICE_PRESIDENT]);
      expect(waitingFilingStep(filing, filer, on("2026-12-08"))).toMatchObject({
        holder: { name: "Maricel Santos" },
        actor: null,
      });
      expect(
        decideFilingStep(filing, filer, asCaller(paolo), "Approved", on("2026-12-08")),
      ).toBeNull();
    });

    it("16: Paolo's own VL on Dec 8, approved later, naming Angelica: Dec 8 waits (nothing passes on), Dec 9 Paolo acts", () => {
      const leaves = [
        herLeave(),
        approvedLeave(paolo, "2026-12-08", "2026-12-08", { reliever: angelica }),
      ];
      const people = replace(PEOPLE, withDefault(paolo, angelica));
      const filer = filerOf(rowena);
      const filing = approve(filed(filer), filer, ramon);
      expect(waitingFilingStep(filing, filer, on("2026-12-08", { people, leaves }))).toMatchObject({
        holder: { name: "Maricel Santos" },
        actor: null,
      });
      for (const who of [angelica, paolo, maricel]) {
        expect(
          decideFilingStep(filing, filer, asCaller(who), "Approved", on("2026-12-08", { people, leaves })),
        ).toBeNull();
      }
      expect(waitingFor(filing, filer, on("2026-12-09", { people, leaves }))).toBe("Paolo Garcia");
    });

    it("17: her leave still Pending on Dec 8: Maricel holds step 2 herself; Paolo can't act", () => {
      const leaves = [herLeave({ status: "Pending", reliever: paolo })];
      const filer = filerOf(rowena);
      const filing = approve(filed(filer), filer, ramon);
      const context = on("2026-12-08", { leaves });
      expect(waitingFilingStep(filing, filer, context)).toMatchObject({
        actor: { name: "Maricel Santos" },
        actingFor: null,
      });
      expect(decideFilingStep(filing, filer, asCaller(paolo), "Approved", context)).toBeNull();
      expect(approve(filing, filer, maricel, context).steps[1]).not.toHaveProperty("actingFor");
    });

    it("18 (FC4, RA7): Angelica's approver Paolo, also the reliever on Maricel's leave, approves both steps in one action", () => {
      const filer = filerOf(angelica, { approverId: paolo.userId });
      const filing = approve(filed(filer, on("2026-12-08")), filer, paolo, on("2026-12-08"));
      expect(filing.step).toBe(3);
      expect(filing.steps[0]).not.toHaveProperty("actingFor");
      expect(filing.steps[1]).toMatchObject({
        stage: HR_HEAD,
        status: "Approved",
        skipReason: "same person",
        decidedBy: paolo.userId,
        actingFor: maricel.userId,
      });
      expect(waitingFor(filing, filer, on("2026-12-08"))).toBe("Celia Navarro");
    });

    it("19 (RA3, Dec 3 question 1): Paolo resigns or moves department during her leave: step 2 waits, no fallback to her default reliever", () => {
      const filer = filerOf(rowena);
      const filing = approve(filed(filer), filer, ramon);
      const movedPaolo = { ...paolo, department: "Operations" };
      for (const people of [
        // Resigned Dec 7: no longer among the Active people
        replace(PEOPLE, withDefault(maricel, angelica)).filter((one) => one !== paolo),
        replace(PEOPLE, withDefault(maricel, angelica), movedPaolo),
      ]) {
        const context = on("2026-12-08", { people });
        expect(waitingFilingStep(filing, filer, context)).toMatchObject({
          holder: { name: "Maricel Santos" },
          actor: null,
          actingFor: null,
        });
        for (const who of [angelica, movedPaolo, maricel]) {
          expect(decideFilingStep(filing, filer, asCaller(who), "Approved", context)).toBeNull();
        }
      }
    });
  });

  it("9: Ramon (Operations head), own leave: Celia only", () => {
    const filer = filerOf(ramon);
    const filing = filed(filer);
    expect(waitingFor(filing, filer)).toBe("Celia Navarro");
    expect(approve(filing, filer, celia)).toMatchObject({ status: "Approved", step: 1, done: true });
  });

  it("10: Maricel (HR head), own leave: Celia only", () => {
    const filer = filerOf(maricel);
    const filing = filed(filer);
    expect(stagesOf(filing)).toEqual([VICE_PRESIDENT]);
    expect(waitingFor(filing, filer)).toBe("Celia Navarro");
  });

  it("11 (RA5, Question 3): Celia away on a leave naming a reliever when Rowena's step 3 comes up: her reliever doesn't approve; the President decides in her place", () => {
    const filer = filerOf(rowena);
    const atStep3 = approve(approve(filed(filer), filer, ramon), filer, maricel);
    const people = replace([...PEOPLE], withDefault(celia, clerk));
    const context = contextFor({
      people,
      leaves: [approvedLeave(celia, "2026-12-08", "2026-12-08", { reliever: clerk })],
    });
    expect(waitingFilingStep(atStep3, filer, context)).toMatchObject({
      step: 3,
      holder: { name: "Celia Navarro" },
      actor: { name: "Gregorio Esguerra" },
      actingFor: { name: "Celia Navarro" },
    });
    for (const who of [clerk, celia]) {
      expect(decideFilingStep(atStep3, filer, asCaller(who), "Approved", context)).toBeNull();
    }
    const done = approve(atStep3, filer, gregorio, context);
    expect(done.status).toBe("Approved");
    expect(done.steps[2]).toMatchObject({ decidedBy: gregorio.userId, actingFor: celia.userId });
  });

  it("11b (Question 3): the President away too, or Celia away without an Approved leave: the step waits", () => {
    const filer = filerOf(rowena);
    const atStep3 = approve(approve(filed(filer), filer, ramon), filer, maricel);
    const bothAway = contextFor({
      leaves: [
        approvedLeave(celia, "2026-12-08", "2026-12-08"),
        approvedLeave(gregorio, "2026-12-07", "2026-12-09"),
      ],
    });
    expect(waitingFor(atStep3, filer, bothAway)).toBeNull();
    const pending = contextFor({
      leaves: [approvedLeave(celia, "2026-12-08", "2026-12-08", { status: "Pending" })],
    });
    expect(waitingFor(atStep3, filer, pending)).toBe("Celia Navarro");
  });

  it("12: Carlo (probationary, Procurement): Arnel, then Maricel, then Celia", () => {
    const filer = filerOf(carlo);
    let filing = filed(filer);
    const names = [];
    while (filing.status === "Pending") {
      const name = waitingFor(filing, filer);
      names.push(name);
      filing = approve(filing, filer, PEOPLE.find((one) => one.name === name));
    }
    expect(names).toEqual(["Arnel Reyes", "Maricel Santos", "Celia Navarro"]);
  });

  it("13: Liza resigned; a filing of hers still Pending keeps its chain", () => {
    const filer = filerOf(liza);
    const filing = { status: "Pending", steps: buildFilingChain(filer, contextFor()).steps, step: 1 };
    expect(stagesOf(filing)).toEqual([HR_HEAD, VICE_PRESIDENT]);
    expect(waitingFor(filing, filer)).toBe("Maricel Santos");
  });

  it("14 (decision 14): the Vice President's own go to the President", () => {
    const filer = filerOf(celia);
    const filing = filed(filer);
    expect(stagesOf(filing)).toEqual([PRESIDENT]);
    expect(waitingFor(filing, filer)).toBe("Gregorio Esguerra");
    expect(approve(filing, filer, gregorio).status).toBe("Approved");
  });

  it("14 (decision 14): the President's own: no chain, nothing to decide here (the Filing page)", () => {
    const filer = filerOf(gregorio);
    const filing = filed(filer);
    expect(filing).toEqual({ status: "Pending", steps: [], step: 0 });
    expect(waitingFilingStep(filing, filer, contextFor())).toBeNull();
    expect(
      decideFilingStep(filing, filer, asCaller(gregorio), "Approved", contextFor()),
    ).toBeNull();
  });
});

// ---- FC1 to FC4 beyond the examples ----

describe("who acts, worked out at each decision (FC1, FC3)", () => {
  it("a new head takes over a waiting step at once; the old one no longer can", () => {
    const filer = filerOf(rowena);
    const filing = filed(filer);
    const tomas = person("Tomas Lim", "Operations", "Foreman");
    const context = contextFor({
      people: [...PEOPLE, tomas],
      dropdown: {
        ...DROPDOWN,
        departmentHeads: { ...DROPDOWN.departmentHeads, Operations: tomas.userId },
      },
    });
    expect(waitingFor(filing, filer, context)).toBe("Tomas Lim");
    expect(decideFilingStep(filing, filer, asCaller(ramon), "Approved", context)).toBeNull();
    expect(approve(filing, filer, tomas, context).step).toBe(2);
  });

  it("decided g: an approver set or cleared after the send takes or gives back step 1 at once", () => {
    const tomas = person("Tomas Lim", "Operations", "Foreman");
    const context = contextFor({ people: [...PEOPLE, tomas] });
    const filing = filed(filerOf(rowena), context);
    expect(stagesOf(filing)[0]).toBe(HEAD);
    expect(waitingFor(filing, filerOf(rowena, { approverId: tomas.userId }), context)).toBe(
      "Tomas Lim",
    );
    const withApprover = filed(filerOf(rowena, { approverId: tomas.userId }), context);
    expect(stagesOf(withApprover)[0]).toBe(APPROVER);
    expect(waitingFor(withApprover, filerOf(rowena), context)).toBe("Ramon Domingo");
  });

  it("FC1: a holder who resigned can't act, and no reliever acts for them", () => {
    const filer = filerOf(rowena);
    const filing = filed(filer);
    // Ramon resigned during his Approved leave, which named Tomas
    const tomas = person("Tomas Lim", "Operations", "Foreman");
    const context = contextFor({
      people: [...PEOPLE.filter((one) => one !== ramon), tomas],
      leaves: [approvedLeave(ramon, "2026-12-07", "2026-12-09", { reliever: tomas })],
    });
    expect(waitingFilingStep(filing, filer, context)).toMatchObject({ holder: null, actor: null });
  });

  it("FC1: someone made the filer's head while it waits can't decide their own filing", () => {
    const filer = filerOf(rowena);
    const filing = filed(filer);
    const context = contextFor({
      dropdown: {
        ...DROPDOWN,
        departmentHeads: { ...DROPDOWN.departmentHeads, Operations: rowena.userId },
      },
    });
    expect(waitingFilingStep(filing, filer, context)).toMatchObject({
      holder: { name: "Rowena Aquino" },
      actor: null,
    });
    expect(decideFilingStep(filing, filer, asCaller(rowena), "Approved", context)).toBeNull();
  });

  it("FC4: the Vice President who is also the HR head approves both steps, and the filing, at once", () => {
    const both = { ...maricel, position: "Vice President" };
    const people = replace(
      PEOPLE.map((one) => (one === celia ? { ...celia, position: "Adviser" } : one)),
      both,
    );
    const context = contextFor({ people });
    const filer = filerOf(rowena);
    const filing = approve(approve(filed(filer, context), filer, ramon, context), filer, both, context);
    expect(filing).toMatchObject({ status: "Approved", step: 3, done: true });
    expect(filing.steps.map(({ skipReason }) => skipReason ?? null)).toEqual([
      null,
      null,
      "same person",
    ]);
  });

  it("FC4 checks only the very next step: someone who holds a later step is asked again there", () => {
    // Ramon made the Vice President as well: step 1 and step 3, Maricel in between
    const vpRamon = { ...ramon, position: "Vice President" };
    const people = replace(
      PEOPLE.map((one) => (one === celia ? { ...celia, position: "Adviser" } : one)),
      vpRamon,
    );
    const context = contextFor({ people });
    const filer = filerOf(rowena);
    let filing = approve(filed(filer, context), filer, vpRamon, context);
    expect(filing.step).toBe(2);
    filing = approve(filing, filer, maricel, context);
    expect(waitingFor(filing, filer, context)).toBe("Ramon Domingo");
  });
});

describe("decideFilingStep refuses to guess (FC5 and FC6 come in F1)", () => {
  const filer = filerOf(rowena);
  const filing = filed(filer);

  it("null for anyone but who acts for the waiting step, and for an unknown decision", () => {
    for (const who of [maricel, celia, gregorio, rowena, arnel]) {
      expect(decideFilingStep(filing, filer, asCaller(who), "Approved", contextFor())).toBeNull();
    }
    for (const decision of ["Pending", "Skipped", "approved", undefined]) {
      expect(decideFilingStep(filing, filer, asCaller(ramon), decision, contextFor())).toBeNull();
    }
    expect(decideFilingStep(filing, filer, undefined, "Approved", contextFor())).toBeNull();
  });

  it("null for a filing already decided, or one with no steps (filed before the switch)", () => {
    for (const status of ["Approved", "Disapproved"]) {
      expect(
        decideFilingStep({ ...filing, status }, filer, asCaller(ramon), "Approved", contextFor()),
      ).toBeNull();
    }
    expect(
      decideFilingStep({ status: "Pending" }, filer, asCaller(ramon), "Approved", contextFor()),
    ).toBeNull();
  });

  it("leaves the loaded filing as it was", () => {
    const before = JSON.stringify(filing);
    decideFilingStep(filing, filer, asCaller(ramon), "Approved", contextFor());
    decideFilingStep(filing, filer, asCaller(ramon), "Disapproved", contextFor());
    expect(JSON.stringify(filing)).toBe(before);
  });
});
