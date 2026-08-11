import React, { useState, useRef } from "react";
import Card from "./ui/Card";
import SectionTitle from "./ui/SectionTitle";
import Button from "./ui/Button";
import { 
  FileCode2, 
  Plus, 
  Trash2, 
  Upload, 
  Eye, 
  CheckCircle2, 
  Clock, 
  FileText, 
  Search, 
  Tag, 
  Cpu, 
  Layers, 
  ExternalLink,
  X
} from "lucide-react";

export interface SpecSheetItem {
  id: string;
  title: string;
  category: "EVSE" | "Transformer" | "Panelboard" | "Conduit & Wire" | "Disconnect" | "Structural" | "General";
  manufacturer: string;
  modelNum: string;
  status: "Approved" | "Pending" | "For Reference" | "N/A";
  assignedSheet: string;
  specNotes: string;
  fileData?: string; // Data URI for uploaded image or document preview
  fileName?: string;
}

interface SpecSheetsManagerProps {
  specSheets?: SpecSheetItem[];
  onUpdateSpecSheets: (sheets: SpecSheetItem[]) => void;
  availableSheets: string[];
}

const DEFAULT_SPEC_SHEETS: SpecSheetItem[] = [
  {
    id: "spec-1",
    title: "Level 2 Commercial EV Charger Cut Sheet",
    category: "EVSE",
    manufacturer: "ChargePoint / ABB",
    modelNum: "CT4000 / Terra HP",
    status: "Approved",
    assignedSheet: "E-01",
    specNotes: "80A / 208-240V AC dual port pedestal mounted. NEMA 3R rated.",
  },
  {
    id: "spec-2",
    title: "Step-Down Power Transformer Spec Sheet",
    category: "Transformer",
    manufacturer: "Eaton / Square D",
    modelNum: "V48M28T7516",
    status: "Approved",
    assignedSheet: "E-03",
    specNotes: "75 KVA 480V Delta to 208Y/120V 3-Phase 4-Wire, NEMA 3R enclosure.",
  },
  {
    id: "spec-3",
    title: "Main Distribution Panelboard Cut Sheet",
    category: "Panelboard",
    manufacturer: "Square D",
    modelNum: "NQ442L2C",
    status: "Pending",
    assignedSheet: "E-03",
    specNotes: "42-Circuit 225A Main Lug Only, 208Y/120V 3-Phase 4-Wire.",
  },
  {
    id: "spec-4",
    title: "Enclosed Circuit Breaker Disconnect",
    category: "Disconnect",
    manufacturer: "Siemens",
    modelNum: "ED43B100",
    status: "Approved",
    assignedSheet: "E-03",
    specNotes: "100A 3-Pole 600V Thermal Magnetic Disconnect Switch in NEMA 3R Enclosure.",
  }
];

export default function SpecSheetsManager({
  specSheets,
  onUpdateSpecSheets,
  availableSheets,
}: SpecSheetsManagerProps) {
  const items = specSheets && specSheets.length > 0 ? specSheets : DEFAULT_SPEC_SHEETS;
  
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [isAddModalOpen, setIsAddModalOpen] = useState<boolean>(false);
  const [previewItem, setPreviewItem] = useState<SpecSheetItem | null>(null);
  // "Click again to confirm" instead of window.confirm() — some browsers silently auto-dismiss
  // confirm() (returns false, no dialog, no error) once a page has shown a few dialogs already,
  // which makes Delete look completely broken with no way to tell why.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const confirmDeleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestDeleteConfirm = (id: string, action: () => void) => {
    if (confirmDeleteTimerRef.current) clearTimeout(confirmDeleteTimerRef.current);
    if (confirmDeleteId === id) {
      setConfirmDeleteId(null);
      action();
      return;
    }
    setConfirmDeleteId(id);
    confirmDeleteTimerRef.current = setTimeout(() => setConfirmDeleteId(null), 4000);
  };

  // New spec sheet form state
  const [newTitle, setNewTitle] = useState<string>("");
  const [newCategory, setNewCategory] = useState<SpecSheetItem["category"]>("EVSE");
  const [newMfg, setNewMfg] = useState<string>("");
  const [newModel, setNewModel] = useState<string>("");
  const [newStatus, setNewStatus] = useState<SpecSheetItem["status"]>("Pending");
  const [newAssignedSheet, setNewAssignedSheet] = useState<string>(availableSheets[0] || "General");
  const [newNotes, setNewNotes] = useState<string>("");
  const [newFileData, setNewFileData] = useState<string | undefined>();
  const [newFileName, setNewFileName] = useState<string | undefined>();

  const CATEGORIES = ["All", "EVSE", "Transformer", "Panelboard", "Conduit & Wire", "Disconnect", "Structural", "General"];

  const filteredItems = items.filter((item) => {
    const matchesCat = selectedCategory === "All" || item.category === selectedCategory;
    const matchesSearch =
      !searchQuery.trim() ||
      item.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.manufacturer.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.modelNum.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.specNotes.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCat && matchesSearch;
  });

  const handleAddItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;

    const newItem: SpecSheetItem = {
      id: `spec-${Date.now()}`,
      title: newTitle.trim(),
      category: newCategory,
      manufacturer: newMfg.trim() || "Generic",
      modelNum: newModel.trim() || "N/A",
      status: newStatus,
      assignedSheet: newAssignedSheet,
      specNotes: newNotes.trim(),
      fileData: newFileData,
      fileName: newFileName,
    };

    onUpdateSpecSheets([...items, newItem]);
    setIsAddModalOpen(false);

    // Reset form
    setNewTitle("");
    setNewMfg("");
    setNewModel("");
    setNewNotes("");
    setNewFileData(undefined);
    setNewFileName(undefined);
  };

  const handleDeleteItem = (id: string) => {
    onUpdateSpecSheets(items.filter((it) => it.id !== id));
  };

  const handleUpdateItemStatus = (id: string, nextStatus: SpecSheetItem["status"]) => {
    const updated = items.map((it) => (it.id === id ? { ...it, status: nextStatus } : it));
    onUpdateSpecSheets(updated);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>, isNew: boolean = true, targetId?: string) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        if (isNew) {
          setNewFileData(reader.result);
          setNewFileName(file.name);
        } else if (targetId) {
          const updated = items.map((it) =>
            it.id === targetId ? { ...it, fileData: reader.result as string, fileName: file.name } : it
          );
          onUpdateSpecSheets(updated);
        }
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 space-y-4 font-mono text-xs">
      {/* Header controls & summary */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-surface-2/60 border border-border p-4 rounded-xl shrink-0">
        <div>
          <h3 className="text-xs font-mono font-bold text-ok uppercase tracking-wider flex items-center gap-2">
            <FileText className="w-4 h-4 text-ok" />
            <span>Equipment Cut Sheets & Specification Documents</span>
          </h3>
          <p className="text-[11px] text-ink-muted mt-1 font-mono">
            Manage cutsheets, manufacturer specs, and technical submittals for permit packages.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="ok"
            onClick={() => setIsAddModalOpen(true)}
            className="inline-flex items-center gap-1.5 shadow-md"
          >
            <Plus className="w-4 h-4" />
            Add Cut Sheet / Spec
          </Button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        {/* Category Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto scrollbar-none pb-1">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`px-3 py-1.5 text-[11px] font-mono rounded-lg border font-semibold transition-all shrink-0 ${
                selectedCategory === cat
                  ? "bg-[var(--tab-accent)] text-white border-[#9c200b] shadow-md"
                  : "bg-surface-2/60 border-border text-ink-muted hover:text-white hover:bg-[var(--tab-accent)]/30"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        {/* Search Input */}
        <div className="relative flex items-center w-64">
          <Search className="w-3.5 h-3.5 text-ok absolute left-2.5 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value.toUpperCase())}
            placeholder="Search specs, mfg, model..."
            className="w-full bg-surface-2 border border-border focus:border-accent text-ink font-mono focus:outline-none transition-all text-[11px] pl-8 pr-7 py-1.5 rounded-lg"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-2.5 text-ink-muted hover:text-ink"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Spec Sheets Grid */}
      <div className="flex-1 overflow-y-auto scrollbar-thin scrollbar-thumb-border grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 pb-4">
        {filteredItems.map((item) => (
          <Card
            key={item.id}
            className="flex flex-col justify-between space-y-3 font-mono border border-border hover:border-accent/40 transition-all bg-surface-2/40"
          >
            <div>
              {/* Card Top Row */}
              <div className="flex items-start justify-between gap-2 border-b border-border pb-2">
                <div className="space-y-1">
                  <span className="px-2 py-0.5 text-[9px] font-bold rounded uppercase bg-accent/10 text-accent border border-accent/20">
                    {item.category}
                  </span>
                  <h4 className="text-xs font-bold text-ink leading-tight">{item.title}</h4>
                </div>
                <button
                  type="button"
                  onClick={() => requestDeleteConfirm(item.id, () => handleDeleteItem(item.id))}
                  className={`p-1 rounded transition-all shrink-0 ${confirmDeleteId === item.id
                    ? "text-danger bg-danger-tint"
                    : "text-ink-muted hover:text-danger hover:bg-surface-2"
                  }`}
                  title={confirmDeleteId === item.id ? "Click again to confirm — this cannot be undone" : "Remove Spec Sheet"}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Details & Specs */}
              <div className="mt-3 space-y-2 text-[11px]">
                <div className="flex items-center justify-between text-ink-muted">
                  <span>Manufacturer:</span>
                  <span className="text-ink font-bold">{item.manufacturer}</span>
                </div>
                <div className="flex items-center justify-between text-ink-muted">
                  <span>Model Number:</span>
                  <span className="text-ink font-bold">{item.modelNum}</span>
                </div>
                <div className="flex items-center justify-between text-ink-muted">
                  <span>Assigned Sheet:</span>
                  <span className="text-accent font-bold">{item.assignedSheet}</span>
                </div>

                {/* Notes box */}
                {item.specNotes && (
                  <div className="p-2 bg-surface-2/70 border border-border/80 rounded-lg text-ink-muted text-[10px] leading-relaxed whitespace-pre-wrap">
                    {item.specNotes}
                  </div>
                )}
              </div>
            </div>

            {/* Attachment preview / status controls */}
            <div className="pt-2 border-t border-border/60 flex items-center justify-between gap-2">
              {/* Status Picker */}
              <select
                value={item.status}
                onChange={(e) => handleUpdateItemStatus(item.id, e.target.value as any)}
                className={`text-[10px] font-bold font-mono px-2 py-1 rounded border focus:outline-none ${
                  item.status === "Approved"
                    ? "bg-ok/10 text-ok border-ok/30"
                    : item.status === "Pending"
                    ? "bg-gold/10 text-gold border-gold/30"
                    : "bg-surface-2 text-ink-muted border-border"
                }`}
              >
                <option value="Approved">✓ Approved</option>
                <option value="Pending">⏳ Pending</option>
                <option value="For Reference">ℹ For Reference</option>
                <option value="N/A">N/A</option>
              </select>

              {/* Document upload / preview button */}
              <div className="flex items-center gap-1.5">
                {item.fileData ? (
                  <button
                    type="button"
                    onClick={() => setPreviewItem(item)}
                    className="flex items-center gap-1 px-2 py-1 bg-surface-2 hover:bg-surface-2 border border-border text-ink rounded text-[10px] font-mono font-bold transition-all"
                  >
                    <Eye className="w-3 h-3 text-ok" />
                    <span>View Spec</span>
                  </button>
                ) : (
                  <label className="flex items-center gap-1 px-2 py-1 bg-surface-2 hover:bg-surface-2 border border-border text-ink-muted hover:text-ink rounded text-[10px] font-mono cursor-pointer transition-all">
                    <Upload className="w-3 h-3" />
                    <span>Attach Doc</span>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      className="hidden"
                      onChange={(e) => handleFileUpload(e, false, item.id)}
                    />
                  </label>
                )}
              </div>
            </div>
          </Card>
        ))}

        {filteredItems.length === 0 && (
          <div className="col-span-full flex flex-col items-center justify-center text-ink-muted py-16 text-center bg-surface-2/20 border border-dashed border-border rounded-xl">
            <FileText className="w-10 h-10 opacity-20 mb-2 text-ok" />
            <p className="font-bold text-ink mb-1">No Specification Documents Found</p>
            <p className="text-[11px] italic max-w-md">
              {searchQuery || selectedCategory !== "All"
                ? "No specification sheets match your filter settings. Try resetting your search."
                : "Click 'Add Cut Sheet / Spec' to attach technical documentation to your project package."}
            </p>
          </div>
        )}
      </div>

      {/* Add New Spec Sheet Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 font-mono text-xs">
          <div className="bg-surface-2 border border-border rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between p-4 border-b border-border bg-surface-2/80">
              <div className="flex items-center gap-2 text-ok font-bold">
                <Plus className="w-5 h-5" />
                <span>Add Specification / Cut Sheet</span>
              </div>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="text-ink-muted hover:text-white p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddItem} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
              <div>
                <label className="block text-[10px] text-ink-muted uppercase mb-1">Document Title *</label>
                <input
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value.toUpperCase())}
                  placeholder="e.g. 50kW DC Fast Charger Specification"
                  className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] text-ink-muted uppercase mb-1">Category</label>
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as any)}
                    className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink font-mono"
                  >
                    <option value="EVSE">EVSE / Charger</option>
                    <option value="Transformer">Transformer</option>
                    <option value="Panelboard">Panelboard</option>
                    <option value="Disconnect">Disconnect Switch</option>
                    <option value="Conduit & Wire">Conduit & Wire</option>
                    <option value="Structural">Structural / Mounting</option>
                    <option value="General">General / Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-ink-muted uppercase mb-1">Assigned Sheet</label>
                  <select
                    value={newAssignedSheet}
                    onChange={(e) => setNewAssignedSheet(e.target.value)}
                    className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink font-mono"
                  >
                    {availableSheets.map((sh) => (
                      <option key={sh} value={sh}>
                        {sh}
                      </option>
                    ))}
                    <option value="General">General / All Sheets</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] text-ink-muted uppercase mb-1">Manufacturer</label>
                  <input
                    type="text"
                    value={newMfg}
                    onChange={(e) => setNewMfg(e.target.value.toUpperCase())}
                    placeholder="e.g. ChargePoint"
                    className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-ink-muted uppercase mb-1">Model Number</label>
                  <input
                    type="text"
                    value={newModel}
                    onChange={(e) => setNewModel(e.target.value.toUpperCase())}
                    placeholder="e.g. Express 250"
                    className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] text-ink-muted uppercase mb-1">Status</label>
                <select
                  value={newStatus}
                  onChange={(e) => setNewStatus(e.target.value as any)}
                  className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink font-mono"
                >
                  <option value="Approved">Approved for Construction</option>
                  <option value="Pending">Pending Review</option>
                  <option value="For Reference">For Reference Only</option>
                  <option value="N/A">Not Applicable</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] text-ink-muted uppercase mb-1">Technical Notes / Specs</label>
                <textarea
                  rows={3}
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value.toUpperCase())}
                  placeholder="Enter key ratings, electrical requirements, or notes..."
                  className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink font-mono text-xs resize-y"
                />
              </div>

              <div>
                <label className="block text-[10px] text-ink-muted uppercase mb-1">Attach Spec File (Image / PDF)</label>
                <div className="flex items-center gap-3">
                  <label className="flex-1 flex items-center justify-center gap-2 border border-dashed border-border rounded-lg py-3 cursor-pointer hover:border-accent/50 text-ink-muted hover:text-ink transition-all">
                    <Upload className="w-4 h-4 text-ok" />
                    <span>{newFileName || "Choose file to upload..."}</span>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      className="hidden"
                      onChange={(e) => handleFileUpload(e, true)}
                    />
                  </label>
                  {newFileData && (
                    <button
                      type="button"
                      onClick={() => {
                        setNewFileData(undefined);
                        setNewFileName(undefined);
                      }}
                      className="px-2 py-1 bg-surface-2 text-danger hover:underline text-[10px]"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-border flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 bg-surface-2 hover:bg-surface-2 text-ink rounded font-semibold text-xs"
                >
                  Cancel
                </button>
                <Button variant="ok" type="submit" className="inline-flex items-center gap-1.5 shadow-md">
                  <Plus className="w-4 h-4" />
                  Save Spec Document
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Document View Modal */}
      {previewItem && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 font-mono text-xs">
          <div className="bg-surface-2 border border-border rounded-2xl w-full max-w-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between p-4 border-b border-border bg-surface-2">
              <div className="space-y-0.5">
                <h3 className="text-sm font-bold text-ink">{previewItem.title}</h3>
                <p className="text-[10px] text-ink-muted font-mono">
                  {previewItem.manufacturer} — {previewItem.modelNum} ({previewItem.assignedSheet})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="text-ink-muted hover:text-white p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 flex-1 overflow-auto bg-surface-2/40 flex items-center justify-center">
              {previewItem.fileData ? (
                previewItem.fileData.startsWith("data:image/") ? (
                  <img
                    src={previewItem.fileData}
                    alt={previewItem.title}
                    className="max-w-full max-h-[70vh] object-contain rounded border border-border bg-white"
                  />
                ) : (
                  <iframe
                    src={previewItem.fileData}
                    title={previewItem.title}
                    className="w-full h-[65vh] border border-border rounded bg-white"
                  />
                )
              ) : (
                <div className="text-ink-muted italic">No preview available for this document.</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
