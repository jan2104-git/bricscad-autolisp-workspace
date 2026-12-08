import fs from "fs";
import { generateAutoLispCode } from "../src/utils/lispGenerator";
const p = JSON.parse(fs.readFileSync("projects-data/admin.json", "utf8")).projects.find((x: any) => x.name === "CITY OF COMPTON-AYE");
const code = generateAutoLispCode(p.layouts, p.projectInfo);
const a = code.indexOf("(defun InsertMLeaderAt");
const b = code.indexOf(";; FUNCTION: InsertRasterImage");
const fn = code.slice(a, b);
console.log(fn);
let depth = 0;
for (const ch of fn) { if (ch === "(") depth++; else if (ch === ")") depth--; }
console.log("paren balance in these defuns:", depth);
