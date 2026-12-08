import express from "express";
import path from "path";
import fs from "fs";
import os from "os";
import crypto from "crypto";
import { spawn } from "child_process";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";
import Anthropic from "@anthropic-ai/sdk";

dotenv.config();

// Base directory for everything this server writes at runtime (tester data, generated LISP,
// uploaded images, notes). Defaults to the app's own folder — unchanged local-dev behavior — but
// on a host where the deployed app folder is read-only at runtime (e.g. Azure App Service's "Run
// From Package" zip deploy mounts wwwroot read-only), set DATA_DIR to a writable, persistent
// path outside it (Azure's /home mount) via an Application Setting. Reading src/config/*.json
// (labels, coordinates, uatModules, etc. — see CONFIG_DIR below) is unaffected either way, since
// only writes fail under a read-only mount; those still read the shipped file by default and
// only fall back to DATA_DIR once something's actually been edited and saved there.
const DATA_DIR = process.env.DATA_DIR || process.cwd();

// src/config/*.json (labels, coordinates, uatModules, panel name options, etc.) ships as part of
// the built app — CONFIG_DIR is that bundled, potentially-read-only-at-runtime copy. Reads check
// DATA_DIR's own copy first (an admin's saved edit via the config-file API below) and fall back
// to the bundled copy if nothing's been saved there yet, so the app's shipped defaults are always
// readable even before DATA_DIR has anything in it. Writes always target DATA_DIR, never the
// bundle itself.
const CONFIG_DIR = path.join(process.cwd(), "src", "config");
const DATA_CONFIG_DIR = path.join(DATA_DIR, "src", "config");

function isValidConfigName(name: string): boolean {
  return /^[\w.-]+\.json$/.test(name);
}

function configReadPath(name: string): string | null {
  if (!isValidConfigName(name)) return null;
  const overridden = path.join(DATA_CONFIG_DIR, name);
  if (path.dirname(overridden) === DATA_CONFIG_DIR && fs.existsSync(overridden)) return overridden;
  const bundled = path.join(CONFIG_DIR, name);
  return path.dirname(bundled) === CONFIG_DIR ? bundled : null;
}

function configWritePath(name: string): string | null {
  if (!isValidConfigName(name)) return null;
  const full = path.join(DATA_CONFIG_DIR, name);
  return path.dirname(full) === DATA_CONFIG_DIR ? full : null;
}

const app = express();
const PORT = process.env.PORT || 3000;

// Default express.json() body limit is 100kb — the generated AutoLISP file is a single large
// text blob (100KB+ and growing with every new sheet/table) sent as one JSON string, so it blows
// past that silently (PayloadTooLargeError) well before it's "large" by any real standard.
app.use(express.json({ limit: "50mb" }));

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY || "",
});

// AI Chat/Generator Endpoint
app.post("/api/claude/chat", async (req, res) => {
  try {
    const { messages, systemInstruction } = req.body;
    if (!messages || !Array.isArray(messages)) {
      return res.status(400).json({ error: "Messages array is required" });
    }

    if (!process.env.ANTHROPIC_API_KEY) {
      return res.status(500).json({
        error: "ANTHROPIC_API_KEY is not configured on the server. Please add it in Settings > Secrets.",
      });
    }

    const formattedMessages = messages.map((m: any) => ({
      role: m.role === "assistant" ? "assistant" as const : "user" as const,
      content: m.content,
    }));

    const response = await anthropic.messages.create({
      model: "claude-sonnet-5",
      max_tokens: 4096,
      system: systemInstruction || "You are an expert AutoCAD and BricsCAD AutoLISP developer.",
      messages: formattedMessages,
      temperature: 0.2,
    });

    const text = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === "text")
      .map((block) => block.text)
      .join("");

    res.json({ text });
  } catch (error: any) {
    console.error("Claude API error:", error);
    res.status(500).json({ error: error.message || "Failed to generate AI response" });
  }
});

// Save LISP to Disk Endpoint
app.post("/api/save-lisp", (req, res) => {
  try {
    const { code, images, projectSlug } = req.body;
    if (typeof code !== "string") {
      return res.status(400).json({ error: "Code content is required" });
    }
    const lspPath = path.join(DATA_DIR, "generate_sheets.lsp");
    const safePath = lspPath.replace(/\\/g, "/");

    // Reference images (G-01 Location Map / Vicinity Map uploads) — written alongside the .lsp
    // so InsertRasterImage's -IMAGEATTACH call can find them by absolute path.
    const imageDir = path.join(DATA_DIR, "images");
    if (Array.isArray(images) && images.length > 0) {
      fs.mkdirSync(imageDir, { recursive: true });
      for (const img of images) {
        if (!img || typeof img.fileName !== "string" || typeof img.dataUri !== "string") continue;
        const match = img.dataUri.match(/^data:image\/\w+;base64,(.+)$/);
        if (!match) continue;
        fs.writeFileSync(path.join(imageDir, img.fileName), Buffer.from(match[1], "base64"));
      }
    }
    const safeImageDir = imageDir.replace(/\\/g, "/");

    const processedCode = code
      .replace("@@LISP_FILE_PATH@@", safePath)
      .replace(/@@IMAGE_DIR@@/g, safeImageDir);
    fs.writeFileSync(lspPath, processedCode, "utf8");

    // Per-project archival copy, named after this project's own unique C:<slug>_MAIN command
    // (see projectCommandSlug in lispGenerator.ts) — generate_sheets.lsp above stays the single
    // fixed path the BricsCAD-side (load ...) / APPLOAD shortcut always points to for the
    // currently active project, so it's left as-is; this copy is what keeps two different
    // projects' saved LISP from overwriting each other on disk.
    if (typeof projectSlug === "string" && projectSlug.trim()) {
      try {
        const projectsDir = path.join(DATA_DIR, "projects");
        fs.mkdirSync(projectsDir, { recursive: true });
        fs.writeFileSync(path.join(projectsDir, `${projectSlug}.lsp`), processedCode, "utf8");
      } catch (archiveError) {
        console.error("Failed to save per-project LISP archive:", archiveError);
      }
    }

    res.json({ success: true, message: "LISP code successfully saved to disk!" });
  } catch (error: any) {
    console.error("Failed to save LISP code:", error);
    res.status(500).json({ error: error.message || "Failed to save LISP file to disk" });
  }
});

// Builds the throwaway Python/pywin32 script /api/open-in-bricscad below spawns — a trimmed
// version of what generatePythonController (lispGenerator.ts) writes for manual download: attach
// to a running BricsCAD via COM (or launch one), load generate_sheets.lsp into the active
// document (or a fresh one), and run this project's own registered command. Unlike the downloaded
// script, it never saves a .dwg/.pdf — this button is "open and run", not "export".
function buildOpenInBricscadScript(lspPath: string, mainCommand: string): string {
  const lispSafePath = lspPath.replace(/\\/g, "/");
  return `import os
import sys
import time
import win32com.client

LISP_PATH = ${JSON.stringify(lispSafePath)}
MAIN_COMMAND = ${JSON.stringify(mainCommand)}

def connect_to_bricscad():
    try:
        app = win32com.client.GetActiveObject("BricscadApp.AcadApplication")
    except Exception:
        try:
            app = win32com.client.Dispatch("BricscadApp.AcadApplication")
            app.Visible = True
        except Exception as e:
            print(f"[FATAL ERROR] Failed to launch BricsCAD via COM: {e}")
            sys.exit(1)
    try:
        app.WindowState = 3
    except Exception:
        pass
    return app

app = connect_to_bricscad()
doc = app.ActiveDocument
if doc is None:
    doc = app.Documents.Add()
doc.SendCommand('(load "' + LISP_PATH + '")\\n')
time.sleep(1)
doc.SendCommand(MAIN_COMMAND + "\\n")
print("[SUCCESS] Loaded and ran " + MAIN_COMMAND + " in BricsCAD.")

try:
    os.remove(__file__)
except Exception:
    pass
`;
}

// Open in BricsCAD Endpoint — the local server IS the same machine BricsCAD runs on (this is a
// single-user local tool, not a hosted multi-tenant app), so it can drive it directly instead of
// making the user download a script and run it themselves in a terminal (see the "DWG Script"
// download, which still exists for the save-a-real-.dwg-and-PDF workflow). Only ever loads
// whatever generate_sheets.lsp already has on disk — every edit already keeps that file current
// via /api/save-lisp, so there's nothing new to write here.
app.post("/api/open-in-bricscad", (req, res) => {
  const { mainCommand } = req.body;
  if (typeof mainCommand !== "string" || !/^[A-Z0-9_]{1,60}$/.test(mainCommand)) {
    return res.status(400).json({ error: "A valid mainCommand (this project's registered AutoLISP command) is required" });
  }
  const lspPath = path.join(DATA_DIR, "generate_sheets.lsp");
  if (!fs.existsSync(lspPath)) {
    return res.status(400).json({ error: "generate_sheets.lsp not found on disk yet — click Save to Disk first" });
  }
  try {
    const scriptPath = path.join(os.tmpdir(), `bricscad-open-in-${Date.now()}.py`);
    fs.writeFileSync(scriptPath, buildOpenInBricscadScript(lspPath, mainCommand), "utf8");
    const child = spawn("py", ["-3", scriptPath], { stdio: "ignore", detached: true });
    let responded = false;
    child.once("error", (err) => {
      if (responded) return;
      responded = true;
      console.error("Failed to launch BricsCAD automation script:", err);
      res.status(500).json({ error: `Failed to launch Python (is it installed and on PATH?): ${err.message}` });
    });
    child.once("spawn", () => {
      if (responded) return;
      responded = true;
      child.unref();
      res.json({ success: true });
    });
  } catch (error: any) {
    console.error("Failed to open in BricsCAD:", error);
    res.status(500).json({ error: error.message || "Failed to open in BricsCAD" });
  }
});

// Read layout list from generate_sheets.lsp on disk
app.get("/api/read-layouts", (req, res) => {
  try {
    const lspPath = path.join(DATA_DIR, "generate_sheets.lsp");
    const code = fs.readFileSync(lspPath, "utf8");
    // Parse lines inside (setq targetLayouts '( ... ))
    const match = code.match(/\(setq targetLayouts '\(([\s\S]*?)\)\)/);
    if (!match) return res.json({ layouts: [] });
    const layouts = match[1]
      .split("\n")
      .map(l => l.trim().replace(/^"|"$/g, ""))
      .filter(l => l.length > 0 && !l.startsWith(";"));
    res.json({ layouts });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Save Notes Library to disk as notes.json — kept in sync with the web UI's Notes Library
// (projectInfo.notesLibrary) every time a note is added/edited/removed there, so the list is
// also readable/editable outside the browser (unlike coordinates.json/font.json/pageSetup.json,
// which are static and only ever hand-edited).
app.post("/api/save-notes", (req, res) => {
  try {
    const { notesLibrary } = req.body;
    if (!Array.isArray(notesLibrary)) {
      return res.status(400).json({ error: "notesLibrary array is required" });
    }
    const notesPath = path.join(DATA_DIR, "src", "config", "notes.json");
    fs.writeFileSync(notesPath, JSON.stringify({ notesLibrary }, null, 2), "utf8");
    res.json({ success: true });
  } catch (error: any) {
    console.error("Failed to save notes.json:", error);
    res.status(500).json({ error: error.message || "Failed to save notes.json" });
  }
});

// Read Notes Library from notes.json on disk — used on app startup so notes persist across
// browsers/machines instead of living only in one browser's localStorage.
app.get("/api/read-notes", (req, res) => {
  try {
    const notesPath = path.join(DATA_DIR, "src", "config", "notes.json");
    if (!fs.existsSync(notesPath)) return res.json({ notesLibrary: [] });
    const parsed = JSON.parse(fs.readFileSync(notesPath, "utf8"));
    res.json({ notesLibrary: parsed.notesLibrary || [] });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Aerial View tab: map image of the site, returned as a data URI. Sources (src/config/aerialView.json):
// "usgs" — USGS National Map export (public domain, no key; a plain address is geocoded with the
// US Census geocoder first), or "google" — Google Maps Static API, proxied here so
// GOOGLE_MAPS_API_KEY (.env) never reaches the browser.
const WEB_MERCATOR_R = 6378137;
const MERCATOR_M_PER_PX_Z0 = (2 * Math.PI * WEB_MERCATOR_R) / 256; // web-map zoom 0, 256px tiles

async function resolveLatLng(center: string, cfg: any): Promise<{ lat: number; lng: number }> {
  const m = center.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (m) return { lat: Number(m[1]), lng: Number(m[2]) };
  const url = new URL(cfg.geocoderUrl);
  url.searchParams.set("address", center);
  url.searchParams.set("benchmark", cfg.geocoderBenchmark);
  url.searchParams.set("format", "json");
  const data: any = await (await fetch(url)).json();
  const coords = data?.result?.addressMatches?.[0]?.coordinates;
  if (!coords) throw new Error(`Address not found by the US Census geocoder: "${center}". Enter lat, lng instead.`);
  return { lat: coords.y, lng: coords.x };
}

async function imageResponseToDataUri(response: Response, sourceLabel: string): Promise<string> {
  const contentType = response.headers.get("content-type") || "";
  if (!response.ok || !contentType.startsWith("image/")) {
    const detail = (await response.text()).slice(0, 300);
    throw Object.assign(new Error(`${sourceLabel} returned ${response.status}: ${detail}`), { status: 502 });
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  return `data:${contentType};base64,${buffer.toString("base64")}`;
}

// General Inputs: auto-fills Site Coordinates from the typed address (same US Census geocoder).
app.post("/api/geocode", async (req, res) => {
  try {
    const cfgPath = configReadPath("aerialView.json");
    if (!cfgPath) return res.status(500).json({ error: "aerialView.json config not found." });
    const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf-8"));
    const address = typeof req.body?.address === "string" ? req.body.address.trim() : "";
    if (!address) return res.status(400).json({ error: "Enter the address first." });
    const { lat, lng } = await resolveLatLng(address, cfg);
    res.json({ lat, lng });
  } catch (e: any) {
    res.status(404).json({ error: e.message || "Geocoding failed" });
  }
});

app.post("/api/aerial-image", async (req, res) => {
  try {
    const cfgPath = configReadPath("aerialView.json");
    if (!cfgPath) return res.status(500).json({ error: "aerialView.json config not found." });
    const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf-8"));

    const center = typeof req.body?.center === "string" ? req.body.center.trim() : "";
    let zoom = Math.round(Number(req.body?.zoom));
    // Scale mode (Site Plan tab): the image must span exactly this many ground meters across its
    // width, so it prints true to the chosen drawing scale. Replaces zoom.
    const groundWidthM = Number(req.body?.groundWidthM);
    const scaled = Number.isFinite(groundWidthM) && groundWidthM > 0;
    const width = Math.round(Number(req.body?.width));
    const height = Math.round(Number(req.body?.height));
    const mapType = String(req.body?.mapType || "");
    const source = cfg.sources.find((s: { id: string }) => s.id === String(req.body?.source || cfg.defaultSource));
    if (!center) return res.status(400).json({ error: "Enter the site address or coordinates first." });
    if (!source) return res.status(400).json({ error: `Unknown source "${req.body?.source}".` });
    if (!cfg.mapTypes.some((t: { id: string }) => t.id === mapType)) return res.status(400).json({ error: `Unknown map type "${mapType}".` });
    if (!scaled && !(zoom >= cfg.minZoom && zoom <= cfg.maxZoom)) return res.status(400).json({ error: `Zoom must be ${cfg.minZoom}-${cfg.maxZoom}.` });
    if (!(width >= 1 && width <= cfg.maxSidePx && height >= 1 && height <= cfg.maxSidePx)) {
      return res.status(400).json({ error: `Image size must be 1-${cfg.maxSidePx}px per side.` });
    }

    // Scale mode: Web Mercator meters per (logical) pixel needed so `width` px = groundWidthM on the
    // ground at this latitude (Mercator stretches by 1/cos(lat)).
    let exactMPerPx: number | null = null;
    let crop = 1;
    if (scaled) {
      const { lat } = await resolveLatLng(center, cfg);
      exactMPerPx = groundWidthM / Math.cos((lat * Math.PI) / 180) / width;
      // Google only takes whole zooms: the closest one that still covers the area, cropped to it
      // by the client (crop = kept fraction of each side). USGS takes the exact bbox below.
      zoom = Math.min(cfg.maxZoom, Math.max(cfg.minZoom, Math.floor(Math.log2(MERCATOR_M_PER_PX_Z0 / exactMPerPx))));
      crop = exactMPerPx / (MERCATOR_M_PER_PX_Z0 / 2 ** zoom);
      if (source.id === "google" && crop > 1) {
        return res.status(400).json({ error: "That scale is too small an area for Google's closest zoom — pick a larger scale or USGS." });
      }
    }

    let dataUri: string;
    if (source.id === "google") {
      const key = process.env.GOOGLE_MAPS_API_KEY;
      if (!key) return res.status(500).json({ error: "GOOGLE_MAPS_API_KEY is not set in .env on the server." });
      const url = new URL(source.staticMapsUrl);
      url.searchParams.set("center", center);
      url.searchParams.set("zoom", String(zoom));
      url.searchParams.set("size", `${width}x${height}`);
      url.searchParams.set("scale", String(cfg.scale));
      url.searchParams.set("maptype", mapType);
      url.searchParams.set("format", "png");
      url.searchParams.set("key", key);
      dataUri = await imageResponseToDataUri(await fetch(url), "Google Maps");
    } else {
      // Same ground area Google shows for this zoom/size, as a Web Mercator bbox.
      const { lat, lng } = await resolveLatLng(center, cfg);
      const x = WEB_MERCATOR_R * (lng * Math.PI) / 180;
      const y = WEB_MERCATOR_R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
      const mPerPx = exactMPerPx ?? MERCATOR_M_PER_PX_Z0 / 2 ** zoom;
      crop = 1; // exact bbox — nothing to crop
      const hw = (width / 2) * mPerPx, hh = (height / 2) * mPerPx;
      const url = new URL(source.exportUrl.replace("{service}", source.services[mapType]));
      url.searchParams.set("bbox", [x - hw, y - hh, x + hw, y + hh].map(v => v.toFixed(2)).join(","));
      url.searchParams.set("bboxSR", "3857");
      url.searchParams.set("imageSR", "3857");
      url.searchParams.set("size", `${width * cfg.scale},${height * cfg.scale}`);
      url.searchParams.set("format", "png");
      url.searchParams.set("f", "image");
      dataUri = await imageResponseToDataUri(await fetch(url), "USGS National Map");
    }
    res.json({ dataUri, zoom, crop });
  } catch (error: any) {
    console.error("Aerial image error:", error);
    res.status(error.status || 500).json({ error: error.message || "Failed to fetch aerial image" });
  }
});

// Lets the frontend build tester links off this machine's LAN IP instead of whatever origin the
// admin happens to be browsing from — opening the admin UI via "localhost" (easy to do out of
// habit) bakes a link into every "New Link" click that only ever resolves on that one machine.
// Picks the first non-internal IPv4 interface; falls back to null if none is found (e.g. no
// network adapter), in which case the frontend just keeps using window.location.origin as-is.
app.get("/api/server-address", (req, res) => {
  const interfaces = os.networkInterfaces();
  let lanIp: string | null = null;
  for (const entries of Object.values(interfaces)) {
    const match = entries?.find(e => e.family === "IPv4" && !e.internal);
    if (match) { lanIp = match.address; break; }
  }
  res.json({ lanUrl: lanIp ? `http://${lanIp}:${PORT}` : null });
});

// Multi-user Project Storage — one JSON file per TESTER (a UAT tester's, or the admin's own),
// keyed by a slug that doubles as the tester's shareable URL segment (see /p/:slug on the
// frontend). Lets every tester's inputs live on the server instead of only their own browser's
// localStorage, so the admin (whoever runs this server) can open and review anyone's work.
// A single tester slug/link can hold MULTIPLE named projects (projects[]) — the tester never gets
// a second URL, they create/switch projects from within the one page their link opens.
const PROJECTS_DATA_DIR = path.join(DATA_DIR, "projects-data");

interface StoredProject {
  id: string;
  name: string;
  layouts: any[];
  projectInfo: Record<string, any>;
  createdAt: string;
  updatedAt: string;
}

interface StoredTesterRecord {
  ownerName: string;
  role?: string; // descriptive label (Designer/Engineer/QC/...) — moduleId is what actually drives access
  moduleId: string;
  activeProjectId: string;
  projects: StoredProject[];
  createdAt: string;
  updatedAt: string;
}

// Fallback for tester records saved before UAT modules existed, or a request that omits
// moduleId entirely — resolved from uatModules.json's own first entry (not a hardcoded id) so
// this can never drift out of sync with whatever modules actually exist, the way a literal
// string like "electrical-calcs" silently did once uatModules.json's ids changed out from under
// it. Re-reads the file per call — this only fires for legacy/flat records or a missing
// moduleId, never the normal case (an existing record's own moduleId), so it's not a hot path.
function getDefaultModuleId(): string {
  try {
    const modulesPath = configReadPath("uatModules.json");
    if (!modulesPath) return "1";
    const raw = JSON.parse(fs.readFileSync(modulesPath, "utf8"));
    return raw[0]?.id || "1";
  } catch {
    return "1";
  }
}

function safeProjectPath(slug: string): string | null {
  if (!/^[\w-]+$/.test(slug)) return null;
  return path.join(PROJECTS_DATA_DIR, `${slug}.json`);
}

// Writes via temp-file-then-rename instead of a direct fs.writeFileSync — a rename on the same
// filesystem is atomic, so a save that gets interrupted (host restart, redeploy, disk full)
// leaves either the old file intact or the new one complete, never a truncated/corrupt half-write
// that then fails to JSON.parse on the next read with no fallback.
function writeJsonAtomic(filePath: string, data: unknown) {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
}

// One version back, not version history — protects against THIS write being bad, not "what did
// this look like last week". Only meaningful before an OVERWRITE; nothing to protect on a
// project's first-ever save. Failure here is logged, never blocks the actual save.
function backupBeforeOverwrite(full: string, slug: string) {
  if (!fs.existsSync(full)) return;
  try {
    const backupsDir = path.join(PROJECTS_DATA_DIR, ".backups");
    fs.mkdirSync(backupsDir, { recursive: true });
    fs.copyFileSync(full, path.join(backupsDir, `${slug}.json`));
  } catch (e) {
    console.error("Backup failed (non-fatal):", e);
  }
}

// One-time shape migration — records saved before multi-project support stored a single flat
// { layouts, projectInfo } directly on the record instead of inside projects[]. Wraps any flat
// record into the nested shape the rest of this file expects, so already-in-flight tester data
// (real UAT inputs already collected) doesn't just disappear under the new shape.
function normalizeTesterRecord(raw: any, slug: string): StoredTesterRecord {
  if (raw && Array.isArray(raw.projects)) {
    return { moduleId: raw.moduleId || getDefaultModuleId(), ...raw } as StoredTesterRecord;
  }
  const now = new Date().toISOString();
  const migrated: StoredProject = {
    id: "p1",
    name: raw?.projectInfo?.projectName || raw?.ownerName || slug,
    layouts: raw?.layouts || [],
    projectInfo: raw?.projectInfo || {},
    createdAt: raw?.createdAt || now,
    updatedAt: raw?.updatedAt || now
  };
  return {
    ownerName: raw?.ownerName || "",
    role: raw?.role || "",
    moduleId: raw?.moduleId || getDefaultModuleId(),
    activeProjectId: migrated.id,
    projects: [migrated],
    createdAt: raw?.createdAt || now,
    updatedAt: raw?.updatedAt || now
  };
}

function readTesterRecord(slug: string): StoredTesterRecord | null {
  const full = safeProjectPath(slug);
  if (!full || !fs.existsSync(full)) return null;
  return normalizeTesterRecord(JSON.parse(fs.readFileSync(full, "utf8")), slug);
}

// Full list is admin-only — a tester's own slug is unguessable (name + random suffix) and IS
// their credential for their own project, but nothing should let one tester enumerate every other
// tester's slug. Only enforced when ADMIN_ACCESS_CODE is actually set, so local/dev use without
// the env var configured isn't locked out.
function isAdminRequest(req: express.Request): boolean {
  const code = process.env.ADMIN_ACCESS_CODE;
  if (!code) return true;
  return req.query.adminCode === code || req.headers["x-admin-code"] === code;
}

app.get("/api/projects", (req, res) => {
  if (!isAdminRequest(req)) return res.status(401).json({ error: "Admin access code required" });
  try {
    fs.mkdirSync(PROJECTS_DATA_DIR, { recursive: true });
    const files = fs.readdirSync(PROJECTS_DATA_DIR).filter(f => f.endsWith(".json"));
    const projects = files
      .map(f => {
        try {
          const slug = f.replace(/\.json$/, "");
          const record = normalizeTesterRecord(JSON.parse(fs.readFileSync(path.join(PROJECTS_DATA_DIR, f), "utf8")), slug);
          return {
            slug,
            ownerName: record.ownerName,
            role: record.role || "",
            moduleId: record.moduleId,
            projects: record.projects.map(p => ({
              id: p.id,
              name: p.name,
              updatedAt: p.updatedAt,
              feedback: p.projectInfo?.feedback || "",
              // Developer-curated UAT checklist sign-off (Feedback tab) — tabFeedback is keyed by
              // workspace tab id (Web Sections), entityFeedback by the tester's assigned UAT
              // module's bricscadEntities free-text name. Both come from what the developer picked
              // in Settings > Modules, not from raw sheet/block data, so the UAT Report table's
              // columns stay a fixed, developer-chosen checklist instead of one column per every
              // block that happens to exist on any sheet.
              tabFeedback: p.projectInfo?.tabFeedback || {},
              entityFeedback: p.projectInfo?.entityFeedback || {}
            })),
            createdAt: record.createdAt,
            updatedAt: record.updatedAt
          };
        } catch {
          return null;
        }
      })
      .filter((p): p is NonNullable<typeof p> => p !== null)
      .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
    res.json({ projects });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/projects/:slug", (req, res) => {
  try {
    const record = readTesterRecord(req.params.slug);
    if (!record) return res.status(404).json({ error: "Not found" });
    res.json(record);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Upserts ONE project within a tester's list (identified by project.id) and marks it active.
// Covers both the tester's own debounced autosave and creating a brand new project slot — the
// caller sends whichever project changed, not the whole list.
app.post("/api/projects/:slug", (req, res) => {
  try {
    const full = safeProjectPath(req.params.slug);
    if (!full) return res.status(400).json({ error: "Invalid project slug" });
    fs.mkdirSync(PROJECTS_DATA_DIR, { recursive: true });
    const existing = fs.existsSync(full) ? normalizeTesterRecord(JSON.parse(fs.readFileSync(full, "utf8")), req.params.slug) : null;
    const { ownerName, role, moduleId, activeProjectId, project } = req.body;
    const now = new Date().toISOString();

    const projects = existing ? [...existing.projects] : [];
    if (project?.id) {
      const idx = projects.findIndex(p => p.id === project.id);
      const merged: StoredProject = {
        id: project.id,
        name: project.name ?? projects[idx]?.name ?? "Untitled Project",
        layouts: project.layouts ?? projects[idx]?.layouts ?? [],
        projectInfo: project.projectInfo ?? projects[idx]?.projectInfo ?? {},
        createdAt: projects[idx]?.createdAt || now,
        updatedAt: now
      };
      if (idx >= 0) projects[idx] = merged; else projects.push(merged);
    }

    const record: StoredTesterRecord = {
      ownerName: ownerName ?? existing?.ownerName ?? "",
      role: role ?? existing?.role ?? "",
      moduleId: moduleId ?? existing?.moduleId ?? getDefaultModuleId(),
      activeProjectId: activeProjectId ?? existing?.activeProjectId ?? projects[0]?.id ?? "",
      projects,
      createdAt: existing?.createdAt || now,
      updatedAt: now
    };
    backupBeforeOverwrite(full, req.params.slug);
    writeJsonAtomic(full, record);
    res.json({ success: true, record });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to save project" });
  }
});

// Admin-only — deletes a tester outright, all of their projects included (used by the Settings >
// UAT Tester Links table). Not exposed to the tester themselves; their own slug lets them
// read/write their own projects but not wipe the whole thing.
app.delete("/api/projects/:slug", (req, res) => {
  if (!isAdminRequest(req)) return res.status(401).json({ error: "Admin access code required" });
  try {
    const full = safeProjectPath(req.params.slug);
    if (!full) return res.status(400).json({ error: "Invalid project slug" });
    // Soft-delete — moved into .trash/ instead of erased, so an accidental click is recoverable
    // (manually, by moving the file back out) instead of instantly and permanently gone.
    if (fs.existsSync(full)) {
      const trashDir = path.join(PROJECTS_DATA_DIR, ".trash");
      fs.mkdirSync(trashDir, { recursive: true });
      fs.renameSync(full, path.join(trashDir, `${req.params.slug}-${Date.now()}.json`));
    }
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to delete project" });
  }
});

// Deletes ONE project from a tester's list without touching the rest — used both by the tester's
// own "delete this project" action and by the admin drilling into a tester's project list. If the
// deleted project was the active one, falls back to whatever's now first (or "" if none remain).
app.delete("/api/projects/:slug/:projectId", (req, res) => {
  try {
    const full = safeProjectPath(req.params.slug);
    if (!full || !fs.existsSync(full)) return res.status(404).json({ error: "Not found" });
    const record = normalizeTesterRecord(JSON.parse(fs.readFileSync(full, "utf8")), req.params.slug);
    const projects = record.projects.filter(p => p.id !== req.params.projectId);
    const activeProjectId = record.activeProjectId === req.params.projectId
      ? (projects[0]?.id || "")
      : record.activeProjectId;
    const updated: StoredTesterRecord = { ...record, projects, activeProjectId, updatedAt: new Date().toISOString() };
    backupBeforeOverwrite(full, req.params.slug);
    writeJsonAtomic(full, updated);
    res.json({ success: true, record: updated });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to delete project" });
  }
});

// Admin Accounts — named, password-protected accounts that gate access to Admin Mode via their
// own shareable link (yoursite.com/a/<slug>, mirroring a tester's /p/<slug> — see adminSlug in
// App.tsx), not a same-page toggle. Deliberately separate from ADMIN_ACCESS_CODE above (an
// optional server-operator deployment secret sent as a query param/header) and from a tester's
// `role` field (just a descriptive label) — this is the actual credential check for "who's
// allowed into Admin Mode." Only created/managed from the app's own Developer Mode UI (root "/"
// instance); passwords are hashed (scrypt + a random salt per account) and never stored or sent
// back to the client in any form.
const ADMIN_ACCOUNTS_PATH = path.join(DATA_DIR, "admin-accounts.json");

interface StoredAdminAccount {
  id: string;
  slug: string;
  name: string;
  passwordHash: string;
  salt: string;
  // Which UAT module (uatModules.json) restricts this admin's own workspace tabs — same
  // mechanism as a tester's moduleId. Empty/undefined means Full Access (every tab), the
  // behavior every admin account had before this field existed, so old records stay unrestricted.
  moduleId?: string;
  createdAt: string;
  updatedAt: string;
}

function readAdminAccounts(): StoredAdminAccount[] {
  if (!fs.existsSync(ADMIN_ACCOUNTS_PATH)) return [];
  try {
    return JSON.parse(fs.readFileSync(ADMIN_ACCOUNTS_PATH, "utf8"));
  } catch {
    return [];
  }
}

function writeAdminAccounts(accounts: StoredAdminAccount[]) {
  writeJsonAtomic(ADMIN_ACCOUNTS_PATH, accounts);
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

function verifyPassword(password: string, account: StoredAdminAccount): boolean {
  const candidate = Buffer.from(hashPassword(password, account.salt), "hex");
  const actual = Buffer.from(account.passwordHash, "hex");
  return candidate.length === actual.length && crypto.timingSafeEqual(candidate, actual);
}

// Public shape — every field except the credentials, safe to send to the Developer Mode UI that
// manages this list (never sent to an /a/<slug> visitor pre-login — see the by-slug endpoint
// below, which returns only a name, not this whole roster).
function toPublicAdminAccount(a: StoredAdminAccount) {
  return { id: a.id, slug: a.slug, name: a.name, moduleId: a.moduleId || "", createdAt: a.createdAt, updatedAt: a.updatedAt };
}

// Admin-only-UI list (Developer Mode's Manage Admins modal) — includes every account's slug so
// each row's link can be built/copied. Not restricted by ADMIN_ACCESS_CODE, same trust model as
// the rest of this section (see the POST comment below).
app.get("/api/admins", (req, res) => {
  try {
    res.json({ admins: readAdminAccounts().map(toPublicAdminAccount) });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Public lookup for the /a/<slug> login screen — returns only the name and moduleId for that one
// account (so the screen can say "Log in as X"), never the full roster, so a link recipient can't
// enumerate every other admin's name/slug just by loading their own link. moduleId is safe to
// include (not a credential) — also reused by an already-logged-in session to pick up a Module
// change without requiring the admin to log in again (see the refresh effect in App.tsx).
app.get("/api/admins/by-slug/:slug", (req, res) => {
  try {
    const account = readAdminAccounts().find(a => a.slug === req.params.slug);
    if (!account) return res.status(404).json({ error: "Not found" });
    res.json({ name: account.name, moduleId: account.moduleId || "" });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Creating/renaming/removing accounts isn't itself further gated server-side — same trust model
// as tester creation (POST /api/projects/:slug), which relies entirely on the client only
// exposing this form while appMode === "developer". Not a hardened multi-tenant permission
// system, just enough to stop a click-through into Admin Mode. slug is minted client-side
// (App.tsx's generateAdminLink, same name-slugify + random-suffix pattern as a tester's own
// generateTesterLink) and must be unique.
app.post("/api/admins", (req, res) => {
  try {
    const name = String(req.body?.name || "").trim();
    const password = String(req.body?.password || "");
    const slug = String(req.body?.slug || "");
    // Unset/omitted moduleId means Full Access — new admins default unrestricted, same as every
    // admin account before this field existed; the developer opts a specific one into a Module.
    const moduleId = req.body?.moduleId !== undefined ? String(req.body.moduleId) : "";
    if (!name) return res.status(400).json({ error: "Name is required" });
    if (password.length < 4) return res.status(400).json({ error: "Password must be at least 4 characters" });
    if (!/^[\w-]+$/.test(slug)) return res.status(400).json({ error: "Invalid slug" });
    const accounts = readAdminAccounts();
    if (accounts.some(a => a.slug === slug)) return res.status(409).json({ error: "That link is already taken — try again" });
    const salt = crypto.randomBytes(16).toString("hex");
    const now = new Date().toISOString();
    const account: StoredAdminAccount = {
      id: `admin-${Date.now()}`,
      slug,
      name,
      passwordHash: hashPassword(password, salt),
      salt,
      moduleId,
      createdAt: now,
      updatedAt: now
    };
    writeAdminAccounts([...accounts, account]);
    res.json({ success: true, admin: toPublicAdminAccount(account) });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to create admin account" });
  }
});

app.put("/api/admins/:id", (req, res) => {
  try {
    const accounts = readAdminAccounts();
    const idx = accounts.findIndex(a => a.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: "Not found" });
    const name = req.body?.name !== undefined ? String(req.body.name).trim() : accounts[idx].name;
    const password = req.body?.password !== undefined ? String(req.body.password) : null;
    const moduleId = req.body?.moduleId !== undefined ? String(req.body.moduleId) : accounts[idx].moduleId;
    if (!name) return res.status(400).json({ error: "Name is required" });
    if (password !== null && password.length < 4) return res.status(400).json({ error: "Password must be at least 4 characters" });
    const updated: StoredAdminAccount = { ...accounts[idx], name, moduleId, updatedAt: new Date().toISOString() };
    if (password !== null) {
      updated.salt = crypto.randomBytes(16).toString("hex");
      updated.passwordHash = hashPassword(password, updated.salt);
    }
    accounts[idx] = updated;
    writeAdminAccounts(accounts);
    res.json({ success: true, admin: toPublicAdminAccount(updated) });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to update admin account" });
  }
});

app.delete("/api/admins/:id", (req, res) => {
  try {
    const accounts = readAdminAccounts();
    const next = accounts.filter(a => a.id !== req.params.id);
    if (next.length === accounts.length) return res.status(404).json({ error: "Not found" });
    writeAdminAccounts(next);
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to delete admin account" });
  }
});

// Login check for the /a/<slug> link's login screen — verifies that ONE account's password
// without ever sending a password hash to the client. Same generic error either way, so a
// response can't be used to tell "wrong password" apart from "that slug doesn't exist".
app.post("/api/admins/login", (req, res) => {
  try {
    const slug = String(req.body?.slug || "");
    const password = String(req.body?.password || "");
    const account = readAdminAccounts().find(a => a.slug === slug);
    if (!account || !verifyPassword(password, account)) {
      return res.status(401).json({ error: "Incorrect password" });
    }
    res.json({ success: true, admin: toPublicAdminAccount(account) });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Login failed" });
  }
});

// List/read/write src/config/*.json — powers the web "JSON" tab so config files (block
// mappings, coordinates, labels, etc.) can be edited without leaving the browser. CONFIG_DIR/
// configReadPath/configWritePath are defined up near DATA_DIR.

app.get("/api/config-files", (req, res) => {
  try {
    const files = fs.readdirSync(CONFIG_DIR).filter(f => f.endsWith(".json")).sort();
    res.json({ files });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/config-file/:name", (req, res) => {
  try {
    const full = configReadPath(req.params.name);
    if (!full || !fs.existsSync(full)) return res.status(404).json({ error: "Not found" });
    res.json({ content: fs.readFileSync(full, "utf8") });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/config-file/:name", (req, res) => {
  try {
    const full = configWritePath(req.params.name);
    if (!full) return res.status(400).json({ error: "Invalid config file name" });
    const { content } = req.body;
    if (typeof content !== "string") return res.status(400).json({ error: "content string is required" });
    JSON.parse(content); // validate before writing
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
    res.json({ success: true });
  } catch (error: any) {
    res.status(400).json({ error: error.message || "Invalid JSON" });
  }
});

// Setup Vite middleware for development or serve static files in production
async function setupServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`BricsCAD AutoLISP Workspace Server running on http://0.0.0.0:${PORT}`);
  });
}

setupServer().catch((err) => {
  console.error("Failed to start server:", err);
});
