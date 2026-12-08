import fs from "fs";
import path from "path";
import { syncCalcsFromEquipment } from "../src/utils/calcSync";
const dir = "projects-data";
for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".json"))) {
  const data = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
  const projects = data.projects || [data];
  for (const p of projects) {
    const layouts = p.layouts; const info = p.projectInfo || {};
    if (!Array.isArray(layouts)) continue;
    const t0 = performance.now();
    const a = syncCalcsFromEquipment(layouts, info.maxAmbientTemp);
    const ms = (performance.now() - t0).toFixed(1);
    const b = syncCalcsFromEquipment(a.layouts, info.maxAmbientTemp);
    const count = (ls: any[], k: string) => ls.reduce((n, l) => n + (l[k]?.length || 0), 0);
    console.log(`${f} :: ${p.name || p.id || "-"} | pass1 changed=${a.changed} (${ms}ms) pass2 changed=${b.changed} | wire=${count(a.layouts,"calculations")} vd=${count(a.layouts,"voltageDropRows")} panels=${count(a.layouts,"loadSchedulePanels")} sheets=${layouts.length}->${a.layouts.length}`);
  }
}
