/**
 * Share-link hash helpers. Pure: no DOM, no location. Clock links carry
 * `t=<epoch ms>&k=egg|raid` and optional `b=<boss species index>`; party links
 * carry `p=<species indices, dot separated>`.
 */
import type { TimerState } from "./state";
import { decodePartyParam } from "./party-link";

export interface HashClock {
  timer: TimerState;
  boss: number;
}

/** Strict non-negative integer from digits only; null for anything else. */
function parseDigits(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * Parse a clock hash; a leading '#' is optional. `t` must be a positive safe
 * integer written in digits and `k` must be "egg" or "raid". `b` is kept
 * only when it is digits forming a safe integer, otherwise -1. Out-of-range
 * boss indexes are dropped by the caller after the dataset loads.
 * Returns null when `t` or `k` is invalid.
 */
export function parseClockHash(hash: string): HashClock | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const start = parseDigits(params.get("t"));
  const kind = params.get("k");
  if (start === null || start <= 0 || (kind !== "egg" && kind !== "raid")) {
    return null;
  }
  const boss = parseDigits(params.get("b")) ?? -1;
  return { timer: { kind, start, boss }, boss };
}

/** Parse a party hash. Returns null when there is no `p` param or nothing valid decodes. */
export function parsePartyHash(hash: string, speciesCount: number): number[] | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  if (!params.has("p")) return null;
  const fromLink = decodePartyParam(params.get("p"), speciesCount);
  return fromLink.length > 0 ? fromLink : null;
}

/** Clock hash for a share link: "" for no timer or an invalid start, else `t=…&k=…` plus `&b=…` when a boss name exists. */
export function clockShareHash(timer: TimerState | null, bossName: string | null): string {
  if (!timer || !Number.isSafeInteger(timer.start) || timer.start <= 0) return "";
  return `t=${timer.start}&k=${timer.kind}` + (bossName ? `&b=${timer.boss}` : "");
}
