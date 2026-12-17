# Data provenance

Rule for this repo: **no Niantic API, no scraping of live game state, no
account automation.** Everything below is a community-published static extract
of game data that a player could write down by hand, and every source has an
explicit licence.

## Sources

| Source | Licence | Used for | Size | Status |
|---|---|---|---|---|
| [`pvpoke/pvpoke` gamemaster](https://raw.githubusercontent.com/pvpoke/pvpoke/master/src/data/gamemaster.json) | **MIT** (Copyright (c) 2019 pvpoke) | species, base stats, types, movesets, PvP move stats, species ids and family links for the evolution supplement | ~940 KB | **in use** — MIT notice in `THIRD_PARTY_NOTICES.md` |
| [Doctor Pokegogo `moves_enriched.json`](https://cdn-r2.doctorpokegogo.com/MaxBattleSimulator/data/maxbattle/simulator/moves_enriched.json) | **CC BY 4.0** | PvE move power, duration, energy | ~116 KB, dated 2026-05-12 | **in use** — 312 moves; credit and changes in notices |
| [Doctor Pokegogo `pokego-dataset.json`](https://cdn-r2.doctorpokegogo.com/dataset/pokego-dataset.json) | **CC BY 4.0** | Japanese-to-English move-name pairs from recommendations | ~7.5 MB | **in use** — credit and changes recorded in notices |
| [`pokemongo-dev-contrib/pokemongo-game-master`](https://raw.githubusercontent.com/pokemongo-dev-contrib/pokemongo-game-master/master/versions/latest/V2_GAME_MASTER.json) | **MIT** (Copyright (c) 2016 Livio Brunner) | CP multiplier table, type chart, older fallback PvE stats, evolution branches and candy costs (snapshot 2022-04-13); supplement costs derived from these branches | ~5.7 MB | **in use** — 19 fallback moves, 476 base evolution edges; MIT notice in `THIRD_PARTY_NOTICES.md` |
| `data/rotations.json` | Attribution only, no licence claimed | current raid bosses and dates | ~1 KB | **community snapshot dated 2026-12-15** (LeekDuck + Pokémon GO Hub, hand-entered); details in `data/ROTATION.md` |

Refresh with `bun run fetch:data`, then `bun run build:dataset` and
`bun run verify`. The raw dumps are gitignored; the built blob is committed so
CI can measure it without network access. The rotation snapshot is
hand-maintained and validated with `bun run rotation:check`; it is never
fetched automatically.

## Freshness

PvE stats come from Doctor Pokegogo's file dated 2026-05-12 (version 1.0).
It supplies **312 of 358 moves**. **19 moves** use the older
pokemongo-dev-contrib fallback, and **27 moves** have no PvE stats at all.
Refresh the Doctor file when it updates and compare the fallback moves before
launch; the fallback values may lag the live game. Evolution branches and
candy costs come from the same devcontrib snapshot dated 2022-04-13. No newer
licensed raw game-master snapshot with `evolutionBranch`/`candyCost` exists;
PvPoke MIT family links fill 20 real GO evolutions missing from it, with costs
derived from the snapshot. See the next section.

## Evolution mapping

- Parent/child edges and normal candy costs come from devcontrib
  `pokemonSettings[].evolutionBranch[]` (`evolution`, `form`, `candyCost`).
  Only branches with a positive `candyCost` are used; temporary Mega/Primal
  evolutions use Mega Energy and are excluded. The stale `parentPokemonId`
  field in the snapshot is ignored.
- PvPoke supplies the species ids, shadow forms and family links for a small
  explicit supplement. Its `family` field is not authoritative; only 20 verified
  real GO evolutions are used. Nineteen follow PvPoke family links; Hisuian
  Goodra is a manual correction because PvPoke links it to base Sliggoo. Known
  wrong links stay out (Boltund/Carkol, Corsola/Cursola, Nincada/Shedinja, Mega
  parents, costume links, skip-level links). Kleavor is also excluded because GO
  has no Scyther-to-Kleavor evolution method.
- The supplement adds Annihilape, Hisuian Arcanine, Alolan Raichu, Alolan
  Marowak, Alolan Exeggutor, Galarian Weezing, Hisuian Avalugg, Hisuian Sliggoo,
  Hisuian Goodra, Hisuian Decidueye, Hisuian Typhlosion, Hisuian Samurott,
  Hisuian Braviary, Hisuian Lilligant, Hisuian Zoroark, Sneasler, Ursaluna,
  Kingambit, Lycanroc Dusk and Clodsire. Alolan Raichu, Alolan Marowak, Alolan
  Exeggutor and Galarian Weezing are event-only GO evolutions; they are included
  with their normal candy cost and labelled as event-only, but the UI does not
  show event windows.
- The built graph has **476 base edges** and **256 shadow edges** (732 total),
  linking **1,234 species**. Shadow edges mirror the base edge with the same
  candy cost when PvPoke has both shadow species. Six supplement edges have
  shadow mirrors: Annihilape, Sneasler, Ursaluna, Alolan Marowak, Alolan
  Exeggutor and Galarian Weezing.
- Form keys use explicit PvPoke splits where needed (Aegislash Shield/Blade,
  seasonal Deerling/Sawsbuck, Flabebe colours, Pyroar gender, Gastrodon sea
  forms, Burmy and Pumpkaboo forms). Unmapped costume forms are skipped.
  PvPoke's base `toxtricity` entry shares the Amped branch (linked alongside
  `toxtricity_amped`); Low Key is linked separately.

## Known gaps

1. **27 of 358 moves have no PvE stats.** They are Hidden Power variants (17),
   Gulp Missile variants (2), Aegislash Charge variants (2), Aqua Step, Darkest
   Lariat, Flower Trick, Soak, Springtide Storm and Techno Blast (Douse). They
   carry `MoveFlag.HasPve = 0` and are skipped by the counter model.
2. **No precomputed counter section yet.** Counters are computed in the client
   in ~5 ms from the merged move stats.
3. **English only.** `langId` in the header is 0; other locales become separate
   small blobs, never extra columns in this one.
4. **Evolution data is a 2022 snapshot plus a 20-edge PvPoke family
   supplement.** No newer licensed raw snapshot with candy costs exists.
   Annihilape, Hisuian Arcanine, Alolan Raichu, Alolan Marowak, Alolan
   Exeggutor, Galarian Weezing, the other Hisuian branches, Sneasler, Ursaluna,
   Kingambit, Lycanroc Dusk and Clodsire now have chains. Event-only branches
   are included with normal candy and labelled as event-only; the UI does not
   show event windows.
   Kleavor has no GO evolution method, so it has no edge. Special-cost families
   (Applin/Dipplin/Hydrapple) and Gen 9 non-starter lines without a licensed
   cost anchor remain omitted, so species with no links show "No evolution
   chain in the loaded game data." The graph covers standard candy evolutions
   only; temporary Mega/Primal evolutions are excluded. The UI shows normal
   candy costs and does not show items, walking, lure, time-of-day, gender,
   random-branch conditions, purification discounts or event discounts. League
   rank tables and the IV rank checker are implemented (`web/src/pvp.ts`).
5. **Raid rotation is a hand-entered snapshot, not a live feed.** `data/rotations.json`
   holds the community snapshot dated 2026-12-15 from LeekDuck and Pokémon GO
   Hub, with local wall-clock times and species ids that exist in the dataset.
   Lower-tier regular raids are omitted where no top-tier source confirmed
   them. The UI shows the data age and falls back to the bundled copy offline.
   It must be refreshed by hand before release; see `data/ROTATION.md` and
   `docs/RELEASE.md`.

## Upstream data defects (verified, not worked around silently)

Both were found by `pipeline/verify.ts` checking the CP formula against
PvPoke's own `level25CP` field:

| Entry | Upstream value | Why it is wrong |
|---|---|---|
| `blastoise_mega` | `level25CP: 1000` | Round sentinel; its stats (264/237/188) imply 2486 |
| `electrode_hisuian` | `level25CP: 1263` | Copies base Electrode's value, but has 176/176/155 stats, which imply 1296 |

They are listed in `CP25_QUIRKS` in the verifier with those reasons. Everything
else — 500 catchable species — matches the formula exactly.

## Licence

The data licence is **cleared for redistribution under the repository gate**
through the four licensed sources above. Clearing the repository gate is not
legal sign-off; the PvPoke confirmation item in `docs/RELEASE.md` stays open.

- **PvPoke** is licensed under the **MIT License**, Copyright (c) 2019 pvpoke
  ([LICENSE](https://github.com/pvpoke/pvpoke/blob/master/LICENSE)). The MIT
  notice is reproduced in `THIRD_PARTY_NOTICES.md`. The game master supplies
  species, base stats, types, movesets, PvP stats, species ids and family links
  for the evolution supplement. The repository has one MIT LICENSE with no data
  carve-out; we treat it as covering the whole repository. No separate written
  confirmation from the maintainer was obtained, so this reading should be
  confirmed before commercial launch.
- **Doctor Pokegogo** publishes `moves_enriched.json` and `pokego-dataset.json`
  under **CC BY 4.0** ([dataset page](https://doctorpokegogo.com/en/pokego-dataset)).
  The required attribution and the changes made are in
  `THIRD_PARTY_NOTICES.md`.
- **pokemongo-dev-contrib/pokemongo-game-master** is licensed under the **MIT
  License**, Copyright (c) 2016 Livio Brunner
  ([LICENSE.md](https://github.com/pokemongo-dev-contrib/pokemongo-game-master/blob/master/LICENSE.md)).
  The MIT   notice is reproduced in `THIRD_PARTY_NOTICES.md`. It supplies the CP
  multiplier table, the type chart, an older PvE fallback, and the evolution
  branches and candy costs (snapshot 2022-04-13). The 20 supplemental evolution
  costs are derived from these branches.
- **PokeMiners/game_masters** is no longer used. It had no licence and said
  "educational use only", so it is not a source in the built dataset manifest.

The app name is now **RaidHuddle**. A preliminary screen on 2026-12-15 found no
exact USPTO word mark, App Store app, npm package or GitHub user; formal
trademark clearance remains a pre-release checklist item. Details are in
`docs/RELEASE.md`; `bun scripts/release-gate.ts --release` checks the name and
source allow-list and passes when both are clear. Notices and attribution are
in `THIRD_PARTY_NOTICES.md`.

Pokémon names and stats are Nintendo / The Pokémon Company / Scopely Explore
(formerly Niantic) property. We ship no artwork, no sprites, and no logos.
