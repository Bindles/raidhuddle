/**
 * One place that finds a Chromium for the browser checks.
 *
 * On this machine Playwright's browser cache already has Chromium builds but
 * the Playwright package version may expect a different revision, so an
 * explicit executable path is tried first. In CI, `playwright install chromium`
 * provides the matching browser and the default lookup works.
 */
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";

const EXECUTABLE_PATHS = [
  "chrome-win64/chrome.exe",
  "chrome-win/chrome.exe",
  "chrome-linux/chrome",
  "chrome-linux64/chrome",
  "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
  "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
];

export function findChromium(): string | undefined {
  const fromEnv = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;

  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    join(homedir(), "AppData", "Local", "ms-playwright"),
    join(homedir(), ".cache", "ms-playwright"),
  ].filter((v): v is string => Boolean(v));

  for (const root of roots) {
    if (!existsSync(root)) continue;
    const dirs = readdirSync(root)
      .filter((d) => /^chromium-\d+$/.test(d))
      .sort()
      .reverse();
    for (const dir of dirs) {
      for (const rel of EXECUTABLE_PATHS) {
        const p = join(root, dir, rel);
        if (existsSync(p)) return p;
      }
    }
  }
  return undefined;
}

export async function launchBrowser(): Promise<Browser> {
  const executablePath = findChromium();
  return chromium.launch(executablePath ? { executablePath } : {});
}
