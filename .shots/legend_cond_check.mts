import { generateAutoLispCode, DEFAULT_LAYOUTS_CONFIG } from "../src/utils/lispGenerator.ts";
import sample from "../src/config/sampleDefaults.json" with { type: "json" };
const base: any = { ...(sample as any).projectInfo, ...(sample as any), projectName: "TEST" };
const withChargers = (poles: (2 | 3)[]) => (DEFAULT_LAYOUTS_CONFIG as any[]).map(l => l.name === "E-03"
  ? { ...l, sldEquipment: { nodes: poles.map((p, i) => ({ id: "c" + i, kind: "evCharger", chargerPoles: p })), connections: [] } } : l);
for (const [label, poles, ada] of [["none, ADA No", [], "No"], ["L2 only, ADA Yes", [2], "Yes"], ["L2+L3, ADA No", [2, 3], "No"]] as const) {
  const code = generateAutoLispCode(withChargers([...poles]), { ...base, adaRequired: ada }, true);
  const call = code.slice(code.indexOf("(InsertLegendTableAt layoutName"), code.indexOf("(InsertLegendTableAt layoutName") + 2500);
  console.log(label, "->", ["LEG_LEVEL2_EV", "LEG_LEVEL3_EV", "LEG_ISA_VAN_SIGNAGE"].filter(b => call.includes(`"${b}"`)).join(", ") || "(none)");
}
