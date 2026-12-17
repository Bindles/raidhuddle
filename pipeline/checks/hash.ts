/**
 * Narrow checks for the share-link hash codec. No test framework: run with
 * `bun pipeline/checks/hash.ts`, exit 0 means every check passed.
 */
import { clockShareHash, parseClockHash, parsePartyHash } from "../../web/src/hash";

let checks = 0;
const failures: string[] = [];

function ok(cond: boolean, message: string): void {
  checks++;
  if (!cond) failures.push(message);
}

function eq(actual: unknown, expected: unknown, message: string): void {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  ok(pass, `${message} (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`);
}

// ---- clock parse ---------------------------------------------------------
const start = 1_700_000_000_000;

eq(
  parseClockHash("#t=1700000000000&k=egg"),
  { timer: { kind: "egg", start, boss: -1 }, boss: -1 },
  "egg hash without boss",
);
eq(
  parseClockHash("#t=1700000000000&k=raid&b=42"),
  { timer: { kind: "raid", start, boss: 42 }, boss: 42 },
  "raid hash with boss",
);
eq(
  parseClockHash("t=1700000000000&k=raid&b=42"),
  { timer: { kind: "raid", start, boss: 42 }, boss: 42 },
  "hash without leading #",
);
eq(parseClockHash("#t=5&k=egg&b=-1"), { timer: { kind: "egg", start: 5, boss: -1 }, boss: -1 }, "negative boss ignored");
eq(parseClockHash("#t=5&k=egg&b=1.5"), { timer: { kind: "egg", start: 5, boss: -1 }, boss: -1 }, "fractional boss ignored");
eq(parseClockHash("#t=5&k=egg&b=abc"), { timer: { kind: "egg", start: 5, boss: -1 }, boss: -1 }, "text boss ignored");
eq(parseClockHash("#t=5&k=egg&b=0"), { timer: { kind: "egg", start: 5, boss: 0 }, boss: 0 }, "boss zero is valid");
eq(parseClockHash("#t=5&k=egg&b="), { timer: { kind: "egg", start: 5, boss: -1 }, boss: -1 }, "empty boss means no boss");
eq(parseClockHash("#t=5&k=egg&b= 2"), { timer: { kind: "egg", start: 5, boss: -1 }, boss: -1 }, "padded boss ignored");
eq(
  parseClockHash("#t=5&k=egg&b=99999999999999999999"),
  { timer: { kind: "egg", start: 5, boss: -1 }, boss: -1 },
  "unsafe boss ignored",
);
eq(
  parseClockHash("#t=5&k=egg&b=999999"),
  { timer: { kind: "egg", start: 5, boss: 999999 }, boss: 999999 },
  "range is enforced after dataset load",
);
eq(parseClockHash("#k=egg&b=3"), null, "missing t rejected");
eq(parseClockHash("#t=0&k=egg"), null, "zero t rejected");
eq(parseClockHash("#t=-5&k=egg"), null, "negative t rejected");
eq(parseClockHash("#t=abc&k=egg"), null, "non-numeric t rejected");
eq(parseClockHash("#t=1.5&k=egg"), null, "fractional t rejected");
eq(parseClockHash("#t=1e3&k=egg"), null, "exponent t rejected");
eq(parseClockHash("#t=0x10&k=egg"), null, "hex t rejected");
eq(parseClockHash("#t=%205&k=egg"), null, "padded t rejected");
eq(parseClockHash("#t=99999999999999999999&k=egg"), null, "unsafe t rejected");
eq(parseClockHash("#t=Infinity&k=egg"), null, "infinite t rejected");
eq(parseClockHash("#t=5"), null, "missing k rejected");
eq(parseClockHash("#t=5&k=other"), null, "bad k rejected");
eq(parseClockHash(""), null, "empty hash rejected");
eq(parseClockHash("#p=1.2"), null, "party hash is not a clock hash");

// ---- party parse ---------------------------------------------------------
eq(parsePartyHash("#p=0.1", 10), [0, 1], "two valid indices");
eq(parsePartyHash("#p=0.1.0.1", 10), [0, 1], "duplicates removed");
eq(parsePartyHash("#p=1.99.-2.x", 10), [1], "out-of-range and bad parts dropped");
eq(parsePartyHash("#p=abc", 10), null, "no valid indices gives null");
eq(parsePartyHash("#p=", 10), null, "empty p gives null");
eq(parsePartyHash("", 10), null, "empty hash has no party");
eq(parsePartyHash("#t=1&k=egg&b=2", 10), null, "clock hash has no party");
eq(parsePartyHash("p=2.3", 10), [2, 3], "party hash without leading #");
eq(parsePartyHash("#p=10.99", 10), null, "all indices out of range gives null");
eq(parsePartyHash("#p=0.1.2.3.4.5.6.7", 20), [0, 1, 2, 3, 4, 5], "party capped at six");
eq(parsePartyHash("#p=3", 0), null, "zero species count rejects every index");

// ---- combined + round trips ---------------------------------------------
eq(parseClockHash("#t=5&k=egg&b=2&p=1.2"), { timer: { kind: "egg", start: 5, boss: 2 }, boss: 2 }, "clock in combined hash");
eq(parsePartyHash("#t=5&k=egg&b=2&p=1.2", 10), [1, 2], "party in combined hash");

eq(clockShareHash(null, null), "", "no timer shares nothing");
eq(clockShareHash(null, "Ho-Oh"), "", "no timer ignores boss name");
eq(clockShareHash({ kind: "egg", start: 1.5, boss: -1 }, null), "", "fractional timer is not shared");
eq(clockShareHash({ kind: "egg", start: 0, boss: -1 }, null), "", "zero timer is not shared");
eq(clockShareHash({ kind: "egg", start: Number.NaN, boss: -1 }, null), "", "invalid timer is not shared");
eq(
  clockShareHash({ kind: "egg", start: Number.MAX_SAFE_INTEGER + 1, boss: -1 }, null),
  "",
  "unsafe timer is not shared",
);
eq(clockShareHash({ kind: "egg", start, boss: -1 }, null), `t=${start}&k=egg`, "egg share without boss");
eq(clockShareHash({ kind: "raid", start, boss: 42 }, "Ho-Oh"), `t=${start}&k=raid&b=42`, "raid share with boss");
eq(
  parseClockHash(`#${clockShareHash({ kind: "egg", start, boss: -1 }, null)}`),
  { timer: { kind: "egg", start, boss: -1 }, boss: -1 },
  "egg share round trip",
);
eq(
  parseClockHash(`#${clockShareHash({ kind: "raid", start, boss: 42 }, "Ho-Oh")}`),
  { timer: { kind: "raid", start, boss: 42 }, boss: 42 },
  "raid share round trip",
);
eq(
  parseClockHash(`#${clockShareHash({ kind: "raid", start, boss: 7 }, null)}`),
  { timer: { kind: "raid", start, boss: -1 }, boss: -1 },
  "boss dropped when share has no boss name",
);

if (failures.length > 0) {
  console.error("hash check FAILED:");
  for (const f of failures) console.error(`  - ${f}`);
  console.error(`\n${checks - failures.length} passed, ${failures.length} failed.`);
  process.exit(1);
}
console.log(`hash check OK: ${checks} checks`);
