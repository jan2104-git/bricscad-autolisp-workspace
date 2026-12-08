import fs from "fs";
import { deriveServiceEquipmentProps, generateAutoLispCode } from "../src/utils/lispGenerator";
const ps = JSON.parse(fs.readFileSync("projects-data/admin.json","utf8")).projects;
for (const name of ["CITY OF COMPTON-AYE","EVM-DG-2025-1192","WESTLAND-AYE"]) {
  const p = ps.find((x:any)=>x.name===name && x.layouts.some((l:any)=>l.sldEquipment?.nodes?.length));
  if (!p) continue;
  console.log(name, JSON.stringify(deriveServiceEquipmentProps(p.layouts.find((l:any)=>l.name==="E-03").sldEquipment.nodes)));
  const code = generateAutoLispCode(p.layouts, { ...p.projectInfo, evChargerName: "TEST CHARGER" });
  console.log("  ", code.split("\n").filter(l=>/"(Transformer|Meter|EVChargerName)/.test(l)).map(s=>s.trim()).join(" | "));
}
