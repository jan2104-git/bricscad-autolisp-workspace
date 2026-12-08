import { chromium } from "playwright-core";

const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
// Never let this test write anything on the server (generate_sheets.lsp, project JSON, notes...).
await page.route("**/api/**", route => (route.request().method() === "GET" ? route.continue() : route.fulfill({ status: 200, body: "{}" })));
await page.goto("http://localhost:3000/", { waitUntil: "networkidle" });
await page.getByRole("button", { name: "USER INPUTS" }).click();
await page.getByRole("button", { name: "GENERAL INPUTS" }).first().click();
await page.waitForTimeout(500);

const rowOf = label => page.locator("div.group", { has: page.locator(`label:text-is("${label}")`) }).first();

const county = rowOf("County");
await county.locator("input").fill("ORANGE");
console.log("County before:", await county.locator("input").inputValue());
await county.hover();
await county.getByTitle("Clear County").click();
console.log("County after :", JSON.stringify(await county.locator("input").inputValue()));

const mount = rowOf("EVCS Mounting");
await mount.locator("select").selectOption("WALL MOUNTED");
console.log("Mounting before:", await mount.locator("select").inputValue());
await mount.hover();
await mount.getByTitle("Clear EVCS Mounting").click();
console.log("Mounting after :", JSON.stringify(await mount.locator("select").inputValue()));

await page.screenshot({ path: ".shots/clear_buttons.png" });
await browser.close();
