/**
 * Mobile PWA smoke + offline check in headless Chromium.
 *
 *   bun scripts/check-pwa.ts
 *
 * Starts scripts/room-server.ts on a free port (it serves web/dist and the room
 * API), drives the built app at a 390x844 touch viewport, and checks install
 * fields, all five tabs, the core flows, the share link, room chat/ready, the
 * offline start, the service-worker cache version and a real service-worker
 * update to a new build id.
 *
 * This is emulation, not a real phone. Real iOS Safari and low-end Android
 * checks are still required; see docs/DEVICE_CHECK.md.
 */
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, BrowserContext, Page } from "playwright";
import { launchBrowser } from "./browser";
import { startRoomServer } from "./room-proc";
import { BLOCKED_WORDS } from "./room-store";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DIST = join(ROOT, "web", "dist");
const BUILD_STATS_PATH = join(ROOT, "web", "build-stats.json");
const APP_SELECTOR = "nav.tabs button[data-view='counters']";
const MOBILE_UA =
  "Mozilla/5.0 (Linux; Android 13; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const MOBILE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent: MOBILE_UA,
};
const TABS = ["calc", "counters", "raids", "party", "types"];

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function waitForText(
  page: Page,
  selector: string,
  test: (text: string) => boolean,
  timeout = 10_000,
): Promise<string> {
  const deadline = Date.now() + timeout;
  let last = "";
  while (Date.now() < deadline) {
    const values = await page.locator(selector).allInnerTexts();
    last = values.join("\n");
    if (values.some(test)) return last;
    await page.waitForTimeout(100);
  }
  throw new Error(`${selector} did not contain the expected text (last: ${JSON.stringify(last.slice(0, 200))})`);
}

let room: Awaited<ReturnType<typeof startRoomServer>> | null = null;
let browser: Browser | null = null;
let context: BrowserContext | null = null;
const failures: string[] = [];
let passed = 0;

async function step(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
  } catch (err) {
    failures.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

try {
  room = await startRoomServer();
  const base = room.url;
  browser = await launchBrowser();
  context = await browser.newContext(MOBILE);
  const page = await context.newPage();

  await step("install basics", async () => {
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(APP_SELECTOR, { timeout: 30_000 });

    const res = await fetch(`${base}/manifest.webmanifest`);
    assert(res.ok, `manifest HTTP ${res.status}`);
    const manifest = (await res.json()) as {
      name?: unknown;
      start_url?: unknown;
      display?: unknown;
      theme_color?: unknown;
      icons?: unknown;
    };
    assert(typeof manifest.name === "string" && manifest.name.length > 0, "manifest name missing");
    assert(typeof manifest.start_url === "string" && manifest.start_url.length > 0, "manifest start_url missing");
    assert(manifest.display === "standalone", `manifest display is ${String(manifest.display)}`);
    assert(typeof manifest.theme_color === "string" && manifest.theme_color.length > 0, "theme_color missing");
    assert(
      Array.isArray(manifest.icons) &&
        manifest.icons.length > 0 &&
        typeof (manifest.icons[0] as { src?: unknown })?.src === "string",
      "manifest icon missing",
    );

    const title = await page.title();
    assert(title.trim().length > 0, "page title is empty");

    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, {
      timeout: 30_000,
    });
    const controlled = await page.evaluate(() => navigator.serviceWorker.controller !== null);
    assert(controlled, "service worker does not control the page");
  });

  await step("five tabs without horizontal overflow", async () => {
    for (const view of TABS) {
      const btn = page.locator(`nav.tabs button[data-view='${view}']`);
      assert((await btn.count()) === 1, `tab ${view} missing`);
    }
    for (const view of TABS) {
      await page.click(`nav.tabs button[data-view='${view}']`);
      if (view === "raids") {
        await page.waitForSelector(".raids li", { timeout: 15_000 });
      } else if (view === "party") {
        await page.waitForSelector("#party-root .card", { timeout: 10_000 });
      }
      await page.waitForTimeout(120);
      const overflow = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        inner: window.innerWidth,
      }));
      assert(
        overflow.scroll <= overflow.inner + 1,
        `tab ${view} overflows horizontally: scrollWidth ${overflow.scroll} > innerWidth ${overflow.inner}`,
      );
    }
  });

  await step("IV rank and power-up planner", async () => {
    await page.click("nav.tabs button[data-view='calc']");
    await page.fill("#calc-species", "Azumarill");
    await page.waitForSelector("#calc-species-results button.match", { timeout: 10_000 });
    await page.click("#calc-species-results button.match");
    await page.waitForSelector("text=Power-up planner", { timeout: 10_000 });
    const planner = await page.locator(".card", { hasText: "Power-up planner" }).first().innerText();
    assert(planner.includes("Level 40"), `planner has no Level 40 row: ${JSON.stringify(planner.slice(0, 160))}`);

    await page.click("button[data-iv='pvp']");
    await page.fill("#rank-a", "0");
    await page.fill("#rank-d", "15");
    await page.fill("#rank-s", "15");
    await page.waitForFunction(
      () => {
        const text = document.getElementById("rank-result")?.textContent ?? "";
        return text.includes("#1") && text.includes("100.0%");
      },
      null,
      { timeout: 10_000 },
    );
  });

  await step("evolution chains and branch links", async () => {
    await page.click("nav.tabs button[data-view='calc']");
    const calcTab = page.locator("button[data-iv='calc']");
    if ((await calcTab.count()) > 0) await calcTab.click();

    await page.fill("#calc-species", "Bulbasaur");
    await page.waitForSelector("#calc-species-results button.match", { timeout: 10_000 });
    await page.locator("#calc-species-results button.match").filter({ hasNotText: "Shadow" }).first().click();
    await page.waitForSelector(".evo .evo-path", { timeout: 10_000 });
    const bulbaText = await page.locator(".evo").innerText();
    assert(/evolution chain/i.test(bulbaText), "evolution block missing heading");
    assert(
      bulbaText.includes("25 candy") && bulbaText.includes("100 candy"),
      `candy costs missing: ${JSON.stringify(bulbaText.slice(0, 200))}`,
    );
    const bulbaPaths = await page.locator(".evo .evo-path").count();
    assert(bulbaPaths === 1, `Bulbasaur should have one path, got ${bulbaPaths}`);
    const bulbaCurrent = ((await page.locator(".evo .evo-current").innerText()) ?? "").trim();
    assert(bulbaCurrent === "Bulbasaur", `current species is ${JSON.stringify(bulbaCurrent)}`);

    await page.locator(".evo button[data-evo-pick]").filter({ hasText: "Ivysaur" }).click();
    await page.waitForFunction(
      () =>
        (document.querySelector("#calc-species") as HTMLInputElement | null)?.value === "Ivysaur" &&
        (document.querySelector(".evo .evo-current")?.textContent ?? "").trim() === "Ivysaur",
      null,
      { timeout: 10_000 },
    );
    const ivyButtons = (await page.locator(".evo button[data-evo-pick]").allInnerTexts()).map((t) => t.trim());
    assert(
      ivyButtons.includes("Bulbasaur") && ivyButtons.includes("Venusaur"),
      `Ivysaur should link to parent and child: ${ivyButtons.join(", ")}`,
    );

    await page.fill("#calc-species", "Eevee");
    await page.waitForSelector("#calc-species-results button.match", { timeout: 10_000 });
    await page.locator("#calc-species-results button.match").filter({ hasNotText: "Shadow" }).first().click();
    await page.waitForFunction(() => document.querySelectorAll(".evo .evo-path").length === 8, null, {
      timeout: 10_000,
    });
    const eeveePaths = await page.locator(".evo .evo-path").count();
    assert(eeveePaths === 8, `Eevee should show 8 paths, got ${eeveePaths}`);
    const overflow = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      inner: window.innerWidth,
    }));
    assert(
      overflow.scroll <= overflow.inner + 1,
      `evolution card overflows horizontally: scrollWidth ${overflow.scroll} > innerWidth ${overflow.inner}`,
    );
  });

  await step("counters with boss moves and team cost", async () => {
    await page.click("nav.tabs button[data-view='counters']");
    await page.fill("#boss-species", "Kyogre");
    await page.waitForSelector("#boss-species-results button.match", { timeout: 10_000 });
    await page.click("#boss-species-results button.match");
    await page.waitForFunction(
      () => document.querySelectorAll("table.grid tbody tr").length >= 10,
      null,
      { timeout: 15_000 },
    );
    await page.click("button[data-add]");
    const team = await page.locator(".team").innerText();
    assert(team.includes("L20→40 cost"), `team bar has no build cost: ${JSON.stringify(team)}`);
    const muted = (await page.locator("main p.muted").allInnerTexts()).join("\n");
    assert(
      /hardest-hitting|boss/i.test(muted),
      "counters footnote does not mention the boss's moves",
    );
  });

  await step("counters boss evolution links", async () => {
    await page.click("nav.tabs button[data-view='counters']");
    await page.fill("#boss-species", "Ivysaur");
    await page.waitForSelector("#boss-species-results button.match", { timeout: 10_000 });
    await page.click("#boss-species-results button.match");
    await page.waitForFunction(
      () => (document.querySelector(".evo .evo-current")?.textContent ?? "").trim() === "Ivysaur",
      null,
      { timeout: 15_000 },
    );
    const links = (await page.locator(".evo button[data-evo-pick]").allInnerTexts()).map((t) =>
      t.trim(),
    );
    assert(
      links.includes("Bulbasaur") && links.includes("Venusaur"),
      `boss evolution links missing: ${links.join(", ")}`,
    );
    await page.locator(".evo button[data-evo-pick]").filter({ hasText: "Venusaur" }).click();
    await page.waitForFunction(
      () =>
        (document.querySelector("#boss-species") as HTMLInputElement | null)?.value ===
          "Venusaur" &&
        (document.querySelector(".evo .evo-current")?.textContent ?? "").trim() === "Venusaur",
      null,
      { timeout: 15_000 },
    );
    await page.waitForFunction(
      () => document.querySelectorAll("table.grid tbody tr").length >= 10,
      null,
      { timeout: 15_000 },
    );
  });

  await step("raids with real rotation and clock", async () => {
    await page.click("nav.tabs button[data-view='raids']");
    await page.waitForSelector(".raids li", { timeout: 15_000 });
    const rows = await page.locator(".raids li").count();
    assert(rows >= 10, `expected at least 10 raid rows, got ${rows}`);

    const muted = (await page.locator("main p.muted").allInnerTexts()).join("\n");
    assert(muted.includes("LeekDuck"), "raid source line does not name LeekDuck");
    assert(muted.includes("Updated"), "raid source line has no data-age label");
    const mainText = await page.locator("main").innerText();
    assert(!mainText.includes("Sample rotation"), "sample rotation banner is still shown");

    await page.click("button[data-clock='egg']");
    await page.waitForFunction(
      () => (document.getElementById("clock")?.textContent ?? "").startsWith("Hatches in"),
      null,
      { timeout: 5_000 },
    );

    const badges = (await page.locator(".raids .tier").allInnerTexts()).map((t) => t.trim());
    assert(badges.length === rows, "not every raid row has a tier badge");
    assert(badges.every((b) => b.length > 0), "empty raid tier badge");
    assert(
      badges.some((b) => b === "Mega" || b === "Shadow" || b === "Raid Day"),
      `no tagged raid badge found: ${badges.join(", ")}`,
    );

    // A raid row jumps straight to Counters with the boss ranking.
    await page.locator(".raids li.live button.raid").first().click();
    await page.waitForSelector("nav.tabs button[data-view='counters'].on", { timeout: 10_000 });
    await page.waitForFunction(
      () => document.querySelectorAll("table.grid tbody tr").length >= 10,
      null,
      { timeout: 15_000 },
    );
  });

  await step("party share card, live room, moderation, mute and names", async () => {
    await page.click("nav.tabs button[data-view='party']");
    await page.waitForSelector("#party-root .card", { timeout: 10_000 });
    const partyText = await page.locator("#party-root").innerText();
    assert(partyText.includes("Share party link"), "share link card missing");
    assert(partyText.includes("Raid room"), "room card missing");
    const shareCard = await page.locator("#party-root .card").first().innerText();
    assert(shareCard.includes("1/6"), `team chip should read 1/6, got: ${JSON.stringify(shareCard.slice(0, 120))}`);

    await page.click("#party-root button.primary");
    await page.waitForFunction(
      () => ((document.querySelector("#party-root .party-code")?.textContent ?? "").trim().length === 4),
      null,
      { timeout: 15_000 },
    );
    await page.waitForSelector("#party-root .players .player", { timeout: 10_000 });
    const code = ((await page.locator("#party-root .party-code").innerText()) ?? "").trim();
    assert(/^[A-Z0-9]{4}$/.test(code), `unexpected room code ${JSON.stringify(code)}`);

    await page.fill("#party-root .msg-form input", "hello raid");
    await page.click("#party-root .msg-form button[type='submit']");
    await waitForText(page, "#party-root .chat-msg", (t) => t.includes("hello raid"));

    await page.locator("#party-root button.ghost", { hasText: "I'm ready" }).first().click();
    await page.waitForSelector("#party-root .players .dot.on", { timeout: 10_000 });

    // A second player joins, sends a message, then the first player mutes them.
    const peer = await context!.newPage();
    try {
      await peer.goto(base, { waitUntil: "domcontentloaded" });
      await peer.waitForSelector(APP_SELECTOR, { timeout: 30_000 });
      await peer.click("nav.tabs button[data-view='party']");
      await peer.waitForSelector("#party-root .card", { timeout: 10_000 });
      await peer.fill("#party-root input[aria-label='Display name']", "Mist");
      await peer.fill("#party-root input[aria-label='Room code']", code);
      await peer.locator("#party-root button.ghost", { hasText: "Join room" }).click();
      await peer.waitForFunction(
        () => ((document.querySelector("#party-root .party-code")?.textContent ?? "").trim().length === 4),
        null,
        { timeout: 10_000 },
      );
      const mistRow = page.locator("#party-root .players .player", { hasText: "Mist" });
      await mistRow.locator("button.mute").waitFor({ timeout: 10_000 });

      const blockedWord = BLOCKED_WORDS[0] ?? "idiot";
      await peer.fill("#party-root .msg-form input", `you ${blockedWord}`);
      await peer.click("#party-root .msg-form button[type='submit']");
      await peer.waitForFunction(
        () => (document.querySelector("#party-root .status")?.textContent ?? "").toLowerCase().includes("blocked"),
        null,
        { timeout: 10_000 },
      );
      const logAfterBlocked = await page.locator("#party-root .chat-log").innerText();
      assert(
        !logAfterBlocked.toLowerCase().includes(`you ${blockedWord.toLowerCase()}`),
        "blocked message appeared in chat",
      );

      await peer.fill("#party-root .msg-form input", "spam from mist");
      await peer.click("#party-root .msg-form button[type='submit']");
      await waitForText(page, "#party-root .chat-msg", (t) => t.includes("spam from mist"));

      await mistRow.locator("button.mute").click();
      await page.waitForFunction(
        () => {
          const log = document.querySelector("#party-root .chat-log")?.textContent ?? "";
          return !log.includes("spam from mist") && log.includes("hello raid");
        },
        null,
        { timeout: 10_000 },
      );
      const pressed = await mistRow.locator("button.mute").getAttribute("aria-pressed");
      assert(pressed === "true", `mute button aria-pressed is ${String(pressed)}`);

      await mistRow.locator("button.mute").click();
      await waitForText(page, "#party-root .chat-msg", (t) => t.includes("spam from mist"));

      await peer.fill("#party-root .msg-form input", "report this");
      await peer.click("#party-root .msg-form button[type='submit']");
      const reportRow = page.locator("#party-root .chat-msg", { hasText: "report this" });
      await reportRow.waitFor({ timeout: 10_000 });
      const reportLabel = await reportRow.locator("button.report").getAttribute("aria-label");
      assert(reportLabel?.includes("Mist") ?? false, `report button label missing sender: ${String(reportLabel)}`);
      await reportRow.locator("button.report").click();
      await page.waitForFunction(
        () => !(document.querySelector("#party-root .chat-log")?.textContent ?? "").includes("report this"),
        null,
        { timeout: 10_000 },
      );
      await peer.waitForFunction(
        () => !(document.querySelector("#party-root .chat-log")?.textContent ?? "").includes("report this"),
        null,
        { timeout: 10_000 },
      );
    } finally {
      await peer.close().catch(() => undefined);
    }

    // A third player asks for the first player's display name ("Player").
    // The server gives a distinct name, and mute plus own-message filtering
    // still work by player id.
    const twin = await context!.newPage();
    try {
      await twin.goto(base, { waitUntil: "domcontentloaded" });
      await twin.waitForSelector(APP_SELECTOR, { timeout: 30_000 });
      await twin.click("nav.tabs button[data-view='party']");
      await twin.waitForSelector("#party-root .card", { timeout: 10_000 });
      await twin.fill("#party-root input[aria-label='Display name']", "Player");
      await twin.fill("#party-root input[aria-label='Room code']", code);
      await twin.locator("#party-root button.ghost", { hasText: "Join room" }).click();
      await twin.waitForFunction(
        () => ((document.querySelector("#party-root .party-code")?.textContent ?? "").trim().length === 4),
        null,
        { timeout: 10_000 },
      );
      const twinRow = page.locator("#party-root .players .player", { hasText: "Player 2" });
      await twinRow.locator("button.mute").waitFor({ timeout: 10_000 });

      await twin.fill("#party-root .msg-form input", "hi from twin");
      await twin.click("#party-root .msg-form button[type='submit']");
      await waitForText(page, "#party-root .chat-msg", (t) => t.includes("hi from twin"));

      await twinRow.locator("button.mute").click();
      await page.waitForFunction(
        () => {
          const log = document.querySelector("#party-root .chat-log")?.textContent ?? "";
          return !log.includes("hi from twin") && log.includes("hello raid");
        },
        null,
        { timeout: 10_000 },
      );
      await twinRow.locator("button.mute").click();
      await waitForText(page, "#party-root .chat-msg", (t) => t.includes("hi from twin"));
    } finally {
      await twin.close().catch(() => undefined);
    }
  });

  let sharedContext: BrowserContext | null = null;
  await step("shared party link sets the team", async () => {
    sharedContext = await browser!.newContext(MOBILE);
    const sharedPage = await sharedContext.newPage();
    await sharedPage.goto(`${base}/?v=2#p=0.1&t=${Date.now()}&k=egg`, { waitUntil: "domcontentloaded" });
    await sharedPage.waitForSelector(APP_SELECTOR, { timeout: 30_000 });
    await sharedPage.click("nav.tabs button[data-view='party']");
    await sharedPage.waitForSelector("#party-root .card", { timeout: 10_000 });
    const shareCard = await sharedPage.locator("#party-root .card").first().innerText();
    assert(shareCard.includes("2/6"), `shared link did not set two team members: ${JSON.stringify(shareCard.slice(0, 120))}`);
    await sharedPage.click("nav.tabs button[data-view='raids']");
    await sharedPage.waitForSelector(".raids li", { timeout: 15_000 });
    const clock = (await sharedPage.locator("#clock").innerText()).trim();
    assert(clock.startsWith("Hatches in"), `shared clock link did not start a timer: ${JSON.stringify(clock)}`);
    await sharedContext.close();
    sharedContext = null;
  });
  if (sharedContext) await (sharedContext as BrowserContext).close().catch(() => undefined);

  await step("offline start, counters, raids and share card", async () => {
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, {
      timeout: 15_000,
    });
    await context!.setOffline(true);
    try {
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector(APP_SELECTOR, { timeout: 20_000 });
      for (const view of TABS) {
        assert(
          (await page.locator(`nav.tabs button[data-view='${view}']`).count()) === 1,
          `offline boot lost tab ${view}`,
        );
      }

      await page.click("nav.tabs button[data-view='counters']");
      await page.fill("#boss-species", "Kyogre");
      await page.waitForSelector("#boss-species-results button.match", { timeout: 10_000 });
      await page.click("#boss-species-results button.match");
      await page.waitForFunction(
        () => document.querySelectorAll("table.grid tbody tr").length >= 10,
        null,
        { timeout: 15_000 },
      );

      await page.click("nav.tabs button[data-view='raids']");
      await page.waitForSelector(".raids li", { timeout: 20_000 });
      const offlineRows = await page.locator(".raids li").count();
      assert(offlineRows >= 10, `offline raids showed only ${offlineRows} rows`);

      await page.click("nav.tabs button[data-view='party']");
      await page.waitForSelector("#party-root .card", { timeout: 10_000 });
      assert(
        (await page.locator("#party-root").innerText()).includes("Share party link"),
        "offline party tab has no share link card",
      );
    } finally {
      await context!.setOffline(false);
    }
  });

  await step("service worker cache version matches the build", async () => {
    const stats = JSON.parse(readFileSync(BUILD_STATS_PATH, "utf8")) as {
      buildId?: string;
      datasetId?: string;
    };
    assert(typeof stats.buildId === "string" && stats.buildId.length > 0, "build-stats has no buildId");
    assert(typeof stats.datasetId === "string" && stats.datasetId.length > 0, "build-stats has no datasetId");
    const res = await fetch(`${base}/sw.js`);
    assert(res.ok, `sw.js HTTP ${res.status}`);
    const sw = await res.text();
    assert(sw.includes("raidhuddle-"), "sw.js has no cache prefix");
    assert(
      sw.includes(`${stats.datasetId}-${stats.buildId}`),
      `sw.js version does not contain ${stats.datasetId}-${stats.buildId}`,
    );
    assert(sw.includes("/rotations.json"), "precache list is missing /rotations.json");
    assert(
      sw.includes(`/datasets/pgx-${stats.datasetId}.bin`),
      "precache list is missing the hashed dataset",
    );
  });

  await step("service-worker update", async () => {
    // Copy the build to a temp folder, load it, then deploy a new build id
    // (new VERSION in sw.js + a marker in app.js) and prove a reload gets it.
    const tmp = mkdtempSync(join(tmpdir(), "raidhuddle-update-"));
    let updateServer: Awaited<ReturnType<typeof startRoomServer>> | null = null;
    let updateContext: BrowserContext | null = null;
    try {
      cpSync(DIST, tmp, { recursive: true });
      const swPath = join(tmp, "sw.js");
      const appPath = join(tmp, "app.js");
      assert(existsSync(swPath), "built sw.js missing");
      assert(existsSync(appPath), "built app.js missing");
      const oldSw = readFileSync(swPath, "utf8");
      const versionMatch = oldSw.match(/const VERSION = "([^"]+)";/);
      assert(versionMatch, "built sw.js has no VERSION line");
      const oldVersion = versionMatch[1] ?? "";

      updateServer = await startRoomServer({ dist: tmp });
      updateContext = await browser!.newContext(MOBILE);
      const updatePage = await updateContext.newPage();
      await updatePage.goto(updateServer.url, { waitUntil: "domcontentloaded" });
      await updatePage.waitForSelector(APP_SELECTOR, { timeout: 30_000 });
      await updatePage.evaluate(() => navigator.serviceWorker.ready.then(() => true));
      await updatePage.waitForFunction(() => navigator.serviceWorker.controller !== null, null, {
        timeout: 30_000,
      });

      // Deploy: change the cache VERSION so the browser installs a new worker,
      // and add a marker to the app bundle the new cache will precache.
      const newSw = oldSw.replace(
        `const VERSION = "${oldVersion}";`,
        `const VERSION = "${oldVersion}-u2";`,
      );
      assert(newSw !== oldSw, "could not bump VERSION in sw.js");
      writeFileSync(swPath, newSw);
      appendFileSync(appPath, '\nwindow.__pgxUpdate = "v2";\n');

      // Ask the page to check for the new worker, then wait until it has
      // activated: the new cache exists and the old cache is gone.
      await updatePage.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        await reg?.update();
      });
      const oldCache = `raidhuddle-${oldVersion}`;
      const newCache = `raidhuddle-${oldVersion}-u2`;
      const deadline = Date.now() + 25_000;
      let active = false;
      while (Date.now() < deadline) {
        active = await updatePage.evaluate(
          async ({ oldCache, newCache }) => {
            const keys = await caches.keys();
            return keys.includes(newCache) && !keys.includes(oldCache);
          },
          { oldCache, newCache },
        );
        if (active) break;
        await updatePage.waitForTimeout(200);
      }
      assert(active, "new service worker did not activate (new cache missing or old cache kept)");

      await updatePage.reload({ waitUntil: "domcontentloaded" });
      await updatePage.waitForSelector(APP_SELECTOR, { timeout: 15_000 });
      const updated = await updatePage.evaluate(
        () => (window as unknown as { __pgxUpdate?: string }).__pgxUpdate === "v2",
      );
      assert(updated, "new build did not load after the worker updated");

      // The updated cache must also boot offline.
      await updateContext.setOffline(true);
      try {
        await updatePage.reload({ waitUntil: "domcontentloaded" });
        await updatePage.waitForSelector(APP_SELECTOR, { timeout: 15_000 });
        const offlineUpdated = await updatePage.evaluate(
          () => (window as unknown as { __pgxUpdate?: string }).__pgxUpdate === "v2",
        );
        assert(offlineUpdated, "updated build did not load offline");
      } finally {
        await updateContext.setOffline(false);
      }
    } finally {
      if (updateContext) await updateContext.close().catch(() => undefined);
      if (updateServer) await updateServer.stop().catch(() => undefined);
      rmSync(tmp, { recursive: true, force: true });
    }
  });
} catch (err) {
  failures.push(`setup: ${err instanceof Error ? err.message : String(err)}`);
} finally {
  if (browser) await browser.close().catch(() => undefined);
  if (room) await room.stop().catch(() => undefined);
}

if (failures.length > 0) {
  console.error("pwa check FAILED:");
  for (const f of failures) console.error(`  - ${f}`);
  console.error(`\n${passed} step(s) passed, ${failures.length} failed.`);
  process.exit(1);
}
console.log(
  `pwa check OK: ${passed} steps passed in mobile emulation (headless Chromium, 390x844, touch). ` +
    "Real phones still need docs/DEVICE_CHECK.md.",
);
process.exit(0);
