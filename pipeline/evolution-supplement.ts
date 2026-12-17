/**
 * Real GO evolutions missing from the 2022-04-13 devcontrib snapshot.
 *
 * No newer licensed raw game master with `evolutionBranch`/`candyCost` exists.
 * PvPoke (MIT) supplies 19 of the family links; the Hisuian Goodra edge is a
 * manual correction because PvPoke links Hisuian Goodra to base Sliggoo. Each
 * candy cost is derived from the same MIT snapshot:
 * - sibling: the parent already has an edge with this cost
 * - family-stage: the same PvPoke family and stage transition has this cost
 * - stage: the stage 1 -> 2 modal cost (100)
 * - regional-family: the base family has the same stage transition at this cost
 *
 * `anchor` names the devcontrib edge that proves the cost. Stage edges have no
 * single anchor; they use the modal 100 cost and are checked separately.
 *
 * Event-only Alolan/Galarian branches are included with their normal candy;
 * the UI labels them. Kleavor has no GO evolution method and is deliberately
 * absent. Special-cost families (Applin/Dipplin/Hydrapple) and Gen 9
 * non-starter lines have no licensed cost anchor and stay omitted.
 */
export interface SupplementalEvolution {
  from: string;
  to: string;
  candy: number;
  basis: "sibling" | "family-stage" | "stage" | "regional-family";
  /** Devcontrib edge that proves this cost. */
  anchor?: { from: string; to: string };
  /** Set when PvPoke's family graph does not contain the correct GO edge. */
  pvpokeException?: string;
}

export const SUPPLEMENTAL_EVOLUTIONS: readonly SupplementalEvolution[] = [
  { from: "primeape", to: "annihilape", candy: 100, basis: "stage" },
  {
    from: "growlithe_hisuian",
    to: "arcanine_hisuian",
    candy: 50,
    basis: "family-stage",
    anchor: { from: "growlithe", to: "arcanine" },
  },
  {
    from: "pikachu",
    to: "raichu_alolan",
    candy: 50,
    basis: "sibling",
    anchor: { from: "pikachu", to: "raichu" },
  },
  {
    from: "cubone",
    to: "marowak_alolan",
    candy: 50,
    basis: "sibling",
    anchor: { from: "cubone", to: "marowak" },
  },
  {
    from: "exeggcute",
    to: "exeggutor_alolan",
    candy: 50,
    basis: "sibling",
    anchor: { from: "exeggcute", to: "exeggutor" },
  },
  {
    from: "koffing",
    to: "weezing_galarian",
    candy: 50,
    basis: "sibling",
    anchor: { from: "koffing", to: "weezing" },
  },
  {
    from: "bergmite",
    to: "avalugg_hisuian",
    candy: 50,
    basis: "sibling",
    anchor: { from: "bergmite", to: "avalugg" },
  },
  {
    from: "goomy",
    to: "sliggoo_hisuian",
    candy: 25,
    basis: "sibling",
    anchor: { from: "goomy", to: "sliggoo" },
  },
  {
    from: "sliggoo_hisuian",
    to: "goodra_hisuian",
    candy: 100,
    basis: "family-stage",
    anchor: { from: "sliggoo", to: "goodra" },
    pvpokeException:
      "PvPoke links Hisuian Goodra to base Sliggoo; the GO branch is Hisuian Sliggoo -> Hisuian Goodra.",
  },
  {
    from: "dartrix",
    to: "decidueye_hisuian",
    candy: 100,
    basis: "sibling",
    anchor: { from: "dartrix", to: "decidueye" },
  },
  {
    from: "quilava",
    to: "typhlosion_hisuian",
    candy: 100,
    basis: "sibling",
    anchor: { from: "quilava", to: "typhlosion" },
  },
  {
    from: "dewott",
    to: "samurott_hisuian",
    candy: 100,
    basis: "sibling",
    anchor: { from: "dewott", to: "samurott" },
  },
  {
    from: "rufflet",
    to: "braviary_hisuian",
    candy: 50,
    basis: "sibling",
    anchor: { from: "rufflet", to: "braviary" },
  },
  {
    from: "petilil",
    to: "lilligant_hisuian",
    candy: 50,
    basis: "sibling",
    anchor: { from: "petilil", to: "lilligant" },
  },
  {
    from: "zorua_hisuian",
    to: "zoroark_hisuian",
    candy: 50,
    basis: "family-stage",
    anchor: { from: "zorua", to: "zoroark" },
  },
  {
    from: "sneasel_hisuian",
    to: "sneasler",
    candy: 100,
    basis: "family-stage",
    anchor: { from: "sneasel", to: "weavile" },
  },
  { from: "ursaring", to: "ursaluna", candy: 100, basis: "stage" },
  { from: "bisharp", to: "kingambit", candy: 100, basis: "stage" },
  {
    from: "rockruff",
    to: "lycanroc_dusk",
    candy: 50,
    basis: "sibling",
    anchor: { from: "rockruff", to: "lycanroc_midday" },
  },
  {
    from: "wooper_paldean",
    to: "clodsire",
    candy: 50,
    basis: "regional-family",
    anchor: { from: "wooper", to: "quagsire" },
  },
];
