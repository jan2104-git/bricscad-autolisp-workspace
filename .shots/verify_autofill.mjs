import { chromium } from "playwright-core";

const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, permissions: ["clipboard-read", "clipboard-write"] });
const page = await context.newPage();
// Block every server write (save-lisp, projects, notes...) — GETs and the geocode lookup pass through.
await page.route("**/api/**", route => {
  const r = route.request();
  if (r.method() === "GET" || r.url().endsWith("/api/geocode")) return route.continue();
  return route.fulfill({ status: 200, body: "{}" });
});
await page.goto("http://localhost:3000/", { waitUntil: "networkidle" });
await page.getByRole("button", { name: "USER INPUTS" }).click();
await page.getByRole("button", { name: "GENERAL INPUTS" }).first().click();
await page.waitForTimeout(400);

const rowOf = label => page.locator("div.group", { has: page.locator(`label:text-is("${label}")`) }).first();
const coords = rowOf("Site Coordinates").locator("input");
await coords.fill(""); // empty = auto-fill mode

const address = rowOf("Address").locator("input");
await address.click();
await page.evaluate(() => navigator.clipboard.writeText("1320 Arrow Point Dr, Ste 501, Cedar Park, TX 78613, USA"));
await page.keyboard.press("Control+V");
for (const f of ["Address", "City", "State", "Zip"]) console.log(f.padEnd(8), await rowOf(f).locator("input").inputValue());

let value = "";
for (let i = 0; i < 40 && !value; i++) { await page.waitForTimeout(500); value = await coords.inputValue(); }
console.log("Site Coordinates:", JSON.stringify(value));
await browser.close();
