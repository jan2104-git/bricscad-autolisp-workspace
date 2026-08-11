import express from "express";
import path from "path";
import fs from "fs";
import os from "os";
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
const PORT = 3000;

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
              tabFeedback: p.projectInfo?.tabFeedback || {},
              // Per-entity (sheet block/element) BricsCAD sign-off — Sheet Manager > Inputs
              // (Blocks)'s own Pass/Fail buttons write block.uatStatus directly on each layout's
              // blocks[], same as the admin's own local projects. Flattened to just
              // {sheet, block, uatStatus} here (not the full layouts array, which also carries
              // every table/calculation and would bloat this admin-list response considerably)
              // since the UAT Report table only needs the sign-off itself.
              blockStatus: (p.layouts || []).flatMap((l: any) =>
                (l.blocks || []).map((b: any) => ({ sheet: l.name, block: b.name, uatStatus: b.uatStatus || null }))
              )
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
