import { generateAutoLispCode, DEFAULT_LAYOUTS_CONFIG } from "../src/utils/lispGenerator.ts";
import sample from "../src/config/sampleDefaults.json" with { type: "json" };
const info: any = { ...(sample as any).projectInfo, ...(sample as any), projectName: "TEST", legendImages: { LEG_METER: "data:image/png;base64,AAAA" } };
const code = generateAutoLispCode(DEFAULT_LAYOUTS_CONFIG as any, info, true);
const s = code.indexOf("(defun InsertLegendTableAt");
const e = code.indexOf(";; FUNCTION: InsertKeyTableAt", s);
const strRe = new RegExp('"(?:[^"\\\\]|\\\\.)*"', "g");
const body = code.slice(s, e).split("\n").map(l => l.replace(strRe, '""').split(";")[0]).join("\n");
let d = 0, end = -1;
for (let k = 0; k < body.length; k++) {
  if (body[k] === "(") d++;
  else if (body[k] === ")") { d--; if (d === 0) { end = k; break; } }
}
console.log("trailing after defun:", JSON.stringify(body.slice(end + 1).trim()));
