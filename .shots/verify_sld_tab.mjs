import { chromium } from "playwright-core";
const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 1100 }, acceptDownloads: true });
// Non-GET API calls (incl. the Block Editor's config save) are stubbed â€” nothing is written.
const posts = [];
await page.route("**/api/**", r => {
  if (r.request().method() === "GET") return r.continue();
  posts.push(r.request().url());
  return r.fulfill({ status: 200, contentType: "application/json", body: "{\"success\":true}" });
});
const errors = []; page.on("pageerror", e => errors.push(e.message));
await page.goto("http://localhost:3000/", { waitUntil: "networkidle" });

// Sample equipment on E-03. A fresh browser has no saved layouts yet, so seed an E-03 layout
// (the app's load migration backfills its default blocks).
await page.evaluate(() => {
  const sldEquipment = { connections: [], nodes: [
    { id: "t", kind: "transformer", tagName: "E", status: "Existing", x: 0, y: 0, ratingKVA: 75, systemVoltage: "480Y/277" },
    { id: "m", kind: "utilityMeter", tagName: "1", status: "New", x: 0, y: 0, connectedToId: "t" },
    { id: "p", kind: "panel", tagName: "2", status: "New", x: 0, y: 0, connectedToId: "m", name: "EVD PANEL", systemVoltage: "208Y/120", panelRatingAmps: 400 },
    { id: "s", kind: "subPanel", tagName: "3", status: "New", x: 0, y: 0, connectedToId: "p", name: "SUB PANEL A", systemVoltage: "208Y/120", panelRatingAmps: 200 },
    { id: "c1", kind: "evCharger", tagName: "4", status: "New", x: 0, y: 0, connectedToId: "s", name: "EVCS 01-02", chargerCurrentAmps: 48 },
    { id: "c2", kind: "evCharger", tagName: "4", status: "New", x: 0, y: 0, connectedToId: "p", name: "EVCS 03", chargerCurrentAmps: 80, chargerPoles: 3 },
  ] };
  let layouts = JSON.parse(localStorage.getItem("bricscad_layouts_config") || "[]");
  let e03 = layouts.find(l => l.name === "E-03");
  if (!e03) { e03 = { name: "E-03", title: "ELECTRICAL DIAGRAM AND CALCULATIONS", scale: "N.T.S.", blocks: [] }; layouts.push(e03); }
  e03.sldEquipment = sldEquipment;
  localStorage.setItem("bricscad_layouts_config", JSON.stringify(layouts));
});
await page.reload({ waitUntil: "networkidle" });
await page.getByRole("button", { name: "USER INPUTS" }).click();
await page.getByRole("button", { name: "SLD", exact: true }).click();
await page.waitForTimeout(500);
console.log("diagram label (N)EVD PANEL:", await page.getByText("(N)EVD PANEL").count(), "| export enabled:", !(await page.getByRole("button", { name: "Export DXF" }).isDisabled()));
await page.screenshot({ path: ".shots/sld_tab.png", fullPage: true });

const exportTo = async file => {
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 10000 }), page.getByRole("button", { name: "Export DXF" }).click()]);
  await dl.saveAs(file);
  return dl.suggestedFilename();
};
console.log("download 1:", await exportTo("c:/tmp/sld_from_ui.dxf"));

// Block Editor: draw a horizontal line on the EV Charger block, save.
await page.getByRole("button", { name: "BLOCK EDITOR" }).click();
await page.getByRole("button", { name: /EV Charger/ }).first().click();
await page.getByRole("button", { name: "Line", exact: true }).click();
const box = await page.locator("svg.cursor-crosshair").boundingBox();
const y = box.y + box.height * 0.85;
await page.mouse.move(box.x + box.width * 0.35, y);
await page.mouse.down();
await page.mouse.move(box.x + box.width * 0.5, y, { steps: 5 });
await page.mouse.move(box.x + box.width * 0.65, y, { steps: 5 });
await page.mouse.up();
console.log("editor shape count:", await page.getByText(/^\d+ shapes?$/).innerText().catch(() => "(a shape is selected)"));
await page.screenshot({ path: ".shots/sld_block_editor.png" });
await page.getByRole("button", { name: "Save", exact: true }).click();
await page.waitForTimeout(300);
console.log("config POSTs:", posts.filter(u => u.includes("config-file/sldSymbols.json")).length);

await page.getByRole("button", { name: "DIAGRAM" }).click();
console.log("download 2:", await exportTo("c:/tmp/sld_from_ui_edited.dxf"));
console.log("page errors:", errors.length ? errors : "none");
await browser.close();
