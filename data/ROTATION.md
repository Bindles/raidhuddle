# Raid rotation data

`data/rotations.json` is a **hand-entered snapshot**, not a live feed. It carries
the source name, source URL, update date and a note, and the app shows the age
of the data so an old snapshot is visible instead of silent.

## Snapshot: 15 December 2026

Sources used:

- [LeekDuck — Raid bosses](https://leekduck.com/raid-bosses/)
- [LeekDuck — Mega Gengar in Mega Raids, December 2026](https://leekduck.com/events/mega-gengar-in-mega-raids-december-2026)
- [LeekDuck — Ho-Oh in 5-star raids, December 2026](https://leekduck.com/events/ho-oh-in-5-star-raid-battles-december-2026)
- [LeekDuck — Mega Skarmory in Mega Raids, December 2026](https://leekduck.com/events/mega-skarmory-in-mega-raids-december-2026)
- [Pokémon GO Hub — December 2026 events](https://pokemongohub.net/post/event/pokemon-go-december-2026-events)
- [Pokémon GO Hub — This week in Pokémon GO, December 14–20, 2026](https://pokemongohub.net/post/news/this-week-in-pokemon-go-december-14-20-2026-armored-mewtwo-and-clone-pokemon-return)

Included (13 entries):

| Boss | Tier / tag | Window (device-local wall-clock time) |
|---|---|---|
| Latias, Latios, Heatran, Cobalion, Terrakion, Virizion, Regieleki, Regidrago | 5 | Dec 9, 06:00 – Dec 15, 22:00 |
| Mega Gengar | 5 / Mega | Dec 9, 06:00 – Dec 15, 22:00 |
| Shadow Dialga | 5 / Shadow | Dec 2, 06:00 – Jan 5 2027, 20:00 |
| Ho-Oh | 5 | Dec 16, 06:00 – Dec 22, 22:00 |
| Mega Skarmory | 5 / Mega | Dec 16, 06:00 – Dec 22, 22:00 |
| Armored Mewtwo | 5 / Raid Day | Dec 19, 14:00 – Dec 19, 17:00 |

Times are stored without a `Z`, so `Date.parse` reads them as the device's
local time. Raid rotation changes happen at 06:00 local time. Rows with a
season-long window but no published end date are not included because the UI
needs a real end time.

## Omitted on purpose

- **Regular 1★ and 3★ raids.** The Pokémon Champions Celebration line-up ended
  on Dec 14 at 20:00 local. The replacement line-up could not be confirmed by a
  top-tier community source on Dec 15 (one personal blog listed replacements
  that LeekDuck and Pokémon GO Hub did not confirm), so it is left out instead
  of inventing dates.
- **Shadow 1★ and 3★ raids.** LeekDuck and Pokémon GO Hub list Shadow Dratini,
  Cacnea, Inkay (1★) and Shadow Onix, Lapras, Stantler (3★) without an end date.
- **Elite raids.** None active or announced.
- **Max battles.** Not supported by the raids view (Dynamax Eevee was running
  the week of Dec 14–20).

## Updating by hand

No automated fetching: LeekDuck and Pokémon GO Hub have no open-data licence,
public API or verified permission for scraping. Update the file manually from
their published pages:

1. Edit `updated` (`YYYY-MM-DD`) and `entries`. Use `speciesId` values that
   exist in the dataset (`datasets/pgx-*.bin`), `tier` 1, 3 or 5, and optional
   `tag` (`Mega`, `Shadow`, `Raid Day`). Omit the timezone suffix for local
   wall-clock times.
2. Run `bun pipeline/rotation.ts --check`. It fails on an unknown species id,
   a bad tier, a bad date or an entry that ends before it starts. It does not
   use the network.
3. Run `bun run build:web` so the new file is copied into `web/dist` and the
   cache version changes.

The licences and naming status of the project are in `data/PROVENANCE.md` and
`docs/RELEASE.md`.
