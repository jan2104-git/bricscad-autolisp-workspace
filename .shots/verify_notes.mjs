import { chromium } from "playwright-core";

const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
const page = await browser.newPage({ viewport: { width: 1700, height: 1100 } });
await page.route("**/api/**", route => (route.request().method() === "GET" ? route.continue() : route.fulfill({ status: 200, body: "{}" })));
await page.goto("http://localhost:3000/", { waitUntil: "networkidle" });
await page.getByRole("button", { name: "USER INPUTS" }).click();
await page.getByRole("button", { name: "GENERAL INPUTS" }).first().click();
await page.getByRole("button", { name: "GENERAL NOTES", exact: true }).click();
await page.waitForTimeout(600);
const heading = page.getByText("OTHER NOTES (G-02)", { exact: false }).first();
await heading.scrollIntoViewIfNeeded();
const boxes = await page.$$eval("textarea", tas => tas
  .filter(t => t.placeholder.includes("version (printed"))
  .map(t => ({ clientH: t.clientHeight, scrollH: t.scrollHeight, disabled: t.disabled })));
console.log("note boxes:", boxes.length);
console.log("boxes still needing an inner scroll:", boxes.filter(b => b.scrollH > b.clientH + 2).length);
console.log("any disabled (should be 0 while notesEditable=true):", boxes.filter(b => b.disabled).length);
const ta = page.locator("textarea[placeholder*=\"version (printed\"]").first();
const before = await ta.evaluate(t => t.clientHeight);
await ta.fill(Array.from({ length: 10 }, (_, i) => `${i + 1}.  SAMPLE NOTE LINE ${i + 1}`).join(String.fromCharCode(10)));
const after = await ta.evaluate(t => ({ h: t.clientHeight, sh: t.scrollHeight }));
console.log("empty box height:", before, "px -> with 10 lines:", after.h, "px (content", after.sh, "px)");
await ta.scrollIntoViewIfNeeded();
await page.screenshot({ path: ".shots/notes_full.png" });
await browser.close();
