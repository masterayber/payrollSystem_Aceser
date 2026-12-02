// Local sample data: picks the sample company's department heads, by username, and
// changes nothing else. The Board is never stored: the President heads it.
//
// It stops without writing anything unless there is exactly one Vice President and one
// President, and every pick is an Active employee of their department. A department
// that already has a head keeps them, so a head picked in Settings > Manage is never
// replaced.
//
// Run from the project root (it reads MONGO_URI from the root .env):
//   node backend/scripts/seedDepartmentHeads.js           -> dry run, only prints
//   node backend/scripts/seedDepartmentHeads.js --apply   -> saves the heads
//
// Safe to run more than once: after the first --apply there is nothing left to set.

const path = require("path");
const mongoose = require("mongoose");

const Dropdown = require("../models/dropdownOption");
const { ONE_OF_EACH } = require("../config/approvals");
const { findDuplicate } = require("../utils/dropdownValues");
const {
  activeEmployees,
  canStoreHead,
  candidatesFor,
  headOf,
  holdersOf,
} = require("../utils/departmentHeads");

// Department -> username
const HEADS = [
  ["HR", "msantos"],
  ["Operations", "rdomingo"],
  ["Logistics & Procurement", "jbautista"],
  ["Marketing", "kmendoza"],
  ["Accounting", "lcastillo"],
  ["Procurement", "areyes"],
];

const label = ({ name, employeeId, username }) =>
  `${name} (${[employeeId, username].filter(Boolean).join(", ")})`;

// What the script would do, without writing anything:
// { dropdownId, approvers: [{ title, person }], picks: [{ department, person, action }],
// problems }. `action` is "set", "already" (they are the head) or "kept" (someone else
// is, and stays; `person` is then that head). With any problem nothing may be written.
async function planDepartmentHeads() {
  const dropdowns = await Dropdown.find().lean();
  if (dropdowns.length !== 1) {
    return {
      approvers: [],
      picks: [],
      problems: [
        `Expected one dropdown document, found ${dropdowns.length}.`,
      ],
    };
  }
  const [dropdown] = dropdowns;
  const people = await activeEmployees();
  const problems = [];

  const approvers = [];
  for (const title of ONE_OF_EACH) {
    const holders = holdersOf(title, people);
    if (holders.length === 1) {
      approvers.push({ title, person: holders[0] });
    } else {
      const names = holders.map(label).join(", ");
      problems.push(
        `Expected one ${title}, found ${holders.length}${names && `: ${names}`}.`,
      );
    }
  }

  const picks = [];
  for (const [name, username] of HEADS) {
    const department = findDuplicate(dropdown.departments, name);
    if (department === null || !canStoreHead(department)) {
      problems.push(`The ${name} department is not on the list.`);
      continue;
    }
    const current = headOf(dropdown, department, people);
    if (current) {
      const action = current.username === username ? "already" : "kept";
      picks.push({ department, person: current, action });
      continue;
    }
    const person = candidatesFor(department, people).find(
      (candidate) => candidate.username === username,
    );
    if (person) {
      picks.push({ department, person, action: "set" });
    } else {
      problems.push(
        `${username} is not an active employee of the ${department} department.`,
      );
    }
  }

  return { dropdownId: dropdown._id, approvers, picks, problems };
}

// Saves the "set" picks of a plan in one write and answers how many there were. Refuses
// a plan with problems.
async function applyDepartmentHeads(plan) {
  if (plan.problems.length > 0) {
    throw new Error("The plan has problems; nothing was saved.");
  }
  const toSet = plan.picks.filter(({ action }) => action === "set");
  if (toSet.length === 0) return 0;
  await Dropdown.updateOne(
    { _id: plan.dropdownId },
    {
      $set: Object.fromEntries(
        toSet.map(({ department, person }) => [
          `departmentHeads.${department}`,
          person.userId,
        ]),
      ),
    },
  );
  return toSet.length;
}

const ACTION_TEXT = {
  set: "to set",
  already: "already the head",
  kept: "already has this head, kept",
};

// The console lines for a plan
function describePlan({ approvers, picks, problems }) {
  return [
    ...approvers.map(({ title, person }) => `${title}: ${label(person)}`),
    ...picks.map(
      ({ department, person, action }) =>
        `${department}: ${label(person)} - ${ACTION_TEXT[action]}`,
    ),
    ...problems.map((problem) => `PROBLEM: ${problem}`),
  ];
}

// The whole run on the connected database: the console lines, whether it was refused,
// and how many heads were saved. Writes only with `apply: true`.
async function seedDepartmentHeads({ apply = false } = {}) {
  const plan = await planDepartmentHeads();
  const lines = describePlan(plan);
  const toSet = plan.picks.filter(({ action }) => action === "set").length;

  if (plan.problems.length > 0) {
    lines.push("Refused: nothing was saved.");
    return { lines, refused: true, saved: 0 };
  }
  if (toSet === 0) {
    lines.push("Nothing to change.");
    return { lines, refused: false, saved: 0 };
  }
  if (apply !== true) {
    lines.push(
      `Dry run only: ${toSet} head(s) would be set. Re-run with --apply to save them.`,
    );
    return { lines, refused: false, saved: 0 };
  }
  const saved = await applyDepartmentHeads(plan);
  lines.push(`Set ${saved} head(s).`);
  return { lines, refused: false, saved };
}

async function run(apply) {
  if (!process.env.MONGO_URI) {
    console.error("MONGO_URI is not set. Check the root .env file.");
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGO_URI);
  console.log(`Database "${mongoose.connection.name}"`);

  const { lines, refused } = await seedDepartmentHeads({ apply });
  for (const line of lines) console.log(line);

  await mongoose.disconnect();
  if (refused) process.exitCode = 1;
}

if (require.main === module) {
  require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });
  run(process.argv.includes("--apply")).catch(async (err) => {
    console.error("Seed failed:", err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}

module.exports = {
  HEADS,
  planDepartmentHeads,
  applyDepartmentHeads,
  describePlan,
  seedDepartmentHeads,
};
