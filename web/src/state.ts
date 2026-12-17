import type { Dataset, Move, Species } from "../../src/dataset/reader";
import type { Spread, SpreadRank } from "./pvp";
import type { IvResult } from "./iv";
import type { CounterRow } from "./counters";
import type { RotationState } from "./rotation";

export type View = "calc" | "counters" | "raids" | "party" | "types";

export interface Entry {
  i: number;
  name: string;
  id: string;
}

export interface TimerState {
  kind: "egg" | "raid";
  start: number;
  boss: number;
}

export interface AppState {
  view: View;
  ivTab: "calc" | "pvp";
  pvpCap: number;
  rankIv: Record<"a" | "d" | "s", string>;
  rank: SpreadRank | null;
  rankNoFit: boolean;
  timer: TimerState | null;
  rotation: RotationState | null;
  calcSpecies: number;
  level: number;
  cp: string;
  hp: string;
  results: IvResult[] | null;
  spreads: Spread[] | null;
  boss: number;
  /** Raid tier for the planner's breakpoint model; 5 unless a raid row says otherwise. */
  bossTier: 1 | 3 | 5;
  counters: CounterRow[] | null;
  team: number[];
  atkType: number;
  defType1: number;
  defType2: number;
  defSlot: 1 | 2;
}

export function createState(): AppState {
  return {
    view: "calc",
    ivTab: "calc",
    pvpCap: 1500,
    rankIv: { a: "", d: "", s: "" },
    rank: null,
    rankNoFit: false,
    timer: null,
    rotation: null,
    calcSpecies: -1,
    level: 20,
    cp: "",
    hp: "",
    results: null,
    spreads: null,
    boss: -1,
    bossTier: 5,
    counters: null,
    team: [],
    atkType: 9,
    defType1: 11,
    defType2: -1,
    defSlot: 1,
  };
}

/** Everything a view needs to turn state into HTML; no DOM, no event handlers. */
export interface ViewContext {
  ds: Dataset;
  state: AppState;
  entries: Entry[];
  moveById: Map<string, Move>;
  speciesOf(index: number): Species;
}

/**
 * Handles main.ts gives to each view's wire function. A view owns its event
 * listeners and the derived data for its own markup; shared state changes stay
 * in main.ts.
 */
export interface AppApi {
  app: HTMLElement;
  ctx(): ViewContext;
  render(): void;
  search(query: string, limit?: number): Entry[];
  saveTeam(): void;
  copyText(text: string, btn?: HTMLButtonElement): void;
  /** Switch to Counters for a raid boss, with its tier for the planner. */
  openCountersFor(bossIdx: number, tier: 1 | 3 | 5): void;
}
