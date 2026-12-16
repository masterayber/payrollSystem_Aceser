#!/usr/bin/env node
// check:markup, the UI remodel's "same markup" check (plan "2026-12-10 UI remodel
// proposal", decided 13 and rules R1 to R4, R9).
//
// For every .jsx file under frontend/ that differs from `main` (committed or not), it
// compares the file with its copy on main after removing the look attributes
// (className and data-tone), and fails on any other difference: a word, a button, an
// onClick, a prop. It also fails when a class that an element had on main is no longer
// on it, and when a logic file changed (backend/, frontend/src/utils/,
// frontend/src/context/, frontend/src/api.js). Formatting, line breaks and comments
// don't count. It is a review tool: it needs `main` locally, so it isn't run by CI.
//
//   npm --prefix frontend run check:markup
//   npm --prefix frontend run check:markup -- --base origin/main
//   npm --prefix frontend run check:markup -- --allow src/main.jsx:61-67 --allow src/x.jsx:12
//
// --allow names lines of the changed file (its line numbers today) where a difference
// is expected and listed in the PR (R9). It prints those differences as ALLOWED.
// Exit code: 0 pass, 1 fail, 2 the check could not run.

import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// espree is ESLint's own parser; it is loaded through eslint (a dev dependency here), so
// the check needs nothing new installed.
const requireHere = createRequire(import.meta.url);
const espree = createRequire(requireHere.resolve("eslint"))("espree");

// Attributes that only set the look: they may be added, changed or (for data-tone)
// removed. A class taken off an element is still caught by the class check.
const LOOK_ATTRIBUTES = new Set(["className", "data-tone"]);

// Logic paths no remodel PR may change (R4), from the repository root
const LOGIC_PATHS = [
  "backend/",
  "frontend/src/utils/",
  "frontend/src/context/",
  "frontend/src/api.js",
];

// Past this many token edits a file is simply "too different" to list
const MAX_EDITS = 4000;

// ---------- Arguments ----------

const usage = () => {
  console.log(
    [
      "Usage: npm --prefix frontend run check:markup [-- options]",
      "  --base <ref>                compare with this branch (default: main)",
      "  --allow <file>:<from>[-<to>] lines of the changed file where a difference is",
      "                              expected (R9); <file> as printed, e.g. src/main.jsx",
    ].join("\n"),
  );
};

const parseArgs = (argv) => {
  const options = { base: "main", allow: new Map() };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      usage();
      process.exit(0);
    } else if (arg === "--base") {
      options.base = argv[(i += 1)];
      if (!options.base) throw new Error("--base needs a branch name");
    } else if (arg === "--allow") {
      const value = argv[(i += 1)] || "";
      const match = /^(.+):(\d+)(?:-(\d+))?$/.exec(value);
      if (!match) {
        throw new Error(`--allow needs <file>:<line> or <file>:<from>-<to>, got "${value}"`);
      }
      const file = match[1].replace(/\\/g, "/").replace(/^\.\//, "");
      const from = Number(match[2]);
      const to = Number(match[3] || match[2]);
      if (!options.allow.has(file)) options.allow.set(file, []);
      options.allow.get(file).push([Math.min(from, to), Math.max(from, to)]);
    } else {
      throw new Error(`Unknown option "${arg}"`);
    }
  }
  return options;
};

// ---------- Git ----------

const git = (args, cwd = FRONTEND) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });

const lines = (text) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

const existsAt = (rev, file) => {
  try {
    git(["cat-file", "-e", `${rev}:./${file}`]);
    return true;
  } catch {
    return false;
  }
};

// ---------- Reading a .jsx file ----------

const walk = (node, visit) => {
  if (!node || typeof node.type !== "string") return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "parent" || key === "loc" || key === "range") continue;
    const child = node[key];
    if (Array.isArray(child)) {
      for (const item of child) walk(item, visit);
    } else if (child && typeof child.type === "string") {
      walk(child, visit);
    }
  }
};

const elementName = (name) => {
  if (!name) return "?";
  if (name.type === "JSXIdentifier") return name.name;
  if (name.type === "JSXMemberExpression") {
    return `${elementName(name.object)}.${elementName(name.property)}`;
  }
  if (name.type === "JSXNamespacedName") {
    return `${name.namespace.name}:${name.name.name}`;
  }
  return "?";
};

// The class names written in a className value: every string piece of it, split on
// spaces (`btn modal-button${danger ? " danger" : ""}` gives btn, modal-button, danger)
const classesIn = (value) => {
  const found = new Set();
  const add = (text) => {
    for (const name of String(text).split(/\s+/)) if (name) found.add(name);
  };
  walk(value, (node) => {
    if (node.type === "Literal" && typeof node.value === "string") add(node.value);
    if (node.type === "TemplateElement") add(node.value.cooked ?? node.value.raw);
    if (node.type === "JSXText") add(node.value);
  });
  return found;
};

// The file as a list of tokens with the look attributes taken out, and each element's
// classes in source order
const read = (source) => {
  const ast = espree.parse(source, {
    ecmaVersion: "latest",
    sourceType: "module",
    ecmaFeatures: { jsx: true },
    range: true,
    loc: true,
    tokens: true,
  });

  const cut = [];
  const elements = [];
  walk(ast, (node) => {
    if (node.type !== "JSXOpeningElement") return;
    let classes = new Set();
    let classText = "";
    for (const attribute of node.attributes) {
      if (
        attribute.type === "JSXAttribute" &&
        attribute.name.type === "JSXIdentifier" &&
        LOOK_ATTRIBUTES.has(attribute.name.name)
      ) {
        cut.push(attribute.range);
        if (attribute.name.name === "className" && attribute.value) {
          classes = classesIn(attribute.value);
          classText = source.slice(attribute.value.range[0], attribute.value.range[1]);
        }
      }
    }
    elements.push({
      start: node.range[0],
      line: node.loc.start.line,
      name: elementName(node.name),
      classes,
      classText,
    });
  });
  elements.sort((a, b) => a.start - b.start);
  cut.sort((a, b) => a[0] - b[0]);

  const tokens = [];
  let c = 0;
  for (const token of ast.tokens) {
    while (c < cut.length && cut[c][1] <= token.range[0]) c += 1;
    if (c < cut.length && token.range[0] >= cut[c][0] && token.range[1] <= cut[c][1]) {
      continue;
    }
    let value = token.value;
    if (token.type === "JSXText") {
      value = value.replace(/\s+/g, " ").trim();
      if (!value) continue;
    }
    tokens.push({
      key: `${token.type}\u0000${value}`,
      text: value,
      line: token.loc.start.line,
    });
  }
  return { tokens, elements };
};

// ---------- Comparing two token lists (Myers' diff) ----------

// Returns the edits as [{ op: "=" | "-" | "+", a, b }], or null when there are more
// than MAX_EDITS of them
const diff = (a, b) => {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }

  const n = endA - start;
  const m = endB - start;
  const at = (list, i) => list[start + i];
  const max = n + m;
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace = [];
  let found = false;

  for (let d = 0; d <= max && !found; d += 1) {
    if (d > MAX_EDITS) return null;
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])
          ? v[offset + k + 1]
          : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && at(a, x) === at(b, y)) {
        x += 1;
        y += 1;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
    trace.push(v.slice(offset - d, offset + d + 1));
  }

  const middle = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d > 0; d -= 1) {
    const previous = trace[d - 1];
    const get = (k) => previous[k + d - 1];
    const k = x - y;
    const fromK = k === -d || (k !== d && get(k - 1) < get(k + 1)) ? k + 1 : k - 1;
    const fromX = get(fromK);
    const fromY = fromX - fromK;
    while (x > fromX && y > fromY) {
      middle.push({ op: "=", a: start + x - 1, b: start + y - 1 });
      x -= 1;
      y -= 1;
    }
    if (x === fromX) middle.push({ op: "+", a: null, b: start + y - 1 });
    else middle.push({ op: "-", a: start + x - 1, b: null });
    x = fromX;
    y = fromY;
  }
  while (x > 0 && y > 0) {
    middle.push({ op: "=", a: start + x - 1, b: start + y - 1 });
    x -= 1;
    y -= 1;
  }
  middle.reverse();

  const edits = [];
  for (let i = 0; i < start; i += 1) edits.push({ op: "=", a: i, b: i });
  edits.push(...middle);
  for (let i = 0; i < a.length - endA; i += 1) {
    edits.push({ op: "=", a: endA + i, b: endB + i });
  }
  return edits;
};

// Consecutive changed tokens become one difference, with the lines it sits on
const hunks = (edits, oldTokens, newTokens) => {
  const result = [];
  let current = null;
  let lastNewLine = 1;
  let lastOldLine = 1;
  for (const edit of edits) {
    if (edit.op === "=") {
      if (current) {
        if (!current.added.length) current.anchor = newTokens[edit.b].line;
        result.push(current);
        current = null;
      }
      lastNewLine = newTokens[edit.b].line;
      lastOldLine = oldTokens[edit.a].line;
      continue;
    }
    if (!current) {
      current = { removed: [], added: [], oldLine: lastOldLine, anchor: lastNewLine };
    }
    if (edit.op === "-") current.removed.push(oldTokens[edit.a]);
    else current.added.push(newTokens[edit.b]);
  }
  if (current) result.push(current);
  for (const hunk of result) {
    if (hunk.removed.length) hunk.oldLine = hunk.removed[0].line;
    hunk.newLines = hunk.added.length
      ? [hunk.added[0].line, hunk.added[hunk.added.length - 1].line]
      : [hunk.anchor, hunk.anchor];
  }
  return result;
};

const isAllowed = (hunk, ranges = []) =>
  ranges.some(([from, to]) => hunk.newLines[0] >= from && hunk.newLines[1] <= to);

const show = (tokens) => {
  const text = tokens.map((token) => token.text).join(" ");
  return text.length > 110 ? `${text.slice(0, 107)}...` : text;
};

const lineSpan = ([from, to]) => (from === to ? `line ${from}` : `lines ${from}-${to}`);

// ---------- One file ----------

const checkFile = (file, mergeBase, allow) => {
  const report = { file, lines: [], failed: false };
  const absolute = path.join(FRONTEND, file);

  if (!fs.existsSync(absolute)) {
    report.status = "DELETED";
    report.failed = true;
    report.lines.push("the file is gone; a remodel PR keeps every .jsx file");
    return report;
  }
  if (!existsAt(mergeBase, file)) {
    report.status = "NEW";
    report.lines.push("not on main, so there is nothing to compare");
    return report;
  }

  let before;
  let after;
  try {
    before = read(git(["show", `${mergeBase}:./${file}`]));
    after = read(fs.readFileSync(absolute, "utf8"));
  } catch (error) {
    report.status = "UNREADABLE";
    report.failed = true;
    report.lines.push(`could not be read: ${error.message}`);
    return report;
  }

  const edits = diff(
    before.tokens.map((token) => token.key),
    after.tokens.map((token) => token.key),
  );
  if (!edits) {
    report.status = "DIFFERENT";
    report.failed = true;
    report.lines.push(`more than ${MAX_EDITS} differences; too many to list`);
    return report;
  }

  const found = hunks(edits, before.tokens, after.tokens);
  const ranges = allow.get(file);
  const allowed = found.filter((hunk) => isAllowed(hunk, ranges));
  const refused = found.filter((hunk) => !isAllowed(hunk, ranges));

  for (const hunk of found) {
    const mark = isAllowed(hunk, ranges) ? "allowed" : "NOT ALLOWED";
    report.lines.push(`${mark}, ${lineSpan(hunk.newLines)} (main: line ${hunk.oldLine}):`);
    if (hunk.removed.length) report.lines.push(`    - ${show(hunk.removed)}`);
    if (hunk.added.length) report.lines.push(`    + ${show(hunk.added)}`);
  }

  // R3: every class an element had on main is still on it. With the markup the same,
  // the elements line up one to one; otherwise the file as a whole is checked.
  const missing = [];
  const added = new Map();
  if (before.elements.length === after.elements.length) {
    before.elements.forEach((old, index) => {
      const now = after.elements[index];
      for (const name of old.classes) {
        if (!now.classes.has(name)) {
          missing.push(`line ${now.line} <${now.name}>: "${name}" is no longer on it`);
        }
      }
      for (const name of now.classes) {
        if (!old.classes.has(name)) added.set(name, (added.get(name) || 0) + 1);
      }
    });
  } else {
    const all = (elements) => new Set(elements.flatMap((one) => [...one.classes]));
    const oldAll = all(before.elements);
    const newAll = all(after.elements);
    for (const name of oldAll) {
      if (!newAll.has(name)) missing.push(`"${name}" is used nowhere in the file now`);
    }
  }
  for (const line of missing) report.lines.push(`CLASS REMOVED, ${line}`);

  const changedLists = before.elements.length === after.elements.length
    ? before.elements.filter((old, i) => old.classText !== after.elements[i].classText).length
    : null;

  if (refused.length || missing.length) {
    report.status = "DIFFERENT";
    report.failed = true;
  } else if (allowed.length) {
    report.status = "ALLOWED";
  } else {
    report.status = "SAME";
  }
  if (!report.failed) {
    const addedText = [...added]
      .map(([name, count]) => (count > 1 ? `${name} x${count}` : name))
      .join(", ");
    report.lines.unshift(
      (changedLists === null
        ? "elements added or removed (allowed lines), so classes were checked across the file: none removed"
        : `${changedLists} class list(s) changed, no class removed`) +
        (addedText ? `; classes added: ${addedText}` : ""),
    );
  }
  return report;
};

// ---------- Run ----------

const main = () => {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`check:markup: ${error.message}`);
    usage();
    return 2;
  }

  let mergeBase;
  let root;
  try {
    root = git(["rev-parse", "--show-toplevel"]).trim();
    mergeBase = git(["merge-base", options.base, "HEAD"]).trim();
  } catch (error) {
    console.error(
      `check:markup: could not find "${options.base}" in git (${error.message.split("\n")[0]})`,
    );
    return 2;
  }

  // Changed against the merge base: committed, staged, unstaged and new (untracked)
  const changedHere = new Set([
    ...lines(git(["diff", "--name-only", "--relative", mergeBase, "--", "."])),
    ...lines(git(["ls-files", "--others", "--exclude-standard", "--", "."])),
  ]);
  const changedInRepo = new Set([
    ...lines(git(["diff", "--name-only", mergeBase], root)),
    ...lines(git(["ls-files", "--others", "--exclude-standard", "--full-name"], root)),
  ]);

  const files = [...changedHere].filter((file) => file.endsWith(".jsx")).sort();
  const logic = [...changedInRepo]
    .filter((file) => LOGIC_PATHS.some((p) => (p.endsWith("/") ? file.startsWith(p) : file === p)))
    .sort();

  console.log(
    `check:markup against ${options.base} (merge base ${mergeBase.slice(0, 7)}): ` +
      `${files.length} changed .jsx file(s); className and data-tone are not compared`,
  );
  console.log("");

  const reports = files.map((file) => checkFile(file, mergeBase, options.allow));
  for (const report of reports) {
    console.log(`  ${report.status.padEnd(10)} ${report.file}`);
    for (const line of report.lines) console.log(`             ${line}`);
  }
  if (!reports.length) console.log("  (no .jsx file changed)");

  for (const [file] of options.allow) {
    if (!files.includes(file)) {
      console.log(`  note: --allow names ${file}, which is not a changed .jsx file`);
    }
  }

  console.log("");
  if (logic.length) {
    console.log("  Logic files changed (R4: a remodel PR changes none of these):");
    for (const file of logic) console.log(`    ${file}`);
  } else {
    console.log("  Logic files changed (R4): none");
  }

  const failed = reports.filter((report) => report.failed);
  const count = (status) => reports.filter((report) => report.status === status).length;
  const summary = ["SAME", "ALLOWED", "NEW", "DIFFERENT", "DELETED", "UNREADABLE"]
    .map((status) => [status, count(status)])
    .filter(([, n]) => n)
    .map(([status, n]) => `${n} ${status.toLowerCase()}`)
    .join(", ");
  const pass = !failed.length && !logic.length;
  console.log("");
  console.log(`Result: ${pass ? "PASS" : "FAIL"}${summary ? ` (${summary})` : ""}`);
  return pass ? 0 : 1;
};

process.exitCode = main();
