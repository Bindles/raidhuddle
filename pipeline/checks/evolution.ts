/**
 * Checks for evolution chains: graph invariants, golden chains and candy
 * costs, shadow mirrors, path enumeration, rendered markup and the manifest.
 *
 *   bun pipeline/checks/evolution.ts
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Dataset, type Species } from "../../src/dataset/reader";
import {
  evolutionPaths,
  renderEvolutionChain,
  type EvolutionPath,
} from "../../web/src/evolution";
import { createState, type ViewContext } from "../../web/src/state";
import { speciesCard } from "../../web/src/views/shared";
import { ROOT, findSpecies, loadDataset, moveMap } from "../fixture";
import { SUPPLEMENTAL_EVOLUTIONS } from "../evolution-supplement";

const ds = loadDataset();

const failures: string[] = [];
let checks = 0;
function check(ok: boolean, msg: string): void {
  checks++;
  if (!ok) failures.push(msg);
}

const byId = new Map<string, Species>();
for (let i = 0; i < ds.stats.speciesCount; i++) {
  const s = ds.speciesAt(i);
  check(!byId.has(s.id), `duplicate species id ${s.id}`);
  byId.set(s.id, s);
  check(ds.speciesAt(i).index === i, `${s.id}: index field ${s.index} != ${i}`);
}
const must = (id: string): Species => {
  const s = byId.get(id);
  if (!s) throw new Error(`species ${id} missing from dataset`);
  return s;
};
const idOf = (index: number): string => ds.speciesAt(index).id;

function expectEdge(fromId: string, toId: string, candy: number): void {
  const from = must(fromId);
  const to = must(toId);
  const forward = ds.evolutionLinks(from.index).to.find((l) => l.speciesIndex === to.index);
  check(
    forward !== undefined && forward.candy === candy,
    `${fromId} -> ${toId}: expected ${candy} candy, got ${forward ? forward.candy : "no edge"}`,
  );
  const back = ds.evolutionLinks(to.index).from.find((l) => l.speciesIndex === from.index);
  check(
    back !== undefined && back.candy === candy,
    `${toId} <- ${fromId}: expected reverse ${candy} candy, got ${back ? back.candy : "no edge"}`,
  );
}

function expectNoEdge(fromId: string, toId: string): void {
  const from = must(fromId);
  const to = must(toId);
  check(
    !ds.evolutionLinks(from.index).to.some((l) => l.speciesIndex === to.index),
    `${fromId} -> ${toId}: unexpected edge`,
  );
}

function expectChildren(id: string, ids: string[]): void {
  const s = must(id);
  const actual = ds
    .evolutionLinks(s.index)
    .to.map((l) => idOf(l.speciesIndex))
    .sort();
  const expected = [...ids].sort();
  check(
    actual.join(",") === expected.join(","),
    `${id} children: ${actual.join(", ")}, expected ${expected.join(", ")}`,
  );
}

// ---- graph invariants ---------------------------------------------------
let linked = 0;
let baseEdges = 0;
let shadowEdges = 0;
const baseCosts = new Map<string, number>();
const shadowCosts = new Map<string, number>();

for (let i = 0; i < ds.stats.speciesCount; i++) {
  const s = ds.speciesAt(i);
  const links = ds.evolutionLinks(i);
  const where = `${s.id}[${i}]`;
  if (links.from.length > 0 || links.to.length > 0) linked++;

  const seenTo = new Set<number>();
  let prevTo = -1;
  for (const link of links.to) {
    check(
      Number.isInteger(link.speciesIndex) && link.speciesIndex >= 0 && link.speciesIndex < ds.stats.speciesCount,
      `${where}: to index ${link.speciesIndex} out of range`,
    );
    check(link.speciesIndex !== i, `${where}: self evolution edge`);
    check(link.speciesIndex > prevTo, `${where}: to links not sorted or duplicated`);
    prevTo = link.speciesIndex;
    check(!seenTo.has(link.speciesIndex), `${where}: duplicate to link ${link.speciesIndex}`);
    seenTo.add(link.speciesIndex);
    check(Number.isInteger(link.candy) && link.candy > 0, `${where}: bad candy cost ${link.candy}`);

    const child = ds.speciesAt(link.speciesIndex);
    const reverse = ds.evolutionLinks(child.index).from.find((l) => l.speciesIndex === i);
    check(reverse !== undefined, `${where} -> ${child.id}: missing reverse link`);
    check(
      reverse !== undefined && reverse.candy === link.candy,
      `${where} -> ${child.id}: reverse candy ${reverse?.candy} != ${link.candy}`,
    );

    const fromShadow = s.id.endsWith("_shadow");
    const toShadow = child.id.endsWith("_shadow");
    check(
      fromShadow === toShadow,
      `${where} -> ${child.id}: shadow and base edges must not mix`,
    );
    const key = `${s.id}|${child.id}`;
    if (fromShadow) {
      shadowEdges++;
      shadowCosts.set(key, link.candy);
    } else {
      baseEdges++;
      baseCosts.set(key, link.candy);
    }
  }

  let prevFrom = -1;
  for (const link of links.from) {
    check(
      Number.isInteger(link.speciesIndex) && link.speciesIndex >= 0 && link.speciesIndex < ds.stats.speciesCount,
      `${where}: from index ${link.speciesIndex} out of range`,
    );
    check(link.speciesIndex !== i, `${where}: self evolution parent`);
    check(link.speciesIndex > prevFrom, `${where}: from links not sorted or duplicated`);
    prevFrom = link.speciesIndex;
    check(Number.isInteger(link.candy) && link.candy > 0, `${where}: bad parent candy cost ${link.candy}`);
    const parent = ds.speciesAt(link.speciesIndex);
    const reverse = ds.evolutionLinks(parent.index).to.find((l) => l.speciesIndex === i);
    check(reverse !== undefined, `${where}: missing forward link for parent ${parent.id}`);
    check(
      reverse !== undefined && reverse.candy === link.candy,
      `${where}: parent candy ${link.candy} != forward ${reverse?.candy}`,
    );
  }
}

check(baseEdges > 0, "dataset has no base evolution edges");
check(shadowEdges > 0, "dataset has no shadow evolution edges");
for (const [key, candy] of shadowCosts) {
  const [fromId, toId] = key.split("|");
  const baseKey = `${fromId?.replace(/_shadow$/, "")}|${toId?.replace(/_shadow$/, "")}`;
  check(
    baseCosts.get(baseKey) === candy,
    `shadow edge ${key} (${candy}) has no matching base edge with the same candy`,
  );
}
for (const [key, candy] of baseCosts) {
  const [fromId, toId] = key.split("|");
  const shadowFrom = `${fromId ?? ""}_shadow`;
  const shadowTo = `${toId ?? ""}_shadow`;
  const shouldMirror = byId.has(shadowFrom) && byId.has(shadowTo);
  const shadowKey = `${shadowFrom}|${shadowTo}`;
  if (shouldMirror) {
    check(
      shadowCosts.get(shadowKey) === candy,
      `base edge ${key} missing shadow mirror ${shadowKey} at ${candy} candy`,
    );
  } else {
    check(!shadowCosts.has(shadowKey), `unexpected shadow edge ${shadowKey} without base species`);
  }
}

// ---- golden chains and candy costs --------------------------------------
expectEdge("bulbasaur", "ivysaur", 25);
expectEdge("ivysaur", "venusaur", 100);
expectEdge("tyrogue", "hitmonlee", 25);
expectEdge("tyrogue", "hitmonchan", 25);
expectEdge("tyrogue", "hitmontop", 25);
expectEdge("wurmple", "silcoon", 12);
expectEdge("wurmple", "cascoon", 12);
expectEdge("silcoon", "beautifly", 50);
expectEdge("cascoon", "dustox", 50);
expectNoEdge("wurmple", "beautifly");
expectNoEdge("wurmple", "dustox");
expectEdge("magikarp", "gyarados", 400);
expectEdge("pichu", "pikachu", 25);
expectEdge("pikachu", "raichu", 50);
expectEdge("nidoran_female", "nidorina", 25);
expectEdge("nidorina", "nidoqueen", 100);
expectEdge("nidoran_male", "nidorino", 25);
expectEdge("nidorino", "nidoking", 100);
expectEdge("rattata", "raticate", 25);
expectEdge("rattata_alolan", "raticate_alolan", 25);
expectNoEdge("rattata", "raticate_alolan");
expectNoEdge("rattata_alolan", "raticate");
expectEdge("slowpoke", "slowbro", 50);
expectEdge("slowpoke", "slowking", 50);
expectEdge("slowpoke_galarian", "slowbro_galarian", 50);
expectEdge("slowpoke_galarian", "slowking_galarian", 50);
expectNoEdge("slowpoke", "slowbro_galarian");
expectNoEdge("slowpoke_galarian", "slowbro");
expectEdge("gastly", "haunter", 25);
expectEdge("haunter", "gengar", 100);
expectEdge("honedge", "doublade", 25);
expectEdge("doublade", "aegislash_shield", 100);
expectEdge("doublade", "aegislash_blade", 100);
expectEdge("toxel", "toxtricity_amped", 50);
expectEdge("toxel", "toxtricity_low_key", 50);
expectEdge("toxel", "toxtricity", 50);
check(
  ds
    .evolutionLinks(must("toxel").index)
    .to.map((l) => idOf(l.speciesIndex))
    .sort()
    .join(",") === "toxtricity,toxtricity_amped,toxtricity_low_key",
  "toxel should link Toxtricity, Amped and Low Key only",
);
expectEdge("deerling", "sawsbuck", 50);
expectEdge("litleo", "pyroar", 50);
expectEdge("cubone", "marowak", 50);
expectEdge("scyther", "scizor", 50);
expectEdge("munchlax", "snorlax", 50);
expectEdge("azurill", "marill", 25);
expectEdge("marill", "azumarill", 25);
expectEdge("chansey", "blissey", 50);

// PvPoke family supplement: real GO evolutions missing from the 2022 snapshot.
for (const edge of SUPPLEMENTAL_EVOLUTIONS) expectEdge(edge.from, edge.to, edge.candy);
expectNoEdge("scyther", "kleavor"); // no GO evolution method

// Non-GO family links, costume forms and special-cost families stay out.
expectNoEdge("mime_jr", "mr_mime_galarian");
expectNoEdge("applin", "dipplin");
expectNoEdge("dipplin", "hydrapple");
expectNoEdge("pichu", "pikachu_horizons");
expectNoEdge("pikachu_shaymin", "raichu");
expectNoEdge("gulpin", "swalotm");
expectNoEdge("darumaka", "darmanitan_galarian_standard");
expectNoEdge("zorua", "zoroark_hisuian");
expectNoEdge("sliggoo", "goodra_hisuian");
expectNoEdge("rattata_alolan", "raticate");
expectNoEdge("rolycoly", "coalossal");

// Regional and form branches must stay on their own family line.
expectChildren("scyther", ["scizor"]);
expectChildren("pikachu", ["raichu", "raichu_alolan"]);
expectChildren("cubone", ["marowak", "marowak_alolan"]);
expectChildren("exeggcute", ["exeggutor", "exeggutor_alolan"]);
expectChildren("koffing", ["weezing", "weezing_galarian"]);
expectChildren("bergmite", ["avalugg", "avalugg_hisuian"]);
expectChildren("goomy", ["sliggoo", "sliggoo_hisuian"]);
expectChildren("sliggoo", ["goodra"]);
expectChildren("sliggoo_hisuian", ["goodra_hisuian"]);
expectChildren("rufflet", ["braviary", "braviary_hisuian"]);
expectChildren("petilil", ["lilligant", "lilligant_hisuian"]);
expectChildren("dartrix", ["decidueye", "decidueye_hisuian"]);
expectChildren("quilava", ["typhlosion", "typhlosion_hisuian"]);
expectChildren("dewott", ["samurott", "samurott_hisuian"]);
expectChildren("growlithe", ["arcanine"]);
expectChildren("growlithe_hisuian", ["arcanine_hisuian"]);
expectChildren("zorua", ["zoroark"]);
expectChildren("zorua_hisuian", ["zoroark_hisuian"]);
expectChildren("sneasel", ["weavile"]);
expectChildren("sneasel_hisuian", ["sneasler"]);
expectChildren("mankey", ["primeape"]);
expectChildren("primeape", ["annihilape"]);
expectChildren("teddiursa", ["ursaring"]);
expectChildren("ursaring", ["ursaluna"]);
expectChildren("pawniard", ["bisharp"]);
expectChildren("bisharp", ["kingambit"]);
expectChildren("rockruff", ["lycanroc_midday", "lycanroc_midnight", "lycanroc_dusk"]);
expectChildren("wooper", ["quagsire"]);
expectChildren("wooper_paldean", ["clodsire"]);

// Eevee has eight 25-candy branches.
const eevee = must("eevee");
const eeveeChildren = ds.evolutionLinks(eevee.index).to;
const eeveeIds = ["vaporeon", "jolteon", "flareon", "espeon", "umbreon", "leafeon", "glaceon", "sylveon"];
check(eeveeChildren.length === eeveeIds.length, `eevee: expected 8 children, got ${eeveeChildren.length}`);
check(
  eeveeChildren.every((l) => eeveeIds.includes(idOf(l.speciesIndex))),
  `eevee children: ${eeveeChildren.map((l) => idOf(l.speciesIndex)).join(", ")}`,
);
check(
  eeveeChildren.every((l) => l.candy === 25),
  `eevee children must all cost 25 candy: ${eeveeChildren.map((l) => `${idOf(l.speciesIndex)}:${l.candy}`).join(", ")}`,
);

// Shadow chains mirror base candy costs.
expectEdge("bulbasaur_shadow", "ivysaur_shadow", 25);
expectEdge("ivysaur_shadow", "venusaur_shadow", 100);
expectEdge("gastly_shadow", "haunter_shadow", 25);

// Temporary Mega/Primal evolutions use Mega Energy, not candy, and are absent.
for (const [fromId, toId] of [
  ["venusaur", "venusaur_mega"],
  ["charizard", "charizard_mega_x"],
  ["charizard", "charizard_mega_y"],
] as const) {
  check(byId.has(fromId) && byId.has(toId), `Mega test pair missing: ${fromId} -> ${toId}`);
  if (byId.has(fromId) && byId.has(toId)) expectNoEdge(fromId, toId);
}

// ---- path enumeration ---------------------------------------------------
function expectSinglePath(id: string, names: string[], candies: Array<number | null>): void {
  const s = must(id);
  const paths = evolutionPaths(ds, s.index);
  check(paths.length === 1, `${id}: expected 1 path, got ${paths.length}`);
  const path = paths[0];
  if (!path) return;
  check(
    path.map((n) => n.index).join(",") === names.map((n) => must(n).index).join(","),
    `${id}: path names ${path.map((n) => n.name).join(" -> ")}, expected ${names.join(" -> ")}`,
  );
  check(
    JSON.stringify(path.map((n) => n.candyFromPrev)) === JSON.stringify(candies),
    `${id}: path candy ${JSON.stringify(path.map((n) => n.candyFromPrev))}, expected ${JSON.stringify(candies)}`,
  );
  check(
    path.every((n) => n.name === ds.speciesAt(n.index).name),
    `${id}: path name does not match species name`,
  );
}

expectSinglePath("bulbasaur", ["bulbasaur", "ivysaur", "venusaur"], [null, 25, 100]);
expectSinglePath("ivysaur", ["bulbasaur", "ivysaur", "venusaur"], [null, 25, 100]);
expectSinglePath("venusaur", ["bulbasaur", "ivysaur", "venusaur"], [null, 25, 100]);
expectSinglePath("vaporeon", ["eevee", "vaporeon"], [null, 25]);
expectSinglePath("toxtricity", ["toxel", "toxtricity"], [null, 50]);
expectSinglePath("silcoon", ["wurmple", "silcoon", "beautifly"], [null, 12, 50]);
expectSinglePath("bulbasaur_shadow", ["bulbasaur_shadow", "ivysaur_shadow", "venusaur_shadow"], [null, 25, 100]);
expectSinglePath("annihilape", ["mankey", "primeape", "annihilape"], [null, 50, 100]);
expectSinglePath("arcanine_hisuian", ["growlithe_hisuian", "arcanine_hisuian"], [null, 50]);
expectSinglePath("raichu_alolan", ["pichu", "pikachu", "raichu_alolan"], [null, 25, 50]);
expectSinglePath("sneasler", ["sneasel_hisuian", "sneasler"], [null, 100]);
expectSinglePath("ursaluna", ["teddiursa", "ursaring", "ursaluna"], [null, 50, 100]);
expectSinglePath("kingambit", ["pawniard", "bisharp", "kingambit"], [null, 50, 100]);
expectSinglePath("clodsire", ["wooper_paldean", "clodsire"], [null, 50]);
expectSinglePath("lycanroc_dusk", ["rockruff", "lycanroc_dusk"], [null, 50]);
expectSinglePath("goodra_hisuian", ["goomy", "sliggoo_hisuian", "goodra_hisuian"], [null, 25, 100]);
expectSinglePath("zoroark_hisuian", ["zorua_hisuian", "zoroark_hisuian"], [null, 50]);
expectSinglePath("annihilape_shadow", ["mankey_shadow", "primeape_shadow", "annihilape_shadow"], [null, 50, 100]);
expectSinglePath("sneasler_shadow", ["sneasel_hisuian_shadow", "sneasler_shadow"], [null, 100]);
expectSinglePath("ursaluna_shadow", ["teddiursa_shadow", "ursaring_shadow", "ursaluna_shadow"], [null, 50, 100]);

const eeveePaths = evolutionPaths(ds, eevee.index);
check(eeveePaths.length === 8, `eevee: expected 8 paths, got ${eeveePaths.length}`);
const eeveePathChildren = new Set<string>();
for (const path of eeveePaths) {
  check(path.length === 2, `eevee path should have 2 steps: ${path.map((n) => n.name).join(" -> ")}`);
  check(path[0]?.index === eevee.index, "eevee path must start with Eevee");
  const child = path[1];
  if (child) {
    eeveePathChildren.add(idOf(child.index));
    check(child.candyFromPrev === 25, `eevee -> ${idOf(child.index)} should show 25 candy`);
  }
}
check(
  [...eeveePathChildren].sort().join(",") === [...eeveeIds].sort().join(","),
  `eevee paths cover ${[...eeveePathChildren].join(", ")}`,
);

const wurmplePaths = evolutionPaths(ds, must("wurmple").index);
check(wurmplePaths.length === 2, `wurmple: expected 2 paths, got ${wurmplePaths.length}`);
const wurmpleKeys = wurmplePaths
  .map((p) => p.map((n) => `${idOf(n.index)}:${n.candyFromPrev}`).join(">"))
  .sort()
  .join("|");
check(
  wurmpleKeys ===
    "wurmple:null>cascoon:12>dustox:50|wurmple:null>silcoon:12>beautifly:50",
  `wurmple paths: ${wurmpleKeys}`,
);

check(evolutionPaths(ds, must("ditto").index).length === 0, "ditto should have no evolution paths");
check(evolutionPaths(ds, -1).length === 0, "negative species index should return no paths");
check(
  evolutionPaths(ds, ds.stats.speciesCount).length === 0,
  "out-of-range species index should return no paths",
);
check(evolutionPaths(ds, 1.5).length === 0, "fractional species index should return no paths");
for (const bad of [-1, ds.stats.speciesCount, 1.5]) {
  let threw = false;
  try {
    ds.evolutionLinks(bad);
  } catch {
    threw = true;
  }
  check(threw, `evolutionLinks(${bad}) should throw`);
}

// Every linked species must yield at least one valid root-to-leaf path that
// contains it; every unlinked species must yield none.
let checkedPaths = 0;
let linkedPathsSpecies = 0;
for (let i = 0; i < ds.stats.speciesCount; i++) {
  const s = ds.speciesAt(i);
  const links = ds.evolutionLinks(i);
  const hasLinks = links.from.length > 0 || links.to.length > 0;
  const paths = evolutionPaths(ds, i);
  if (!hasLinks) {
    check(paths.length === 0, `${s.id}: unlinked species returned ${paths.length} paths`);
    continue;
  }
  linkedPathsSpecies++;
  check(paths.length > 0, `${s.id}: linked species returned no paths`);
  for (const path of paths) {
    checkedPaths++;
    check(path.some((n) => n.index === i), `${s.id}: path does not contain selected species`);
    check(path[0]?.candyFromPrev === null, `${s.id}: path root candy must be null`);
    const root = path[0];
    const leaf = path[path.length - 1];
    if (root) check(ds.evolutionLinks(root.index).from.length === 0, `${s.id}: path root is not a root`);
    if (leaf) check(ds.evolutionLinks(leaf.index).to.length === 0, `${s.id}: path leaf is not a leaf`);
    check(
      new Set(path.map((n) => n.index)).size === path.length,
      `${s.id}: path repeats a species`,
    );
    for (let k = 1; k < path.length; k++) {
      const prev = path[k - 1];
      const cur = path[k];
      if (!prev || !cur) {
        check(false, `${s.id}: missing path step`);
        continue;
      }
      const edge = ds.evolutionLinks(prev.index).to.find((l) => l.speciesIndex === cur.index);
      check(
        edge !== undefined && edge.candy === cur.candyFromPrev,
        `${s.id}: step ${idOf(prev.index)} -> ${idOf(cur.index)} candy ${cur.candyFromPrev} != ${edge?.candy}`,
      );
    }
  }
}
check(linkedPathsSpecies === linked, `linked path species ${linkedPathsSpecies} != linked count ${linked}`);
check(checkedPaths > 0, "no evolution paths were checked");
check(checkedPaths >= linkedPathsSpecies, `path check coverage ${checkedPaths} < ${linkedPathsSpecies}`);

// ---- rendered markup ----------------------------------------------------
const ivyHtml = renderEvolutionChain(ds, must("ivysaur"));
check(ivyHtml.includes("Evolution chain"), "ivysaur card missing Evolution chain heading");
check(ivyHtml.includes("25 candy") && ivyHtml.includes("100 candy"), "ivysaur card missing candy costs");
check(
  ivyHtml.includes(`data-evo-pick="${must("bulbasaur").index}"`),
  "ivysaur card missing clickable Bulbasaur parent",
);
check(
  ivyHtml.includes(`data-evo-pick="${must("venusaur").index}"`),
  "ivysaur card missing clickable Venusaur child",
);
check(
  ivyHtml.includes(`<span class="evo-node evo-current" aria-current="true">Ivysaur</span>`),
  "ivysaur card missing highlighted current species",
);
check(
  !ivyHtml.includes(`data-evo-pick="${must("ivysaur").index}"`),
  "current species must not be a pick button",
);
check((ivyHtml.match(/class="evo-path"/g) ?? []).length === 1, "ivysaur should render one path");

const eeveeHtml = renderEvolutionChain(ds, eevee);
check((eeveeHtml.match(/class="evo-path"/g) ?? []).length === 8, "eevee should render eight paths");
check((eeveeHtml.match(/25 candy/g) ?? []).length === 8, "eevee should show eight 25-candy costs");
for (const id of eeveeIds) {
  check(
    eeveeHtml.includes(`data-evo-pick="${must(id).index}"`),
    `eevee card missing ${id} button`,
  );
}

const dittoHtml = renderEvolutionChain(ds, must("ditto"));
check(
  dittoHtml.includes("No evolution chain in the loaded game data."),
  "ditto card missing no-chain message",
);
check(!dittoHtml.includes("data-evo-pick"), "ditto card must not have evolution buttons");
check(!dittoHtml.includes('class="evo-path"'), "ditto card must not render paths");

const alolanHtml = renderEvolutionChain(ds, must("raichu_alolan"));
check(alolanHtml.includes("event-only evolution"), "alolan raichu card missing event-only note");
const kleavorHtml = renderEvolutionChain(ds, must("kleavor"));
check(
  kleavorHtml.includes("no evolution method in Pokémon GO"),
  "kleavor card missing GO no-evolution note",
);

const shadowHtml = renderEvolutionChain(ds, must("bulbasaur_shadow"));
check(shadowHtml.includes("25 candy") && shadowHtml.includes("100 candy"), "shadow chain missing candy");
check(
  shadowHtml.includes(`data-evo-pick="${must("ivysaur_shadow").index}"`),
  "shadow chain missing shadow child button",
);

const ctx: ViewContext = {
  ds,
  state: createState(),
  entries: [],
  moveById: moveMap(ds),
  speciesOf: (index: number) => ds.speciesAt(index),
};

const ivyCard = speciesCard(ctx, must("ivysaur"));
check(
  ivyCard.includes("Evolution chain") && ivyCard.includes("25 candy") && ivyCard.includes("100 candy"),
  "speciesCard does not include the evolution chain block",
);
check(
  ivyCard.includes(`data-evo-pick="${must("venusaur").index}"`),
  "speciesCard evolution block missing pick buttons",
);

// Escaping: names from the dataset must never become raw HTML.
const fakeDs = {
  stats: { speciesCount: 2 },
  evolutionLinks(index: number) {
    if (index === 0) return { from: [], to: [{ speciesIndex: 1, candy: 25 }] };
    if (index === 1) return { from: [{ speciesIndex: 0, candy: 25 }], to: [] };
    throw new RangeError(`bad index ${index}`);
  },
  speciesAt(index: number) {
    return {
      index,
      name: index === 0 ? "<b>Root</b>" : '<img src=x onerror="alert(1)">',
    } as Species;
  },
} as unknown as Dataset;
const fakePaths = evolutionPaths(fakeDs, 0);
check(fakePaths.length === 1 && fakePaths[0]?.length === 2, "fake dataset path length");
check(Array.isArray(fakeDs.evolutionLinks(0).to), "fake dataset links shape");
const fakeHtml = renderEvolutionChain(fakeDs, { index: 0, name: "Root" } as Species);
check(fakeHtml.includes("&lt;b&gt;Root&lt;/b&gt;"), "root species name not escaped");
check(
  fakeHtml.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"),
  "child species name not escaped",
);
check(!fakeHtml.includes("<img") && !fakeHtml.includes("<b>Root"), "raw HTML leaked into evo markup");

// ---- reader validation (in-memory mutations) ---------------------------
const manifestForBlob = JSON.parse(
  readFileSync(join(ROOT, "datasets", "manifest.json"), "utf8"),
) as { output?: { file?: string } };
if (!manifestForBlob.output?.file) throw new Error("manifest output file missing");
const blob = readFileSync(join(ROOT, manifestForBlob.output.file));
const evoSection = ds.stats.sections.find((s) => s.id === 8);
if (!evoSection) throw new Error("evolution section missing from dataset stats");
const align4 = (n: number): number => Math.ceil(n / 4) * 4;
const layoutBytes = new Uint8Array(blob);
const layoutDv = new DataView(layoutBytes.buffer);
const layoutCount = layoutDv.getUint32(evoSection.offset, true);
const fromBase = evoSection.offset + 4;
const toBase = fromBase + align4(layoutCount * 2);
const candyBase = toBase + align4(layoutCount * 2);
const sectionCount = (layoutBytes[6] ?? 0) | ((layoutBytes[7] ?? 0) << 8);

function mutatedOpen(mutate: (bytes: Uint8Array, dv: DataView) => void): string {
  const bytes = new Uint8Array(blob);
  const dv = new DataView(bytes.buffer);
  mutate(bytes, dv);
  try {
    Dataset.open(bytes.buffer);
    return "";
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}
function expectReaderError(
  label: string,
  needle: string,
  mutate: (bytes: Uint8Array, dv: DataView) => void,
): void {
  const error = mutatedOpen(mutate);
  check(
    error.includes(needle),
    `${label}: expected PGX3 error containing ${JSON.stringify(needle)}, got ${JSON.stringify(error || "no error")}`,
  );
}

expectReaderError("self-loop", "self-loop", (_bytes, dv) => {
  dv.setUint16(fromBase, dv.getUint16(toBase, true), true);
});
expectReaderError("zero candy", "no candy cost", (_bytes, dv) => {
  dv.setUint16(candyBase, 0, true);
});
expectReaderError("duplicate edge", "not strictly sorted", (_bytes, dv) => {
  dv.setUint16(fromBase + 2, dv.getUint16(fromBase, true), true);
  dv.setUint16(toBase + 2, dv.getUint16(toBase, true), true);
  dv.setUint16(candyBase + 2, dv.getUint16(candyBase, true), true);
});
expectReaderError("out of range", "out of range", (_bytes, dv) => {
  dv.setUint16(toBase, ds.stats.speciesCount, true);
});
expectReaderError("cycle", "contains a cycle", (_bytes, dv) => {
  dv.setUint32(evoSection.offset, 2, true);
  const fb = evoSection.offset + 4;
  const tb = fb + 4;
  const cb = tb + 4;
  dv.setUint16(fb, 0, true);
  dv.setUint16(fb + 2, 1, true);
  dv.setUint16(tb, 1, true);
  dv.setUint16(tb + 2, 0, true);
  dv.setUint16(cb, 1, true);
  dv.setUint16(cb + 2, 1, true);
});
expectReaderError("truncated section", "evolution section truncated", (bytes, dv) => {
  let entry = -1;
  for (let i = 0; i < sectionCount; i++) {
    const base = 12 + i * 12;
    if (bytes[base] === 8) {
      entry = base;
      break;
    }
  }
  if (entry < 0) throw new Error("evolution section table entry missing");
  const length = dv.getUint32(entry + 8, true);
  dv.setUint32(entry + 8, length - 2, true);
});

// ---- manifest consistency ----------------------------------------------
const manifest = JSON.parse(readFileSync(join(ROOT, "datasets", "manifest.json"), "utf8")) as {
  format?: string;
  formatVersion?: number;
  counts?: { evolutions?: number };
  evolution?: {
    edges?: number;
    base?: number;
    shadow?: number;
    linkedSpecies?: number;
    supplemental?: number;
  };
};
check(manifest.format === "PGX3" && manifest.formatVersion === 3, "manifest is not PGX3/version 3");
check(manifest.counts?.evolutions === ds.stats.evolutionCount, "manifest counts.evolutions mismatch");
check(manifest.evolution?.edges === ds.stats.evolutionCount, "manifest evolution.edges mismatch");
check(manifest.evolution?.base === baseEdges, `manifest evolution.base ${manifest.evolution?.base} != ${baseEdges}`);
check(
  manifest.evolution?.shadow === shadowEdges,
  `manifest evolution.shadow ${manifest.evolution?.shadow} != ${shadowEdges}`,
);
check(
  manifest.evolution?.base !== undefined &&
    manifest.evolution?.shadow !== undefined &&
    manifest.evolution.base + manifest.evolution.shadow === ds.stats.evolutionCount,
  "manifest base + shadow edges must equal total edges",
);
check(manifest.evolution?.linkedSpecies === linked, "manifest linked species count mismatch");
check(
  manifest.evolution?.supplemental === SUPPLEMENTAL_EVOLUTIONS.length,
  `manifest evolution.supplemental ${manifest.evolution?.supplemental} != ${SUPPLEMENTAL_EVOLUTIONS.length}`,
);

if (failures.length > 0) {
  console.error(`evolution check failed (${failures.length} of ${checks} checks):`);
  for (const f of failures.slice(0, 30)) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(
  `evolution checks OK (${checks} checks, ${ds.stats.evolutionCount} edges, ${linked} species, ` +
    `${checkedPaths} paths checked)`,
);
