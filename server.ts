import express from "express";
import path from "path";
import fs from "fs";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";

dotenv.config();

const app = express();
const PORT = 3000;

// Default express.json() body limit is 100kb — the generated AutoLISP file is a single large
// text blob (100KB+ and growing with every new sheet/table) sent as one JSON string, so it blows
// past that silently (PayloadTooLargeError) well before it's "large" by any real standard.
app.use(express.json({ limit: "50mb" }));

// Initialize Gemini SDK with telemetry header
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || "",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

// AI Chat/Generator Endpoint
app.post("/api/gemini/chat", async (req, res) => {
  try {
    const { messages, systemInstruction } = req.body;
    if (!messages || !Array.isArray(messages)) {
      return res.status(400).json({ error: "Messages array is required" });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        error: "GEMINI_API_KEY is not configured on the server. Please add it in Settings > Secrets.",
      });
    }

    // Convert messages to Gemini SDK contents format
    const formattedContents = messages.map((m: any) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: formattedContents,
      config: {
        systemInstruction: systemInstruction || "You are an expert AutoCAD and BricsCAD AutoLISP developer.",
        temperature: 0.2,
      },
    });

    res.json({ text: response.text });
  } catch (error: any) {
    console.error("Gemini API error:", error);
    res.status(500).json({ error: error.message || "Failed to generate AI response" });
  }
});

// Save LISP to Disk Endpoint
app.post("/api/save-lisp", (req, res) => {
  try {
    const { code, images } = req.body;
    if (typeof code !== "string") {
      return res.status(400).json({ error: "Code content is required" });
    }
    const lspPath = path.join(process.cwd(), "generate_sheets.lsp");
    const safePath = lspPath.replace(/\\/g, "/");

    // Reference images (G-01 Location Map / Vicinity Map uploads) — written alongside the .lsp
    // so InsertRasterImage's -IMAGEATTACH call can find them by absolute path.
    const imageDir = path.join(process.cwd(), "images");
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
    res.json({ success: true, message: "LISP code successfully saved to disk!" });
  } catch (error: any) {
    console.error("Failed to save LISP code:", error);
    res.status(500).json({ error: error.message || "Failed to save LISP file to disk" });
  }
});

// Read layout list from generate_sheets.lsp on disk
app.get("/api/read-layouts", (req, res) => {
  try {
    const lspPath = path.join(process.cwd(), "generate_sheets.lsp");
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
    const notesPath = path.join(process.cwd(), "src", "config", "notes.json");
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
    const notesPath = path.join(process.cwd(), "src", "config", "notes.json");
    if (!fs.existsSync(notesPath)) return res.json({ notesLibrary: [] });
    const parsed = JSON.parse(fs.readFileSync(notesPath, "utf8"));
    res.json({ notesLibrary: parsed.notesLibrary || [] });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// List/read/write src/config/*.json — powers the web "JSON" tab so config files (block
// mappings, coordinates, labels, etc.) can be edited without leaving the browser.
const CONFIG_DIR = path.join(process.cwd(), "src", "config");

function safeConfigPath(name: string): string | null {
  if (!/^[\w.-]+\.json$/.test(name)) return null;
  const full = path.join(CONFIG_DIR, name);
  if (path.dirname(full) !== CONFIG_DIR) return null;
  return full;
}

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
    const full = safeConfigPath(req.params.name);
    if (!full || !fs.existsSync(full)) return res.status(404).json({ error: "Not found" });
    res.json({ content: fs.readFileSync(full, "utf8") });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/config-file/:name", (req, res) => {
  try {
    const full = safeConfigPath(req.params.name);
    if (!full) return res.status(400).json({ error: "Invalid config file name" });
    const { content } = req.body;
    if (typeof content !== "string") return res.status(400).json({ error: "content string is required" });
    JSON.parse(content); // validate before writing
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
