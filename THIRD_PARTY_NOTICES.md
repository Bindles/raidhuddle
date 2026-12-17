# Third-party notices and attributions

Last reviewed: 2026-12-16. This file records attribution and licence facts for
the data and code RaidHuddle depends on. It is a factual summary, not legal
advice.

## PvPoke — MIT License

RaidHuddle uses the PvPoke game master data (`gamemaster.json`) from
[`pvpoke/pvpoke`](https://github.com/pvpoke/pvpoke)
([`src/data/gamemaster.json`](https://github.com/pvpoke/pvpoke/blob/master/src/data/gamemaster.json)).
The repository is licensed under the MIT License
([`LICENSE`](https://github.com/pvpoke/pvpoke/blob/master/LICENSE),
[GitHub metadata](https://api.github.com/repos/pvpoke/pvpoke) reports SPDX
`MIT`):

```text
MIT License

Copyright (c) 2019 pvpoke

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

The data file is part of the MIT-licensed repository. PvPoke generated its
game master from community game data; the repository licence is the grant
RaidHuddle relies on. The repository has one MIT LICENSE with no data
carve-out, and we treat it as covering the whole repository. No separate
written confirmation from the maintainer was obtained; before commercial
launch, ask PvPoke or counsel to confirm that reading, or replace the source.
The file supplies species, base stats, types, movesets, PvP move stats, the
species ids used for evolution mapping, and the family links used for 19 edges
of a 20-edge evolution supplement. The Hisuian Goodra edge is a manual
correction because PvPoke links it to base Sliggoo. Only those verified real GO
evolutions are used; the rest of the `family` field is not authoritative.

## pokemongo-dev-contrib game master — MIT License

RaidHuddle uses the decoded game master from
[`pokemongo-dev-contrib/pokemongo-game-master`](https://github.com/pokemongo-dev-contrib/pokemongo-game-master)
([`versions/latest/V2_GAME_MASTER.json`](https://raw.githubusercontent.com/pokemongo-dev-contrib/pokemongo-game-master/master/versions/latest/V2_GAME_MASTER.json))
for the CP multiplier table, the type effectiveness chart, an older fallback
for 19 PvE moves that are not in the Doctor Pokegogo file, and the evolution
branches and normal candy costs (snapshot dated 2022-04-13). Evolution branches
are mapped onto PvPoke species ids; shadow chains mirror the base candy cost.
The 20 supplemental evolution costs are derived from these branches. Event-only
Alolan/Galarian branches are included with normal candy; Kleavor has no GO
evolution method and is not an edge.
The repository is licensed under the MIT License
([`LICENSE.md`](https://github.com/pokemongo-dev-contrib/pokemongo-game-master/blob/master/LICENSE.md)):

```text
MIT License

Copyright (c) 2016 Livio Brunner

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Doctor Pokegogo — CC BY 4.0

RaidHuddle uses two machine-readable files from
[doctorpokegogo.com](https://doctorpokegogo.com/):

- [`moves_enriched.json`](https://cdn-r2.doctorpokegogo.com/MaxBattleSimulator/data/maxbattle/simulator/moves_enriched.json)
  for PvE move power, duration and energy.
- [`pokego-dataset.json`](https://cdn-r2.doctorpokegogo.com/dataset/pokego-dataset.json)
  for Japanese-to-English move-name pairs taken from its recommendation fields.

Both are published under the
[Creative Commons Attribution 4.0 International licence (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/)
as stated on the [dataset page](https://doctorpokegogo.com/en/pokego-dataset).
Required credit:

```text
Pokémon GO evaluation data by doctorpokegogo.com (https://doctorpokegogo.com/), CC BY 4.0.
```

Changes made (the data was modified): we selected the PvE move fields, matched Japanese move names to
English names using Doctor Pokegogo's own recommendation pairs, skipped the
`+` boosted variants, mapped charge `energy_bars` to energy costs (1 bar =
100, 2 bars = 50, 3 bars = 33) and converted fast `eps` to energy per move.
The merged values are stored in the packed dataset blob. The file is dated
2026-05-12 and supplies 312 of 358 moves; 19 moves use the older devcontrib
fallback and 27 have no PvE stats. The CC BY 4.0 licence
covers Doctor Pokegogo's computed data, not any third-party names or
trademarks used for identification.

## Pokémon names, stats and marks

Pokémon and Pokémon character names are trademarks of Nintendo / The Pokémon
Company / Creatures / GAME FREAK / Scopely Explore (formerly Niantic).
RaidHuddle is an independent, unofficial app. It is not affiliated with,
sponsored by or endorsed by those companies. RaidHuddle ships no game artwork,
game sprites, game screenshots, official logos or ball-like icons. Species and
move names are used only to identify game data. The screenshots kept in this
repository and shown in `README.md` and `site/` show only RaidHuddle's own
text interface.

The app name `RaidHuddle` does not use Pokémon-derived wording. A preliminary
name screen was done on 2026-12-15; formal trademark clearance is still a
pre-release checklist item (see `docs/RELEASE.md`).

## Raid rotation snapshot

`data/rotations.json` is a hand-entered community snapshot dated 2026-12-15
from LeekDuck ([raid bosses](https://leekduck.com/raid-bosses/)) and Pokémon GO
Hub ([current raids](https://pokemongohub.net/post/guide/current-go-raids/)).
Both are cited with attribution only; no automated scraping is performed and no
licence to their content is claimed. Details and omissions are recorded in
`data/ROTATION.md`.

## What this file does not do

This notice is attribution and licence disclosure, not a permission grant for
third-party material beyond the licences named above. PokeMiners data is not
used in the built dataset and is not redistributed by this repository.
