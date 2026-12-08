import { chromium } from "playwright-core";
const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
const page = await browser.newPage({ viewport: { width: 1700, height: 1100 } });
let savedCfg = null;
await page.route("**/api/**", async r => {
  if (r.request().method() === "GET") return r.continue();
  if (r.request().url().includes("config-file/sldSymbols.json")) savedCfg = JSON.parse(JSON.parse(r.request().postData()).content);
  return r.fulfill({ status: 200, contentType: "application/json", body: "{\"success\":true}" });
});
const errors = []; page.on("pageerror", e => errors.push(e.message));
await page.goto("http://localhost:3000/", { waitUntil: "networkidle" });
await page.getByRole("button", { name: "USER INPUTS" }).click();
await page.getByRole("button", { name: "SLD", exact: true }).click();
await page.getByRole("button", { name: "BLOCK EDITOR" }).click();
await page.getByRole("button", { name: /EV Charger/ }).first().click();
await page.waitForTimeout(400);

const svg = page.locator("svg.cursor-crosshair");
const box = await svg.boundingBox();
const at = (fx, fy) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
const click = async (fx, fy, opts) => { const p = at(fx, fy); await page.mouse.move(p.x, p.y); await page.mouse.click(p.x, p.y, opts); };
const count = async () => { const t = await page.getByText(/^\d+ (shapes|selected)/).first().innerText(); return t; };
const type = async s => { await page.mouse.move(at(0.5, 0.5).x, at(0.5, 0.5).y); await page.keyboard.type(s); await page.keyboard.press("Enter"); };
const prompt = async () => (await page.locator("span.whitespace-nowrap").last().innerText());

console.log("start:", await count());
// LINE: L, click, click, Enter
await type("L"); console.log("prompt:", await prompt());
await click(0.2, 0.2); await click(0.4, 0.2); await page.keyboard.press("Enter");
console.log("after LINE:", await count());
// PLINE with arc: PL, click, click, A, click, Enter
await type("PL"); await click(0.2, 0.8); await click(0.35, 0.8); await type("A"); await click(0.45, 0.7); await page.keyboard.press("Enter");
console.log("after PLINE (line+arc):", await count());
// CIRCLE typed radius
await type("C"); await click(0.75, 0.25); await type("0.15");
console.log("after CIRCLE r=0.15:", await count());
// Window select the circle (left-to-right box around it), ROTATE 90 about its center typed
await page.keyboard.press("Escape");
const a = at(0.68, 0.15), b = at(0.82, 0.35);
await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 5 }); await page.mouse.up();
console.log("window selection:", await count());
await type("RO"); await click(0.75, 0.25); await type("90");
// Crossing select (right-to-left) through the first line, then Delete
await page.keyboard.press("Escape");
const c1 = at(0.33, 0.25), c2 = at(0.28, 0.15);
await page.mouse.move(c1.x, c1.y); await page.mouse.down(); await page.mouse.move(c2.x, c2.y, { steps: 5 }); await page.mouse.up();
console.log("crossing selection:", await count());
await page.keyboard.press("Delete");
console.log("after Delete:", await count());
// OFFSET 0.1 of the polyline? offset the circle outward
await type("O"); await type("0.1"); await click(0.75 + 0.0, 0.25 - 0.0);
// pick needs a hit on the circle outline: use Escape fallback if nothing picked
console.log("offset prompt:", await prompt());
await page.keyboard.press("Escape");
// Undo
await page.keyboard.press("Control+z");
console.log("after Ctrl+Z:", await count());
// Zoom with wheel
const before = await svg.getAttribute("viewBox");
await page.mouse.move(at(0.5, 0.5).x, at(0.5, 0.5).y); await page.mouse.wheel(0, -400); await page.waitForTimeout(200);
console.log("wheel zoom changed view:", before !== await svg.getAttribute("viewBox"));
// Attribute: ATT, tag, template, height, point
await type("ATT"); await type("MODEL"); await type("{evChargerName}"); await type("0.1"); await click(0.5, 0.9);
console.log("attribute MODEL added:", await page.locator('input[title="Tag"]').evaluateAll(els => els.map(e => e.value).includes("MODEL")));
// New custom block
await page.getByPlaceholder("NEW_BLOCK").fill("MY_SYMBOL");
await page.locator('button[title="New empty block"]').click();
await type("REC"); await click(0.3, 0.3); await click(0.6, 0.6);
console.log("custom block shapes:", await count());
await page.screenshot({ path: ".shots/block_editor.png" });
// Save
await page.getByRole("button", { name: /^Save/ }).last().click();
await page.waitForTimeout(500);
const ev = savedCfg?.symbols?.evCharger;
console.log("saved: evCharger shapes", ev?.shapes?.length, "| has polyline bulge", !!ev?.shapes?.find(s => s.type === "polyline" && s.bulges?.some(b => b)), "| attrs", ev?.attributes?.map(a => a.tag).join(","), "| custom blocks", Object.keys(savedCfg?.customBlocks || {}).join(","));
console.log("page errors:", errors.length ? errors : "none");
await browser.close();
