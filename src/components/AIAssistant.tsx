import React, { useState, useRef, useEffect } from "react";
import { Send, Sparkles, MessageSquare, AlertCircle, RefreshCw } from "lucide-react";
import { ChatMessage } from "../types";

export default function AIAssistant() {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      content: "Hello! I am your BricsCAD AutoLISP Copilot. I can help you expand this layout automation, debug compatibility issues, explain visual lisp ActiveX properties, or generate custom scripts for layers, blocks, and viewports. What are you working on today?",
      timestamp: new Date(),
    },
  ]);
  const [input, setInput] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Scroll to bottom on new message
  useEffect(() => {
    if (chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isLoading]);

  const promptSuggestions = [
    { label: "Explain TabOrder", prompt: "How does the 'TabOrder' property work in BricsCAD Visual LISP ActiveX, and why is it useful?" },
    { label: "Add Title Block", prompt: "Write an AutoLISP function to insert an external title block drawing named 'TitleBlock_D.dwg' on all created layouts." },
    { label: "Create Viewport", prompt: "How can I automatically create a viewport on a layout and set its scale to 1/4\" = 1'-0\" in AutoLISP?" },
    { label: "BricsCAD vs AutoCAD LISP", prompt: "What are the compatibility advantages of BricsCAD's LISP engine over standard AutoCAD AutoLISP?" }
  ];

  const handleSend = async (textToSend: string) => {
    if (!textToSend.trim() || isLoading) return;
    setError(null);

    const userMsg: ChatMessage = {
      id: Math.random().toString(),
      role: "user",
      content: textToSend,
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsLoading(true);

    try {
      const response = await fetch("/api/gemini/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [...messages, userMsg].map((m) => ({
            role: m.role,
            content: m.content,
          })),
          systemInstruction: `You are an expert AutoCAD and BricsCAD AutoLISP developer. Your task is to provide clean, production-ready LISP code, explain ActiveX methods (vl-*, vlax-*, vla-*), resolve compatibility differences, and assist in designing CAD automations. Ensure all code blocks are wrapped in appropriate markdown syntax highlighting. Always write clear, scannable explanations and focus on BricsCAD compatibility.`
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || "Failed to fetch response");
      }

      const data = await response.json();

      setMessages((prev) => [
        ...prev,
        {
          id: Math.random().toString(),
          role: "assistant",
          content: data.text || "I was unable to formulate a response. Please check server logs.",
          timestamp: new Date(),
        },
      ]);
    } catch (err: any) {
      console.error(err);
      setError(err.message || "Something went wrong while contacting the AI Copilot.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-[550px] bg-slate-900 border border-slate-800 rounded-lg shadow-xl overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-2 px-4 py-3 bg-slate-950 border-b border-slate-800">
        <Sparkles className="w-4 h-4 text-sky-400" />
        <span className="font-semibold text-xs text-slate-200">AI BricsCAD LISP Assistant</span>
        <span className="ml-auto text-[10px] px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-400 font-mono">Gemini 3.5</span>
      </div>

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 scrollbar-thin scrollbar-thumb-slate-800">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
          >
            <div
              className={`max-w-[85%] rounded-lg px-3.5 py-2 text-xs leading-relaxed ${
                m.role === "user"
                  ? "bg-sky-600 text-white"
                  : "bg-slate-850 text-slate-300 border border-slate-800"
              }`}
            >
              {/* Message author badge */}
              <div className="text-[10px] opacity-60 font-mono mb-1">
                {m.role === "user" ? "Developer" : "LISP Assistant"}
              </div>
              <div className="whitespace-pre-wrap font-sans selection:bg-sky-500/30">
                {m.content}
              </div>
            </div>
          </div>
        ))}

        {isLoading && (
          <div className="flex justify-start">
            <div className="bg-slate-850 border border-slate-800 rounded-lg px-4 py-3 flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 text-sky-400 animate-spin" />
              <span className="text-xs text-slate-400 font-mono">AI is processing custom logic...</span>
            </div>
          </div>
        )}

        {error && (
          <div className="flex items-center gap-2 p-3 bg-red-950/40 border border-red-900/40 text-red-400 rounded-lg text-xs">
            <AlertCircle className="w-4 h-4 text-red-500" />
            <span>{error}</span>
          </div>
        )}
        <div ref={chatEndRef} />
      </div>

      {/* Quick suggestions */}
      {messages.length === 1 && (
        <div className="px-4 py-2 bg-slate-950/40 border-t border-slate-800/60">
          <div className="text-[10px] uppercase tracking-wider text-slate-500 font-bold mb-1.5">Common Prompts</div>
          <div className="grid grid-cols-2 gap-1.5">
            {promptSuggestions.map((s, idx) => (
              <button
                key={idx}
                onClick={() => handleSend(s.prompt)}
                className="text-left p-1.5 text-[11px] rounded bg-slate-800 hover:bg-slate-750 text-slate-300 border border-slate-750 hover:text-white transition-all truncate"
                title={s.prompt}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Input bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSend(input);
        }}
        className="flex items-center gap-2 p-3 bg-slate-950 border-t border-slate-800"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={isLoading}
          placeholder="Ask a question or request custom LISP scripts..."
          className="flex-1 bg-slate-900 hover:bg-slate-850 focus:bg-slate-850 text-xs text-slate-200 placeholder-slate-500 rounded border border-slate-800 px-3 py-2 focus:outline-none focus:border-sky-500 transition-all"
        />
        <button
          type="submit"
          disabled={isLoading || !input.trim()}
          className="p-2 rounded bg-sky-500 hover:bg-sky-400 text-white disabled:opacity-30 disabled:hover:bg-sky-500 transition-all shrink-0"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </div>
  );
}
