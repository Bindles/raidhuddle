/**
 * Checks the CI plumbing without running GitHub: required steps and their
 * order in .github/workflows/budget.yml, every referenced package script and
 * file exists, budget.json has no pending caps and keeps the bench caps, and
 * every top-level scripts/*.ts and pipeline/*.ts file is reachable from a
 * workflow command, a package.json script, a relative import, or a quoted
 * child-process target in a reachable file.
 *
 *   bun pipeline/checks/workflow.ts
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BENCH_VALUES } from "../../scripts/bench-keys";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
let checks = 0;
const failures: string[] = [];

function check(cond: boolean, msg: string): void {
  checks++;
  if (!cond) failures.push(msg);
}

function finish(): never {
  if (failures.length > 0) {
    console.error(`workflow check failed (${failures.length}):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`workflow checks OK (${checks} checks)`);
  process.exit(0);
}

const workflowPath = join(ROOT, ".github", "workflows", "budget.yml");
const pkgPath = join(ROOT, "package.json");
const budgetPath = join(ROOT, "budget.json");
for (const p of [workflowPath, pkgPath, budgetPath]) {
  check(existsSync(p), `missing ${p}`);
}
if (failures.length > 0) finish();

const workflow = readFileSync(workflowPath, "utf8");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { scripts?: Record<string, string> };
const scripts = pkg.scripts ?? {};

// Collect `run:` steps in file order (both list and mapping styles).
const runLines: string[] = [];
for (const rawLine of workflow.split(/\r?\n/)) {
  const m = rawLine.match(/^\s*(?:-\s+)?run:\s*(.+?)\s*$/);
  if (m) runLines.push((m[1] ?? "").replace(/\s+/g, " ").trim());
}
check(runLines.length > 0, "workflow has no run steps");

const stepIndex = (pattern: RegExp): number => runLines.findIndex((line) => pattern.test(line));

// ---- required steps ----------------------------------------------------
const required: Array<[string, RegExp]> = [
  ["install", /bun install --frozen-lockfile/],
  ["typecheck", /bun run typecheck/],
  ["verify", /bun run verify/],
  ["rotation:check", /bun run rotation:check/],
  ["release:check", /bun run release:check/],
  ["build:web", /bun run build:web/],
  ["playwright chromium", /bunx playwright install --with-deps chromium/],
  ["bench:efficiency", /bun run bench:efficiency/],
  ["checks loop", /for f in pipeline\/checks\/\*\.ts; do bun "\$f"/],
  ["check:pwa", /bun run check:pwa/],
  ["measure:flows", /bun run measure:flows/],
  ["budget gate", /REQUIRE_FLOWS=1 bun run budget:ci/],
];
for (const [label, pattern] of required) {
  check(stepIndex(pattern) >= 0, `workflow is missing required step: ${label}`);
}

// ---- required order ----------------------------------------------------
const order: Array<[string, RegExp]> = [
  ["build:web", /bun run build:web/],
  ["bench:efficiency", /bun run bench:efficiency/],
  ["checks loop", /for f in pipeline\/checks\/\*\.ts/],
  ["check:pwa", /bun run check:pwa/],
  ["measure:flows", /bun run measure:flows/],
  ["budget gate", /budget:ci/],
];
let previous = -1;
let previousLabel = "";
for (const [label, pattern] of order) {
  const at = stepIndex(pattern);
  if (at < 0) continue;
  check(at > previous, `workflow order: ${label} must come after ${previousLabel || "the start"}`);
  previous = at;
  previousLabel = label;
}

// ---- paths and scripts referenced by run steps -------------------------
function commandFiles(cmd: string): string[] {
  const out: string[] = [];
  for (const m of cmd.matchAll(/\bbun\s+(?!run\b)([^\s"'|;&]+)/g)) {
    const token = m[1] ?? "";
    if (token === "install" || token.startsWith("-")) continue;
    if (/\.(?:ts|js)$/.test(token)) out.push(token);
  }
  return out;
}

function runNames(cmd: string): string[] {
  return [...cmd.matchAll(/\bbun\s+run\s+([A-Za-z0-9:_-]+)/g)].map((m) => m[1] ?? "");
}

const checksDir = join(ROOT, "pipeline", "checks");
const checkFiles = existsSync(checksDir) ? readdirSync(checksDir).filter((f) => f.endsWith(".ts")) : [];
check(checkFiles.length > 0, "pipeline/checks has no check files");
const workflowEntries = new Set<string>();
const packageEntries = new Set<string>();

for (const line of runLines) {
  for (const name of runNames(line)) {
    check(
      typeof scripts[name] === "string" && scripts[name]!.trim().length > 0,
      `workflow calls unknown package script: ${name}`,
    );
  }
  for (const file of commandFiles(line)) {
    const abs = resolve(ROOT, file);
    check(existsSync(abs), `workflow runs missing file: ${file}`);
    if (existsSync(abs)) workflowEntries.add(abs);
  }
  for (const m of line.matchAll(/(?:^|\s)((?:scripts|pipeline|src|web|data|docs|benchmarks)\/[\w./-]+)/g)) {
    const p = m[1] ?? "";
    if (p.includes("*") || p.includes("$")) continue;
    check(existsSync(join(ROOT, p)), `workflow references missing path: ${p}`);
  }
  if (/pipeline\/checks\/\*\.ts/.test(line)) {
    for (const f of checkFiles) workflowEntries.add(join(checksDir, f));
  }
}

// Manual tools (fetch, dataset build, dev server, data bench) are package
// script entry points too, even though CI must not run them.
for (const [name, cmd] of Object.entries(scripts)) {
  for (const file of commandFiles(cmd)) {
    const abs = resolve(ROOT, file);
    check(existsSync(abs), `package script "${name}" runs missing file: ${file}`);
    if (existsSync(abs)) packageEntries.add(abs);
  }
  for (const called of runNames(cmd)) {
    check(Object.prototype.hasOwnProperty.call(scripts, called), `package script "${name}" calls unknown script: ${called}`);
  }
}

// ---- budget.json has no pending caps and keeps the bench caps -----------
const budget = JSON.parse(readFileSync(budgetPath, "utf8")) as {
  pending?: unknown;
  caps?: Record<string, unknown>;
};
check(
  typeof budget.pending === "object" && budget.pending !== null && Object.keys(budget.pending).length === 0,
  "budget.json pending must be an empty object",
);
for (const [key] of BENCH_VALUES) {
  const cap = budget.caps?.[key];
  check(
    typeof cap === "number" && Number.isFinite(cap) && cap > 0,
    `budget.json needs a positive benchmark cap ${key}`,
  );
}

// ---- top-level scripts reachable from CI or package entry points -------
function resolveLocal(fromFile: string, spec: string): string | null {
  const base = resolve(dirname(fromFile), spec);
  const candidates = [base, `${base}.ts`, `${base}.js`, join(base, "index.ts")];
  for (const c of candidates) {
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
}

const entries = new Set<string>([...workflowEntries, ...packageEntries]);

const visited = new Set<string>();
const queue = [...entries];
while (queue.length > 0) {
  const file = queue.pop();
  if (!file || visited.has(file)) continue;
  visited.add(file);
  const text = readFileSync(file, "utf8");
  for (const m of text.matchAll(/(?:from|import)\s+["'](\.[^"']+)["']/g)) {
    const target = resolveLocal(file, m[1] ?? "");
    if (target && !visited.has(target)) queue.push(target);
  }
  // A reachable file may spawn another entry point as a child process, e.g.
  // room-proc.ts spawning room-server.ts through a quoted basename.
  for (const m of text.matchAll(/["']([a-z0-9-]+\.ts)["']/g)) {
    for (const dir of ["scripts", "pipeline"]) {
      const target = join(ROOT, dir, m[1] ?? "");
      if (existsSync(target) && !visited.has(target)) queue.push(target);
    }
  }
}

const targets: string[] = [];
for (const dir of ["scripts", "pipeline"]) {
  const full = join(ROOT, dir);
  for (const f of readdirSync(full)) {
    if (!f.endsWith(".ts")) continue;
    if (statSync(join(full, f)).isFile()) targets.push(join(full, f));
  }
}
check(targets.length > 0, "no top-level scripts or pipeline files found");
for (const file of targets) {
  const rel = file.slice(ROOT.length + 1).replace(/\\/g, "/");
  check(visited.has(file), `top-level file not reachable from CI or package scripts: ${rel}`);
}

finish();
