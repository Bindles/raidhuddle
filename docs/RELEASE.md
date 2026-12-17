# Release gate

Status: **Repository gate CLEARED as of 2026-12-16 (0 open blockers).**
The gate reads the shipped name surfaces, built `web/dist`, the dataset
manifest and the notices. It reopens either blocker if the name or sources
regress. **Clearing this repository gate is not legal sign-off:** formal
trademark clearance and written confirmation of the PvPoke data-licence reading
remain owner checklist items before commercial launch. This is an engineering
summary of licence and policy facts, **not legal advice**.

Check the current state with:

```sh
bun scripts/release-gate.ts             # prints blockers, exits 0 (CI warning)
bun scripts/release-gate.ts --release   # exits 1 while any blocker is open
bun run release:check                   # same as the first command
```

The gate clears only when:

- the `Chosen name` in this file is one of the documented options and equals the
  name in the manifest, title, icon, package, service-worker cache, storage keys
  and (when built) `web/dist`, with no Pokémon-derived wording;
- this file records all options, the preliminary screen and the remaining
  formal-clearance requirement;
- every source in `datasets/manifest.json` is on the licensed allow-list with
  the expected licence; and
- `THIRD_PARTY_NOTICES.md` and `data/PROVENANCE.md` match those sources.

## Blocker `name-trademark` — resolved with the name RaidHuddle

**Chosen name: `RaidHuddle`.** It names the core use (raid party room) and does
not use Pokémon, Poké, GO or other game-derived wording. The icon is three
simple green dots, not a ball or any game logo. The gate parses the exact
chosen-name line in this file and fails if any shipped surface or built output
disagrees with it; a rename must change this line and every surface together.

Preliminary screen on 2026-12-15 (not a legal clearance):

- USPTO federal trademark search for each exact word mark returned 0 records.
- US App Store search returned no exact match (only generic raid/party apps).
- GitHub user and repository search and the npm registry had no exact match.
- `.com` RDAP returned not-found (available) for all options except `RaidCove`.
  Only `.com` was checked; no domains were purchased.

| Option | Why consider it | Preliminary screen |
|---|---|---|
| **RaidHuddle** (selected) | Clear, warm, says what the party room does; eight letters, easy to say. | No exact USPTO mark, App Store app, npm package or GitHub user; `.com` available. |
| RaidLoom | Distinctive and short; good if a more brand-like, less literal name is wanted. | No exact USPTO mark, App Store app, npm package or GitHub user; `.com` available. |
| RaidQuorum | Directly suggests filling a lobby with enough players; strong meaning for raid rooms. | No exact USPTO mark, App Store app, npm package or GitHub user; `.com` available. |
| RaidWisp | Light, fast, memorable; distinct from other raid tools. | No exact USPTO mark, App Store app, npm package or GitHub user; `.com` available. |
| RaidMosaic | Suggests a mixed team of species and players; distinctive. | No exact USPTO mark, App Store app, npm package or GitHub user; `.com` available. |

**Formal trademark clearance is still required before commercial launch**
(USPTO/EUIPO/WIPO and common-law check for classes 9 and 42). This preliminary
screen is a filter, not a guarantee. If the owner picks another option, change
the name in `package.json`, `web/manifest.webmanifest`, `web/index.html`,
`web/icon.svg`, the `CACHE` prefix in `web/sw.js`, the local-storage keys and
this file, then run `bun run release:check`.

The old name used wording derived from the Pokémon trademark. The Pokémon
Company says it declines requests to use its IP, including names, and that
being free or non-commercial does not grant rights
([support page](https://support.pokemon.com/hc/en-us/articles/360000634094-Can-I-use-Pok%C3%A9mon-images-or-materials-),
[terms](https://www.pokemon.com/us/terms-of-use),
[brand guidelines](https://pokemon.gamespress.com/Media-Usage-Guidelines)).
The rename removes that name risk; it does not grant rights to any third-party
species names or trademarks.

## Blocker `data-licence` — resolved with a licensed source path

The built dataset no longer uses PokeMiners. Each source now has an explicit
licence that permits redistribution and modification:

| Source | Licence | Used for | Evidence |
|---|---|---|---|
| [`pvpoke/pvpoke`](https://github.com/pvpoke/pvpoke) `gamemaster.json` | **MIT** (Copyright (c) 2019 pvpoke) | species, base stats, types, movesets, PvP move stats, species ids and family links for the evolution supplement | [LICENSE](https://github.com/pvpoke/pvpoke/blob/master/LICENSE) |
| [Doctor Pokegogo moves](https://cdn-r2.doctorpokegogo.com/MaxBattleSimulator/data/maxbattle/simulator/moves_enriched.json) | **CC BY 4.0** | PvE move power, duration and energy (`moves_enriched.json`) | [dataset page](https://doctorpokegogo.com/en/pokego-dataset), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| [Doctor Pokegogo dataset](https://cdn-r2.doctorpokegogo.com/dataset/pokego-dataset.json) | **CC BY 4.0** | Japanese-to-English move-name mapping from recommendation fields | [dataset page](https://doctorpokegogo.com/en/pokego-dataset) |
| [`pokemongo-dev-contrib/pokemongo-game-master`](https://github.com/pokemongo-dev-contrib/pokemongo-game-master) | **MIT** (Copyright (c) 2016 Livio Brunner) | CP multiplier table, type chart, fallback PvE stats for older moves, evolution branches and candy costs; supplement costs derived from these branches | [LICENSE](https://github.com/pokemongo-dev-contrib/pokemongo-game-master/blob/master/LICENSE.md) |

Doctor Pokegogo's licence page explicitly allows any purpose, including
commercial use, and asks for credit plus a note that the data changed. The
dataset is unchanged in meaning: selected PvE fields were merged, Japanese
names were matched to English move names, and charge energy bars were mapped to
energy costs. The required credit line is in `THIRD_PARTY_NOTICES.md`. PvPoke's
`gamemaster.json` is part of its MIT-licensed repository; the MIT notice is
kept in full. The MIT game-master repository supplies the CP multiplier table
and type chart, an older fallback for the few moves absent from Doctor
Pokegogo's newer file, and evolution branches with normal candy costs from a
snapshot dated 2022-04-13. No newer licensed raw snapshot with
`evolutionBranch`/`candyCost` exists. PvPoke MIT family links fill 20 real GO
evolutions missing from it; their costs are derived from the same snapshot.

Licence basis and open confirmation: PvPoke's repository has one MIT LICENSE
with no data carve-out. We rely on that repository licence covering
`gamemaster.json`; no separate written confirmation from the maintainer was
obtained. Before commercial launch, ask PvPoke or counsel to confirm that
reading, or replace the source. This is the one remaining licence caveat, and
the gate treats the repository MIT notice as the grant.

PvE freshness: Doctor Pokegogo's `moves_enriched.json` is dated 2026-05-12. It
supplies 312 of 358 moves; 19 older moves use the devcontrib fallback, and 27
have no PvE stats. Refresh the Doctor file when it updates and compare the
fallback values before launch.

Evolution freshness: the devcontrib snapshot is dated 2022-04-13. No newer
licensed raw snapshot with `evolutionBranch`/`candyCost` exists. A 20-edge
PvPoke MIT family supplement (19 family links plus one manual Hisuian Goodra
correction) fills real GO evolutions missing from it, with costs derived from
the snapshot. The graph now has 732 standard evolution edges
(476 base + 256 shadow) linking 1,234 species. It includes Annihilape, Hisuian
Arcanine, Alolan Raichu, Alolan Marowak, Alolan Exeggutor, Galarian Weezing,
the other Hisuian branches, Sneasler, Ursaluna, Kingambit, Lycanroc Dusk and
Clodsire. Alolan Raichu, Alolan Marowak, Alolan Exeggutor and Galarian Weezing
are event-only GO evolutions; they are included with normal candy and labelled
as event-only, but the UI does not show event windows. Kleavor has no GO evolution method, so it has no
edge. Special-cost families (Applin/Dipplin/Hydrapple) and Gen 9 non-starter
lines without a licensed cost anchor remain omitted; species with no links show
"No evolution chain in the loaded game data." Temporary Mega/Primal evolutions
are excluded (Mega Energy). The UI shows normal candy costs and does not show
items, walking, lure, time-of-day, gender, random-branch conditions,
purification discounts or event discounts. Refresh from a newer licensed
game-master snapshot when available.

The earlier PokeMiners dump had no licence and said "educational use only".
It is no longer fetched into the build and is not a source in
`datasets/manifest.json`. Do not add it back without written permission: a
third-party dump cannot grant rights it does not own, and The Pokémon Company
states that it declines such requests. The working plan is therefore the
licensed replacement path above. If a future source is added, put its licence
in `datasets/manifest.json` and add it to the gate allow-list only after the
licence is verified.

Attribution and modification details are in `THIRD_PARTY_NOTICES.md` and
`data/PROVENANCE.md`.

Permission fallback: if a future source has no licence, ask the rights holder
in writing and record the approval with the notices before adding it to the
allow-list. The Pokémon Company states that it declines permission requests, so
that route is not a plan for Pokémon-owned material. For PvPoke, the open item
is a short written confirmation from the maintainer that the repository MIT
licence covers `gamemaster.json`.

## Pre-release checklist

- [x] Repository gate `data-licence` cleared (licensed sources; no PokeMiners
      in the build); `THIRD_PARTY_NOTICES.md` and `data/PROVENANCE.md` match.
- [x] Repository gate `name-trademark` cleared (renamed to `RaidHuddle`; old
      name gone from shipped surfaces and `web/dist`).
- [ ] Formal trademark clearance for `RaidHuddle` in the launch countries
      (classes 9 and 42 plus common-law check) completed by the owner.
- [ ] Written confirmation from PvPoke (or counsel sign-off) that the
      repository MIT licence covers `gamemaster.json`; otherwise replace it.
- [x] `data/rotations.json` refreshed for 2026-12-15 and
      `bun run rotation:check` passes (13 entries, 1 live now).
- [x] `bun run verify` passes (dataset round-trip, evolution edges and
      game-math canaries).
- [x] `bun run build:web` and `REQUIRE_FLOWS=1 bun run budget` pass (19 checks,
      measured flows included).
- [x] `bun scripts/release-gate.ts --release` exits 0 with no blockers for the
      repository gate.
- [x] `data/PROVENANCE.md` matches the shipped sources.
- [ ] Refresh PvE stats when Doctor Pokegogo updates; 19 moves still use the
      older devcontrib fallback.
- [ ] Refresh evolution branches when a newer licensed game-master snapshot is
      available; the 2022-04-13 snapshot plus the 20-edge PvPoke family
      supplement still omits special-cost and Gen 9 non-starter lines.
- [ ] Room server reviewed for data minimisation: in-memory only, no accounts,
      no message retention beyond the room, no PII logging.
- [ ] Real-device checks from `docs/DEVICE_CHECK.md` done on iOS Safari and a
      low-end Android phone.
- [x] Final snapshot documented for retirement: `README.md`, static website in
      `site/` and app screenshots in `site/screenshots/`.

## Scope notes

- PvPoke MIT and pokemongo-dev-contrib MIT notices must stay in
  `THIRD_PARTY_NOTICES.md` in every distributed copy. PvPoke family links are
  used only for the 20-edge evolution supplement; the rest of its family field
  is not authoritative.
- Doctor Pokegogo CC BY 4.0 attribution must stay with any distributed copy of
  the dataset: `Pokémon GO evaluation data by doctorpokegogo.com
  (https://doctorpokegogo.com/), CC BY 4.0.` State that the data was modified.
- Rotations: LeekDuck and Pokémon GO Hub are cited with attribution only. Their
  terms do not grant automated fetching; keep the snapshot hand-entered.
- Raid boss rotation mechanics, damage formulas and power-up costs are
  community-derived facts; sources are listed in the code comments and checks.
- Pokémon names and trademarks remain the property of their owners; the app
  uses them only to identify species and ships no artwork, sprites or logos.
  Repository screenshots show only the app's own text interface.
