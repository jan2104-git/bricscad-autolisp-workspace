import React, { useState } from 'react';
import { ProjectInfo, TabFeedbackEntry, QuickFeedbackEntry } from '../utils/lispGenerator';
import workspaceTabsConfig from '../config/workspaceTabs.json';
import { MessageSquare, Send, Trash2 } from 'lucide-react';

interface FeedbackTabProps {
  projectInfo: ProjectInfo;
  updateProjectInfo: (updated: ProjectInfo) => void;
  // Which of workspaceTabsConfig's tabs to show a row for — null (admin) shows every tab; a
  // tester only reviews the tabs their UAT module actually exposes them (testerVisibleTabs).
  visibleTabs: string[] | null;
}

const statusBtnCls = (active: boolean, tone: "ok" | "danger") =>
  `px-1.5 py-1 rounded font-mono font-bold text-[9px] transition-all cursor-pointer whitespace-nowrap ${
    active
      ? tone === "ok" ? "bg-ok text-white" : "bg-danger text-white"
      : "bg-surface-2/60 text-ink-muted hover:bg-surface-2 border border-transparent"
  }`;

export default function FeedbackTab({ projectInfo, updateProjectInfo, visibleTabs }: FeedbackTabProps) {
  const rows = (workspaceTabsConfig as { id: string; label: string }[]).filter(
    t => !visibleTabs || visibleTabs.includes(t.id)
  );
  const tabFeedback = projectInfo.tabFeedback || {};
  const quickFeedback = projectInfo.quickFeedback || [];
  const [draft, setDraft] = useState("");

  const patchRow = (tabId: string, patch: Partial<TabFeedbackEntry>) => {
    updateProjectInfo({
      ...projectInfo,
      tabFeedback: { ...tabFeedback, [tabId]: { ...tabFeedback[tabId], ...patch } }
    });
  };

  const submitQuickFeedback = () => {
    const message = draft.trim();
    if (!message) return;
    const entry: QuickFeedbackEntry = { id: `qf-${Date.now()}`, message, createdAt: new Date().toISOString() };
    updateProjectInfo({ ...projectInfo, quickFeedback: [entry, ...quickFeedback] });
    setDraft("");
  };

  const deleteQuickFeedback = (id: string) => {
    updateProjectInfo({ ...projectInfo, quickFeedback: quickFeedback.filter(e => e.id !== id) });
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-5 font-mono">
      <div className="flex items-center gap-2 mb-4">
        <MessageSquare className="w-4 h-4 text-accent" />
        <h2 className="text-sm font-bold text-ink uppercase tracking-wider">UAT Feedback</h2>
      </div>

      <div className="mb-6 border border-border rounded-xl overflow-hidden bg-surface-2/40">
        <div className="flex items-start gap-2 p-3 border-b border-border bg-surface-2/60">
          <textarea
            value={draft}
            onChange={e => setDraft(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submitQuickFeedback(); }
            }}
            rows={2}
            placeholder="Leave general feedback for the admin..."
            title="Ctrl/Cmd+Enter to submit"
            className="flex-1 bg-surface-2 border border-border focus:border-accent px-2.5 py-1.5 rounded text-ink text-xs font-mono resize-y focus:outline-none"
          />
          <button
            type="button"
            onClick={submitQuickFeedback}
            disabled={!draft.trim()}
            title="Send feedback"
            className="flex items-center gap-1.5 px-3 py-2 bg-accent border border-accent-bright text-white hover:bg-accent-bright rounded-lg text-xs font-bold transition-all shadow-sm disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            Send
          </button>
        </div>
        {quickFeedback.length > 0 && (
          <div className="max-h-56 overflow-y-auto divide-y divide-border/60">
            {quickFeedback.map(entry => (
              <div key={entry.id} className="flex items-start justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-xs text-ink whitespace-pre-wrap break-words">{entry.message}</p>
                  <p className="text-[10px] text-ink-muted mt-0.5">{new Date(entry.createdAt).toLocaleString()}</p>
                </div>
                <button
                  type="button"
                  onClick={() => deleteQuickFeedback(entry.id)}
                  title="Delete this feedback entry"
                  className="shrink-0 text-ink-muted hover:text-danger transition-all p-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="text-xs text-ink-muted italic">No tabs to review yet.</p>
      ) : (
        <div className="border border-border rounded-xl overflow-hidden bg-surface-2/40">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-surface-2 border-b border-border text-[10px] text-ink-muted uppercase font-bold">
                <th className="py-2.5 px-4">Tab</th>
                <th className="py-2.5 px-4 w-32">Status</th>
                <th className="py-2.5 px-4 min-w-[200px]">Note (If Fail)</th>
                <th className="py-2.5 px-4 w-32">BricsCAD Alignment</th>
                <th className="py-2.5 px-4 min-w-[200px]">Feedback</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(t => {
                const entry = tabFeedback[t.id] || {};
                return (
                  <tr key={t.id} className="border-b border-border/60 last:border-b-0 align-top">
                    <td className="py-2.5 px-4 text-ink font-bold whitespace-nowrap">{t.label}</td>
                    <td className="py-2.5 px-4">
                      <div className="grid grid-cols-2 gap-0.5 bg-surface-2 p-0.5 rounded-lg border border-border w-28">
                        <button
                          type="button"
                          onClick={() => patchRow(t.id, { status: entry.status === "pass" ? undefined : "pass" })}
                          className={statusBtnCls(entry.status === "pass", "ok")}
                          title="Mark this tab Success"
                        >
                          Success
                        </button>
                        <button
                          type="button"
                          onClick={() => patchRow(t.id, { status: entry.status === "fail" ? undefined : "fail" })}
                          className={statusBtnCls(entry.status === "fail", "danger")}
                          title="Mark this tab Fail"
                        >
                          Fail
                        </button>
                      </div>
                    </td>
                    <td className="py-2.5 px-4">
                      {entry.status === "fail" ? (
                        <textarea
                          value={entry.note || ""}
                          onChange={e => patchRow(t.id, { note: e.target.value })}
                          rows={2}
                          placeholder="What failed?"
                          className="w-full bg-surface-2 border border-danger/40 focus:border-danger px-2 py-1.5 rounded text-ink text-xs font-mono resize-y focus:outline-none"
                        />
                      ) : (
                        <span className="text-ink-muted italic">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="grid grid-cols-2 gap-0.5 bg-surface-2 p-0.5 rounded-lg border border-border w-28">
                        <button
                          type="button"
                          onClick={() => patchRow(t.id, { bricscadAlignment: entry.bricscadAlignment === "pass" ? undefined : "pass" })}
                          className={statusBtnCls(entry.bricscadAlignment === "pass", "ok")}
                          title="This tab's output aligns correctly in BricsCAD"
                        >
                          Success
                        </button>
                        <button
                          type="button"
                          onClick={() => patchRow(t.id, { bricscadAlignment: entry.bricscadAlignment === "fail" ? undefined : "fail" })}
                          className={statusBtnCls(entry.bricscadAlignment === "fail", "danger")}
                          title="This tab's output misaligns in BricsCAD"
                        >
                          Fail
                        </button>
                      </div>
                    </td>
                    <td className="py-2.5 px-4">
                      <textarea
                        value={entry.feedback || ""}
                        onChange={e => patchRow(t.id, { feedback: e.target.value })}
                        rows={2}
                        placeholder="Notes for the admin..."
                        className="w-full bg-surface-2 border border-border focus:border-accent px-2 py-1.5 rounded text-ink text-xs font-mono resize-y focus:outline-none"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
