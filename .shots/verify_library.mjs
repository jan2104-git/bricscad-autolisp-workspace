import { chromium } from "playwright-core";
const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.route("**/api/**", r => (r.request().method() === "GET" ? r.continue() : r.fulfill({ status: 200, body: "{}" })));
const errors = []; page.on("pageerror", e => errors.push(e.message));
await page.goto("http://localhost:3000/", { waitUntil: "networkidle" });
await page.getByRole("button", { name: "USER INPUTS" }).click();
await page.getByRole("button", { name: "GENERAL INPUTS" }).first().click();
const genNav = await page.locator("div.w-44 button").allInnerTexts();
console.log("General Inputs menu:", genNav.join(" | "));
await page.getByRole("button", { name: "TEMPLATE DETAILS" }).click();
console.log("Template Details cards:", (await page.locator("h2, h3, h4").filter({ hasText: /Logo|Note|Code Standard/ }).allInnerTexts()).join(" | ") || (await page.getByText(/Client Logo|Company Logo|Electrical Code Standard/).allInnerTexts()).join(" | "));
await page.getByRole("button", { name: "LIBRARY", exact: true }).click();
console.log("Library menu:", (await page.locator("div.w-44 button").allInnerTexts()).join(" | "));
for (const [btn, expect] of [["GENERAL NOTES", "OTHER NOTES"], ["M-LEADERS", "MLeader Labels"], ["COMPANY DETAILS", "Company Logo"], ["NOTES LIBRARY", "Add Library Point"]]) {
  await page.locator("div.w-44 button", { hasText: new RegExp(`^${btn}$`) }).click();
  await page.waitForTimeout(300);
  console.log(`  ${btn}:`, (await page.getByText(expect, { exact: false }).count()) > 0 ? "shows content" : "EMPTY");
}
await page.getByRole("button", { name: "Add Library Point" }).click();
await page.locator("textarea").last().fill("TEST NOTE");
console.log("sheet buttons on a note:", (await page.locator("button[title*=\"'s Notes\"]").allInnerTexts()).join(" "));
const row = page.locator("div.rounded-xl", { has: page.locator("textarea") }).last();
for (const s of ["G-01", "E-03"]) { await row.getByRole("button", { name: s, exact: true }).click(); await page.waitForTimeout(200); }
for (const s of ["G-01", "G-02", "E-03"]) console.log(`  TEST NOTE on ${s}:`, (await row.getByRole("button", { name: s, exact: true }).getAttribute("title")).startsWith("Remove") ? "YES" : "no");
await page.screenshot({ path: ".shots/library.png" });
console.log("page errors:", errors.length ? errors : "none");
await browser.close();
