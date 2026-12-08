import fs from "fs";
import { syncCalcsFromEquipment } from "../src/utils/calcSync";
const data = JSON.parse(fs.readFileSync("projects-data/admin.json", "utf8"));
const p = (data.projects || []).find((x: any) => x.name === "CITY OF COMPTON-AYE");
const layouts = p.layouts; const temp = p.projectInfo?.maxAmbientTemp;
const e03 = layouts.find((l: any) => l.name === "E-03");
const panel = e03.sldEquipment.nodes.find((n: any) => n.kind === "subPanel" && n.breakerRatingAmps !== undefined) || e03.sldEquipment.nodes.find((n: any) => n.kind === "panel" && n.breakerRatingAmps !== undefined);
console.log("editing", panel.kind, panel.tagName, panel.name, "breaker", panel.breakerRatingAmps, "-> 225; voltage", panel.systemVoltage);
const snap = (ls: any[]) => ({
  wire: ls.flatMap(l => (l.calculations||[]).filter((c:any)=>c.inputs.tagId.trim()===(panel.tagName||"").trim()).map((c:any)=>`${l.name} tag ${c.inputs.tagId}: I=${c.inputs.customCurrent} cond=${c.outputs.z}`)),
  vd: ls.flatMap(l => (l.voltageDropRows||[]).filter((r:any)=>r.inputs.sourceNodeId===panel.id || (r.inputs.tagId||"").trim()===(panel.tagName||"").trim()).map((r:any)=>`${l.name} VD ${r.inputs.tagId}: I=${r.inputs.current} size=${r.inputs.conductorSize}`)),
  ls: ls.flatMap(l => (l.loadSchedulePanels||[]).flatMap((sp:any)=>sp.circuits.filter((c:any)=>c.sourceNodeId===panel.id).map((c:any)=>`${l.name} ${sp.header?.panelName} ckt ${c.name}: ocpd=${c.ocpdRatingAmps}`)))
});
console.log("BEFORE", snap(layouts));
const edited = layouts.map((l: any) => l.name !== "E-03" ? l : { ...l, sldEquipment: { ...l.sldEquipment, nodes: l.sldEquipment.nodes.map((n: any) => n.id === panel.id ? { ...n, breakerRatingAmps: 225 } : n) } });
const r = syncCalcsFromEquipment(edited, temp);
console.log("changed", r.changed); console.log("AFTER", snap(r.layouts));
const t = syncCalcsFromEquipment(layouts, 50);
console.log("ambient 50C changed", t.changed, t.layouts.flatMap((l:any)=>(l.calculations||[]).map((c:any)=>`${c.inputs.tagId}:${c.inputs.ambientTemp}C ${c.outputs.z}`)));
