import type { Species } from "../../src/dataset/reader";

/** Small HTML helpers shared by every view. Nothing here reads app state. */
export const esc = (s: string): string =>
  s.replace(/[&<>"]/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&quot;",
  );

const TYPE_COLOURS: Record<string, string> = {
  normal: "#9fa19f",
  fighting: "#ff8000",
  flying: "#81b9ef",
  poison: "#9141cb",
  ground: "#915121",
  rock: "#afa981",
  bug: "#91a119",
  ghost: "#704170",
  steel: "#60a1b8",
  fire: "#e62829",
  water: "#2980ef",
  grass: "#3fa129",
  electric: "#fac000",
  psychic: "#ef4179",
  ice: "#3dcef3",
  dragon: "#5060e1",
  dark: "#624d4e",
  fairy: "#ef70ef",
};

export const colour = (t: string): string => TYPE_COLOURS[t] ?? "#7d8b99";

export const chip = (t: string): string =>
  `<span class="chip" style="--c:${colour(t)}">${esc(t)}</span>`;

export const chips = (s: Species): string =>
  [s.type1, s.type2].filter((t): t is string => Boolean(t)).map(chip).join("");

export const pct = (v: number): string => `${(v * 100).toFixed(1)}%`;

export const fmtNum = (v: number): string => {
  if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
  return v.toFixed(0);
};

export const mult = (v: number): string =>
  Number.isInteger(v) ? `${v}×` : `${v.toFixed(2)}×`;

export interface Column {
  label: string;
  cls?: string;
}

/** A cell is pre-escaped HTML, or HTML with its own class (overrides the column class). */
export type Cell = string | { html: string; cls?: string };

/**
 * One table renderer for every grid in the app, so headers, numeric alignment
 * and innerHTML escaping cannot drift between views.
 */
export function table(
  cols: Column[],
  rows: Cell[][],
  opts: { rowClass?: (rowIndex: number) => string } = {},
): string {
  const head = cols
    .map((c) => `<th${c.cls ? ` class="${c.cls}"` : ""}>${esc(c.label)}</th>`)
    .join("");
  const body = rows
    .map((cells, ri) => {
      const tds = cells
        .map((cell, ci) => {
          const cls =
            typeof cell === "string" ? cols[ci]?.cls : (cell.cls ?? cols[ci]?.cls);
          const html = typeof cell === "string" ? cell : cell.html;
          return `<td${cls ? ` class="${cls}"` : ""}>${html}</td>`;
        })
        .join("");
      const rowCls = opts.rowClass?.(ri);
      return `<tr${rowCls ? ` class="${rowCls}"` : ""}>${tds}</tr>`;
    })
    .join("\n");
  return `<table class="grid">
  <thead><tr>${head}</tr></thead>
  <tbody>${body}</tbody>
</table>`;
}
