import * as gen from "../src/utils/lispGenerator";

const nodes = [
  { id: "t1", kind: "transformer", tagName: "T1", name: "XFMR" },
  { id: "p1", kind: "panel", tagName: "P1", name: "MAIN PANEL", connectedToId: "t1" },
  { id: "e1", kind: "evCharger", tagName: "EV1", name: "EV", connectedToId: "p1" },
];
const info: any = { projectName: "TEST", sldEquipment: nodes };
const code = gen.generateAutoLispCode([{ name: "E-03", title: "SLD", scale: "NTS", sheetNumber: "E-03", sldEquipment: { nodes } }] as any, info, true);
const lines = code.split("\n").filter(l => /InsertEquipmentSldNode "|DefineWebSldBlock "|InsertSheetSld|InsertLegendTableAt layoutName/.test(l));
console.log(lines.map(l => l.slice(0, 160)).join("\n") || "(no SLD lines emitted)");
console.log("dwg refs:", (code.match(/\.dwg|EnsureBlockAvailable|libraryPath/g) || []).length);
