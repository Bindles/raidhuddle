/** Raid team persistence. Six slots, stored as species indexes in localStorage. */
export const TEAM_SIZE = 6;
const TEAM_KEY = "raidhuddle:team";

export function loadTeam(): number[] {
  try {
    const raw = localStorage.getItem(TEAM_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is number => typeof v === "number").slice(0, TEAM_SIZE)
      : [];
  } catch {
    return [];
  }
}

export function saveTeam(team: number[]): void {
  try {
    localStorage.setItem(TEAM_KEY, JSON.stringify(team));
  } catch {
    /* private mode: the team just will not persist */
  }
}
