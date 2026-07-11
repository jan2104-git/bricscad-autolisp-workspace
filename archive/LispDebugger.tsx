import React, { useState } from "react";
import { AlertTriangle, CheckCircle, Code, ShieldCheck, Zap, RefreshCw } from "lucide-react";

const BUGGED_SAMPLE = `(defun c:DeleteLayouts ()
  ;; Deletes layouts but will CRASH if the active layout
  ;; is one of the deleted layouts, as standard CAD doesn't
  ;; allow deleting the active paper space tab!
  (setq layouts (layoutlist))
  (foreach lay layouts
    (command "_.layout" "_delete" lay)
  )
  (princ "\\nLayouts deleted.")
  (princ)
)`;

const CORRECT_SAMPLE = `(defun c:SetupCleanLayouts (/ layouts activeDoc layName)
  (vl-load-com)
  (setq activeDoc (vla-get-activedocument (vlax-get-acad-object)))
  (setq layouts (vla-get-layouts activeDoc))
  
  ;; Safety: Switch active layout to Model first
  (vla-put-activelayout activeDoc (vla-item layouts "Model"))
  
  (vlax-for lay layouts
    (setq layName (vla-get-name lay))
    (if (/= (strcase layName) "MODEL")
      (vla-delete lay)
    )
  )
  (princ "\\nSafe ActiveX cleanup complete.")
  (princ)
)`;

export default function LispDebugger() {
  const [code, setCode] = useState<string>(BUGGED_SAMPLE);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [result, setResult] = useState<string | null>(null);

  const handleAnalyze = async () => {
    if (!code.trim() || isAnalyzing) return;
    setIsAnalyzing(true);
    setResult(null);

    try {
      const response = await fetch("/api/gemini/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [
            {
              role: "user",
              content: `Please analyze the following BricsCAD/AutoCAD AutoLISP code block. Validate its structure, find syntax errors, inspect for potential runtime crashes (like deleting the currently active layout, using uninitialized global variables, or missing closing parenthesis), check for BricsCAD compatibility, and provide a fully optimized/corrected version of the code.\n\nCode to analyze:\n\`\`\`lisp\n${code}\n\`\`\``,
            },
          ],
          systemInstruction: `You are an elite BricsCAD and AutoCAD AutoLISP compiler and static analysis assistant. Structure your analysis as follows:
1. **Critical Vulnerabilities & Logical Bugs**: List any immediate crashes, memory leaks, or execution failures.
2. **BricsCAD Engine Compatibility**: State how the code will perform in BricsCAD compared to standard AutoCAD (BricsCAD supports Visual LISP, but some registry paths or commands may differ slightly).
3. **Optimized LISP Script**: Provide the polished, standard-compliant LISP version with comments.
Keep explanations brief, clear, and highly practical.`
        }),
      });

      if (!response.ok) {
        throw new Error("Analysis failed. Please check server logs.");
      }

      const data = await response.json();
      setResult(data.text);
    } catch (err: any) {
      console.error(err);
      setResult(`**Error**: Failed to complete analysis. Ensure GEMINI_API_KEY is configured in Settings.`);
    } finally {
      setIsAnalyzing(false);
    }
  };

  return (
    <div className="flex flex-col bg-slate-900 border border-slate-800 rounded-lg shadow-xl overflow-hidden p-4 space-y-4">
      {/* Title */}
      <div className="flex items-center justify-between border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2">
          <Code className="w-4 h-4 text-sky-400" />
          <h3 className="text-xs font-semibold text-slate-200">BricsCAD AutoLISP Debugger & Checker</h3>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setCode(BUGGED_SAMPLE)}
            className="px-2 py-1 text-[10px] rounded bg-red-950/40 hover:bg-red-900/30 border border-red-900/40 text-red-400 font-mono transition-all"
          >
            Load Buggy Code
          </button>
          <button
            onClick={() => setCode(CORRECT_SAMPLE)}
            className="px-2 py-1 text-[10px] rounded bg-emerald-950/40 hover:bg-emerald-900/30 border border-emerald-900/40 text-emerald-400 font-mono transition-all"
          >
            Load ActiveX Code
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Left: Input Textarea */}
        <div className="flex flex-col space-y-2">
          <label className="text-[10px] uppercase font-bold text-slate-400">LISP Input Code</label>
          <textarea
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Paste your AutoLISP (.lsp) code here..."
            className="flex-1 h-80 p-3 bg-black text-slate-200 font-mono text-xs border border-slate-800 focus:border-sky-500 rounded focus:outline-none resize-none"
          />
          <button
            onClick={handleAnalyze}
            disabled={isAnalyzing || !code.trim()}
            className="flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium bg-sky-500 hover:bg-sky-400 text-white rounded transition-all disabled:opacity-50"
          >
            {isAnalyzing ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                Analyzing LISP Syntactics...
              </>
            ) : (
              <>
                <ShieldCheck className="w-3.5 h-3.5" />
                Analyze AutoLISP Code
              </>
            )}
          </button>
        </div>

        {/* Right: Results Panel */}
        <div className="flex flex-col space-y-2">
          <label className="text-[10px] uppercase font-bold text-slate-400">AI Compatibility Analysis</label>
          <div className="flex-1 h-92 bg-slate-950 border border-slate-850 rounded p-4 overflow-y-auto scrollbar-thin scrollbar-thumb-slate-800">
            {isAnalyzing ? (
              <div className="flex flex-col items-center justify-center h-full space-y-3 text-center">
                <RefreshCw className="w-8 h-8 text-sky-400 animate-spin" />
                <p className="text-xs text-slate-400 font-mono">
                  Performing deep static analysis & BricsCAD engine checks...
                </p>
              </div>
            ) : result ? (
              <div className="text-xs text-slate-300 font-sans space-y-3 whitespace-pre-wrap selection:bg-sky-500/30">
                {result}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center h-full text-center space-y-2 text-slate-500">
                <AlertTriangle className="w-8 h-8 opacity-40" />
                <p className="text-xs font-sans max-w-xs">
                  Paste code on the left and click analyze to check compatibility and receive fully-tested optimized alternatives.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
