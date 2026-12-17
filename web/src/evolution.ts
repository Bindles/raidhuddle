import type { Dataset, Species } from "../../src/dataset/reader";
import { esc } from "./ui";

const EVENT_ONLY_EVOLUTIONS = new Set([
  "raichu_alolan",
  "marowak_alolan",
  "exeggutor_alolan",
  "weezing_galarian",
]);
const NO_GO_EVOLUTION = new Set(["kleavor"]);

export interface EvolutionStep {
  index: number;
  name: string;
  /** Candy needed to reach this step from the previous one; null at the root. */
  candyFromPrev: number | null;
}

export type EvolutionPath = EvolutionStep[];

/**
 * Root-to-leaf evolution paths that include the selected species. Branches are
 * kept as separate paths (Eevee returns eight). Empty when the loaded game data
 * has no evolution links for the species.
 */
export function evolutionPaths(ds: Dataset, index: number): EvolutionPath[] {
  if (!Number.isInteger(index) || index < 0 || index >= ds.stats.speciesCount) return [];
  const links = ds.evolutionLinks(index);
  if (links.from.length === 0 && links.to.length === 0) return [];

  // Walk up to every root that can reach the selected species.
  const roots: number[] = [];
  const seenRoots = new Set<number>();
  const walkUp = (current: number, visited: Set<number>): void => {
    const parents = ds.evolutionLinks(current).from;
    if (parents.length === 0) {
      if (!seenRoots.has(current)) {
        seenRoots.add(current);
        roots.push(current);
      }
      return;
    }
    for (const parent of parents) {
      if (visited.has(parent.speciesIndex)) continue;
      visited.add(parent.speciesIndex);
      walkUp(parent.speciesIndex, visited);
      visited.delete(parent.speciesIndex);
    }
  };
  walkUp(index, new Set([index]));
  roots.sort((a, b) => a - b);

  // From each root, emit every leaf path that contains the selected species.
  const paths: EvolutionPath[] = [];
  const collect = (current: number, path: EvolutionStep[], visited: Set<number>): void => {
    const children = ds.evolutionLinks(current).to;
    if (children.length === 0) {
      if (path.some((step) => step.index === index)) {
        paths.push(path.map((step) => ({ ...step })));
      }
      return;
    }
    for (const child of children) {
      if (visited.has(child.speciesIndex)) continue;
      visited.add(child.speciesIndex);
      path.push({
        index: child.speciesIndex,
        name: ds.speciesAt(child.speciesIndex).name,
        candyFromPrev: child.candy,
      });
      collect(child.speciesIndex, path, visited);
      path.pop();
      visited.delete(child.speciesIndex);
    }
  };
  for (const root of roots) {
    collect(
      root,
      [{ index: root, name: ds.speciesAt(root).name, candyFromPrev: null }],
      new Set([root]),
    );
  }

  const unique = new Map<string, EvolutionPath>();
  for (const path of paths) {
    unique.set(path.map((step) => step.index).join(">"), path);
  }
  return [...unique.values()];
}

/** Evolution block for the species card. Other species in a chain are buttons. */
export function renderEvolutionChain(ds: Dataset, species: Species): string {
  const paths = evolutionPaths(ds, species.index);
  if (paths.length === 0) {
    const message = NO_GO_EVOLUTION.has(species.id)
      ? "Kleavor has no evolution method in Pokémon GO."
      : "No evolution chain in the loaded game data.";
    return `<section class="evo" aria-label="Evolution chain">
      <h3 class="evo-title">Evolution chain</h3>
      <p class="muted evo-empty">${message}</p>
    </section>`;
  }

  const rows = paths
    .map((path) => {
      const parts: string[] = [];
      for (let i = 0; i < path.length; i++) {
        const step = path[i];
        if (!step) continue;
        if (i > 0) {
          parts.push(`<span class="evo-cost">${step.candyFromPrev ?? 0} candy</span>`);
          parts.push(`<span class="evo-arrow" aria-hidden="true">→</span>`);
        }
        if (step.index === species.index) {
          parts.push(
            `<span class="evo-node evo-current" aria-current="true">${esc(step.name)}</span>`,
          );
        } else {
          parts.push(
            `<button type="button" class="evo-node" data-evo-pick="${step.index}">${esc(step.name)}</button>`,
          );
        }
      }
      return `<div class="evo-path">${parts.join("")}</div>`;
    })
    .join("");

  const eventOnly = [
    ...new Set(
      paths.flatMap((path) =>
        path
          .map((step) => ds.speciesAt(step.index))
          .filter((s) => EVENT_ONLY_EVOLUTIONS.has(s.id))
          .map((s) => s.name),
      ),
    ),
  ];
  const eventNote =
    eventOnly.length > 0
      ? ` ${eventOnly.map((name) => esc(name)).join(", ")} ${
          eventOnly.length === 1 ? "is an event-only evolution" : "are event-only evolutions"
        } in Pokémon GO; the event window is not shown.`
      : "";

  return `<section class="evo" aria-label="Evolution chain">
    <h3 class="evo-title">Evolution chain</h3>
    <div class="evo-paths">${rows}</div>
    <p class="muted evo-note">Normal candy cost. Discounts and other requirements are not shown.${eventNote}</p>
  </section>`;
}
