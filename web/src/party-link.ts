/**
 * Party share link codec. No server, no DOM: team indices ride in the hash
 * as `p=3.10.42`.
 */

const MAX_TEAM = 6;

/** "3.10.42" — max 6 unique non-negative integers, "" when empty. */
export function encodePartyParam(team: number[]): string {
  const clean: number[] = [];
  for (const v of team) {
    if (!Number.isInteger(v) || v < 0) continue;
    if (clean.includes(v)) continue;
    clean.push(v);
    if (clean.length >= MAX_TEAM) break;
  }
  return clean.join(".");
}

/** Untrusted input: keep only unique integers in 0..speciesCount-1, max 6. */
export function decodePartyParam(raw: string | null, speciesCount: number): number[] {
  if (!raw) return [];
  const out: number[] = [];
  for (const part of raw.split(".")) {
    if (!/^\d+$/.test(part)) continue;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n >= speciesCount) continue;
    if (out.includes(n)) continue;
    out.push(n);
    if (out.length >= MAX_TEAM) break;
  }
  return out;
}

export function partyLinkUrl(team: number[], base?: string): string {
  const param = encodePartyParam(team);
  const fallback = typeof location !== "undefined" ? `${location.origin}${location.pathname}` : "";
  const stem = (base ?? fallback).split("#")[0] ?? "";
  return `${stem}#p=${param}`;
}
