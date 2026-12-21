// Screenshot the shell with headless Chromium (Playwright).
// Dev server must already be running on http://localhost:5173.
// Output: docs/screenshots/ — 1440x900, same size as the real Desktop shots.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "docs", "screenshots");
mkdirSync(outDir, { recursive: true });

const shots = [
  { name: "shell-sessions-1440x900.png", path: "/sessions" },
  { name: "shell-settings-1440x900.png", path: "/settings" },
  { name: "shell-capabilities-1440x900.png", path: "/capabilities" },
  { name: "shell-palette-1440x900.png", path: "/sessions", palette: true },
];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { height: 900, width: 1440 } });
page.on("console", (msg) => {
  if (msg.type() === "error") console.log("[console.error]", msg.text());
});
page.on("pageerror", (err) => console.log("[pageerror]", String(err)));

for (const shot of shots) {
  await page.goto(`http://localhost:5173${shot.path}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  if (shot.palette) {
    await page.keyboard.press("Control+k");
    await page.waitForTimeout(400);
  }
  await page.screenshot({ path: join(outDir, shot.name) });
  console.log("saved", shot.name);
}

await browser.close();
