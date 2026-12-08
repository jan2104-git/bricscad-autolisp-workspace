import fs from "fs";
import { generateAutoLispCode } from "../src/utils/lispGenerator";
const p = JSON.parse(fs.readFileSync("projects-data/admin.json", "utf8")).projects.find((x: any) => x.name === "CITY OF COMPTON-AYE");
const withVicinity = p.layouts.map((l: any) => l.name !== "G-01" ? l : {
  ...l,
  blocks: (l.blocks || []).map((b: any) => b.name.toUpperCase() === "VICINITY MAP" || b.name.toUpperCase() === "LOCATION MAP"
    ? { ...b, imageData: "data:image/png;base64,AAAA", imageFade: 60 } : b)
});
const code = generateAutoLispCode(withVicinity, { ...p.projectInfo, titleBlockNoteText: "THIS DRAWING IS THE PROPERTY OF ILLUMINE INTERNATIONAL INC." });
const i = code.indexOf("PROPERTY OF");
console.log(i < 0 ? "NOTE NOT FOUND" : code.slice(i - 60, i + 50));
console.log(code.split("\n").filter(l => l.includes("SetLayoutImagesFadeByFile layoutName")).map(s => s.trim()).join("\n"));
