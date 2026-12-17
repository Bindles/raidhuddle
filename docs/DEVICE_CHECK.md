# Real-device check

Automated check: `bun run check:pwa` (headless Chromium, 390x844 touch
emulation). It covers install fields, all five tabs, IV rank, planner,
evolution chain links and branching wrap, counters, raids, party share link,
room chat/ready, offline reload, the service-worker cache version and a real
service-worker update (a copied build is given a new cache version and a
changed app bundle; a reload must show it).

**Emulation is not a real phone.** It does not test iOS Safari's service-worker
eviction, iOS home-screen storage limits, Android battery savers, real network
switching, or real touch behaviour. Do these manual checks on real hardware
before a release. Record the results next to this list (device, OS version,
browser, date, pass/fail).

## Devices

- One iPhone with iOS Safari (current iOS and one older major version).
- One low-end Android phone with Chrome (2–4 GB RAM class, not a flagship).

## Checklist

1. **Install to home screen**
   - iPhone: Share → Add to Home Screen. Opens standalone, no browser bar, icon
     and name show, splash background is dark.
   - Android: Chrome menu → Install app (or Add to Home screen). Opens
     standalone with the icon.
   - Record: device, OS, browser version.
2. **First offline start**
   - Load the app online once and wait for the tab bar.
   - Turn on airplane mode (and turn Wi-Fi off), close the app, open it from the
     home-screen icon.
   - Expect: all five tabs show; Counters for Kyogre ranks rows; Raids lists
     entries; Party shows the share-link card. Record any blank screen or stuck
     "Loading".
3. **Update after a new deploy**
   - Deploy a build with a new build id, then open the installed app online.
   - Close and reopen it once. Expect the new build to load (footer dataset id
     may stay the same; behaviour changes should show).
   - Record how many opens were needed. If it stays on the old build, note the
     device and browser.
4. **Rotation freshness and offline fallback**
   - Raids tab: source name and "Updated …" line are visible, live entries are
     marked, no "Sample rotation" banner.
   - Airplane mode → Raids still lists entries and shows the offline copy label.
   - Set the phone date forward 8+ days and reload: the stale warning banner
     should show. Reset the date after.
5. **Share party link**
   - Add one or two Pokémon in Counters, open Party, tap Copy party link.
   - Open the copied link in another browser/profile (or send to the other
     phone). Expect: the team is restored (Party shows the same n/6 count and
     names). Record if the link copies cleanly on iOS Safari.
6. **Room create/join/chat**
   - Phone A: Party → Create room. Phone B: enter the code and Join.
   - Expect: both see two players; both see "hello"-style messages; Ready
     toggles a green dot for both; leaving removes the player.
   - Send a blocked word from one phone; expect a blocked-word notice and no
     message. Report one of the other phone's messages; expect it to disappear
     for both players.
   - Record any reconnect needed after phone lock/unlock or switching networks.
7. **Memory and data use**
   - Note Settings → browser/app storage size after first install and after a
     week of use. Expected install payload is about 60 KB compressed plus
     browser overhead; storage should stay small.
   - Check phone data usage for the app over a raid session (should be a few KB
     after install, dominated by the one-time shell and dataset).
   - Record any unexpected growth.
8. **Basic touch and layout**
   - No sideways scrolling on any tab; buttons are easy to hit; text is
     readable in sunlight; the keyboard does not cover the active input.
9. **Evolution chain**
   - Calculator → Bulbasaur. Expect "Evolution chain" with Bulbasaur →
     25 candy → Ivysaur → 100 candy → Venusaur, current species highlighted
     and other names tappable.
   - Tap Ivysaur; expect the card to switch to Ivysaur with both Bulbasaur
     and Venusaur tappable. Pick Eevee; expect eight separate 25-candy paths
     and no sideways scrolling.

## Known limits

- iOS may remove cached data for sites that are not opened for a long period;
  the app must be reopened online to recover. Note it if you see a blank
  offline start after a long gap.
- The room server keeps rooms in memory only. A server restart drops open
  rooms; users must create a new room.
- Real push notifications, background sync and native widgets are not part of
  this app.
