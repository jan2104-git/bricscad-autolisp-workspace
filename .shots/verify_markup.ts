import fs from "fs";
import { generateAutoLispCode } from "../src/utils/lispGenerator";
import { generateMultiSheetPdf } from "../src/utils/pdfGenerator";
import { squareUpRectangle } from "../src/utils/imageMarkup";

// 2x2 red PNG
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
const p = JSON.parse(fs.readFileSync("projects-data/admin.json", "utf8")).projects.find((x: any) => x.name === "CITY OF COMPTON-AYE");
const rect = squareUpRectangle([[0.30, 0.40], [0.52, 0.29], [0.60, 0.52], [0.37, 0.64]], 1280, 704);
const layouts = p.layouts.map((l: any) => l.name !== "G-01" ? l : {
  ...l,
  blocks: (l.blocks || []).map((b: any) => {
    const n = b.name.toUpperCase();
    if (n !== "LOCATION MAP" && n !== "VICINITY MAP") return b;
    return { ...b, imageData: PNG, imageMarkups: [{ id: "r1", kind: "rect", points: rect }, { id: "l1", kind: "line", points: [[0.1, 0.1], [0.4, 0.2]] }], leaderPin: [0.62, 0.45] };
  })
});
const code = generateAutoLispCode(layouts, p.projectInfo);
console.log(code.split("\n").filter(l => /DrawImageMarkups layoutName|InsertImageMLeader layoutName/.test(l)).map(s => s.trim()).join("\n"));
for (const fn of ["DrawImageMarkups", "InsertImageMLeader", "DeleteWebMarkupsFor", "EnsureMarkupLinetype", "TagWebMarkup", "FindLayoutImageByFile", "ImageFractionToPoint"]) {
  const a = code.indexOf(`(defun ${fn} `);
  let depth = 0, i = a, inStr = false;
  for (; i < code.length; i++) {
    const ch = code[i];
    if (inStr) { if (ch === "\\") { i++; continue; } if (ch === '"') inStr = false; continue; }
    if (ch === '"') { inStr = true; continue; }
    if (ch === ";") { while (i < code.length && code[i] !== "\n") i++; continue; }
    if (ch === "(") depth++;
    else if (ch === ")") { depth--; if (depth === 0) break; }
  }
  console.log(`${fn}: ${a < 0 ? "MISSING" : "balanced, " + (i - a) + " chars"}`);
}
const bytes = await generateMultiSheetPdf(layouts.filter((l: any) => l.name === "G-01"), p.projectInfo, layouts);
fs.writeFileSync(".shots/markup.pdf", bytes);
console.log("pdf bytes", bytes.length);
