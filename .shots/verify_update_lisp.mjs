import { chromium } from "playwright-core";
const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
// Intercept every non-GET API call (incl. /api/save-lisp) — nothing is written to disk.
let saved = null;
await page.route("**/api/**", async r => {
  if (r.request().method() === "GET") return r.continue();
  if (r.request().url().includes("/api/save-lisp")) saved = JSON.parse(r.request().postData() || "{}").code;
  return r.fulfill({ status: 200, contentType: "application/json", body: "{\"success\":true}" });
});
const errors = []; page.on("pageerror", e => errors.push(e.message)); page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
await page.goto("http://localhost:3000/", { waitUntil: "networkidle" });
await page.evaluate(() => {
  const nodes = [
    { id: "sld-1788773548049", kind: "transformer", tagName: "E", status: "Existing", x: 0, y: 0, paramValue: "3Ø 208Y/120V SECONDARY", systemVoltage: "208Y/120" },
    { id: "sld-1788773550289", kind: "panel", tagName: "1", status: "New", x: 0, y: 0, connectedToId: "sld-1788773548049", name: "EV DISTRIBUTION PANEL", panelRatingAmps: 200, breakerRatingAmps: 200, systemVoltage: "208Y/120" },
    { id: "sld-1788773550745", kind: "evCharger", tagName: "2", status: "New", x: 0, y: 0, connectedToId: "sld-1788773550289", name: "EV Charger 01-05", chargerCount: 5, chargerCurrentAmps: 32 },
  ];
  let layouts = JSON.parse(localStorage.getItem("bricscad_layouts_config") || "[]");
  let e03 = layouts.find(l => l.name === "E-03");
  if (!e03) { e03 = { name: "E-03", title: "ELECTRICAL DIAGRAM AND CALCULATIONS", scale: "N.T.S.", blocks: [] }; layouts.push(e03); }
  e03.sldEquipment = { nodes, connections: [] };
  localStorage.setItem("bricscad_layouts_config", JSON.stringify(layouts));
});
await page.reload({ waitUntil: "networkidle" });
saved = null;
await page.getByRole("button", { name: "UPDATE LISP" }).click();
await page.waitForTimeout(2500);
console.log("save-lisp posted:", saved ? "yes" : "NO");
if (saved) {
  console.log("defines InsertSheetSld:", saved.includes("(defun InsertSheetSld"), "| MAIN calls it:", saved.includes("vl-catch-all-apply 'InsertSheetSld"));
  console.log(saved.split("\n").filter(l => l.includes("[SLD] Drew")).map(l => l.trim()).join("\n"));
}
console.log("page errors:", errors.length ? errors.slice(0, 5) : "none");
await browser.close();
