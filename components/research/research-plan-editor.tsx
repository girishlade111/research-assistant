"use client";

import { useState } from "react";
import { Check, Plus, Trash2, Sparkles, Play, Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type {
  EditableResearchPlan,
  IntakeAssessment,
  ResearchPlanDraftRecord,
} from "@/lib/core/research";

interface ResearchPlanEditorProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  assessment: IntakeAssessment | null;
  draft: ResearchPlanDraftRecord | null;
  busy: boolean;
  error: string | null;
  onAnswerClarifications: (answers: Record<string, string>, skip: boolean) => Promise<void>;
  onUpdateDraft: (
    planId: string,
    patch: { title?: string; plan?: EditableResearchPlan; revisionPrompt?: string }
  ) => Promise<unknown>;
  onApproveAndRun: (planId: string) => Promise<void>;
}

function PlanDraftBody({
  draft,
  busy,
  onUpdateDraft,
  onApproveAndRun,
}: {
  draft: ResearchPlanDraftRecord;
  busy: boolean;
  onUpdateDraft: ResearchPlanEditorProps["onUpdateDraft"];
  onApproveAndRun: (planId: string) => Promise<void>;
}) {
  const [title, setTitle] = useState(draft.title);
  const [plan, setPlan] = useState<EditableResearchPlan>(draft.plan);
  const [revisionPrompt, setRevisionPrompt] = useState("");
  const [newQuestion, setNewQuestion] = useState("");

  const addSubQuestion = () => {
    const q = newQuestion.trim();
    if (!q) return;
    const nextId = `sq-${plan.subQuestions.length + 1}`;
    const nextSearchTaskId = `task-search-${plan.tasks.length + 1}`;
    setPlan((prev) => ({
      ...prev,
      subQuestions: [
        ...prev.subQuestions,
        { id: nextId, question: q, priority: prev.subQuestions.length + 1, required: true, queries: [q] },
      ],
      tasks: [
        ...prev.tasks,
        {
          id: nextSearchTaskId,
          title: `Investigate: ${q.slice(0, 60)}`,
          description: q,
          taskType: "search",
          questionId: nextId,
          expectedSourceTypes: ["web"],
          dependsOn: [],
          queries: [q],
          priority: 50,
        },
      ],
    }));
    setNewQuestion("");
  };

  const removeSubQuestion = (sqId: string) => {
    if (plan.subQuestions.length <= 1) return;
    setPlan((prev) => ({
      ...prev,
      subQuestions: prev.subQuestions.filter((sq) => sq.id !== sqId),
      tasks: prev.tasks.filter((t) => t.questionId !== sqId),
    }));
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-[#1a1a1a] p-3">
        <div className="space-y-0.5">
          <p className="font-medium text-foreground">
            Draft v{draft.version} ({draft.status})
          </p>
          <p className="text-[11px] text-muted-foreground">
            {draft.estimatedWorkload.taskCount} tasks · {draft.estimatedWorkload.estimatedDurationRange}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {draft.estimatedWorkload.estimatedCostNote}
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            await onUpdateDraft(draft.id, { title, plan });
            await onApproveAndRun(draft.id);
          }}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-xs font-semibold text-[#171717] hover:opacity-90 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
          <span>Approve & Start Research</span>
        </button>
      </div>

      <div className="space-y-1">
        <label className="block font-medium text-foreground">Research Title</label>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="w-full rounded-xl border border-border bg-[#1b1b1b] px-3 py-2 text-xs text-foreground"
        />
      </div>

      <div className="space-y-1">
        <label className="block font-medium text-foreground">Objective</label>
        <textarea
          rows={2}
          value={plan.objective}
          onChange={(e) => setPlan((p) => ({ ...p, objective: e.target.value }))}
          className="w-full rounded-xl border border-border bg-[#1b1b1b] p-2.5 text-xs text-foreground"
        />
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-medium text-foreground">
            Sub-Questions ({plan.subQuestions.length})
          </span>
        </div>
        {plan.subQuestions.map((sq, idx) => (
          <div
            key={sq.id}
            className="flex items-start gap-2 rounded-xl border border-border bg-[#1b1b1b] p-2.5"
          >
            <span className="mt-1 font-mono text-[10px] text-muted-foreground">#{idx + 1}</span>
            <input
              type="text"
              value={sq.question}
              onChange={(e) => {
                const val = e.target.value;
                setPlan((p) => ({
                  ...p,
                  subQuestions: p.subQuestions.map((item) =>
                    item.id === sq.id ? { ...item, question: val } : item
                  ),
                }));
              }}
              className="flex-1 bg-transparent text-xs text-foreground focus:outline-none"
            />
            {plan.subQuestions.length > 1 && (
              <button
                type="button"
                aria-label={`Remove sub-question ${idx + 1}`}
                onClick={() => removeSubQuestion(sq.id)}
                className="text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))}

        <div className="flex gap-2">
          <input
            type="text"
            value={newQuestion}
            onChange={(e) => setNewQuestion(e.target.value)}
            placeholder="Add another sub-question to the execution graph..."
            className="flex-1 rounded-xl border border-border bg-[#1b1b1b] px-3 py-1.5 text-xs text-foreground"
          />
          <button
            type="button"
            onClick={addSubQuestion}
            className="inline-flex items-center gap-1 rounded-xl border border-border bg-[#262626] px-3 py-1.5 text-xs text-foreground hover:bg-[#303030]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add</span>
          </button>
        </div>
      </div>

      <div className="space-y-1.5">
        <span className="block font-medium text-foreground">
          Task Dependency Graph ({plan.tasks.length} steps)
        </span>
        <div className="grid gap-1.5 max-h-40 overflow-y-auto pr-1">
          {plan.tasks.map((t) => (
            <div
              key={t.id}
              className="flex items-center justify-between gap-2 rounded-lg border border-border bg-[#171717] px-2.5 py-1.5"
            >
              <div className="min-w-0">
                <p className="truncate font-medium text-foreground">{t.title}</p>
                <p className="text-[10px] text-muted-foreground">
                  type: {t.taskType}
                  {t.dependsOn.length > 0 ? ` · waits on: ${t.dependsOn.join(", ")}` : " · ready wave"}
                </p>
              </div>
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-muted-foreground shrink-0">
                {t.id}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-1.5 border-t border-border/70 pt-3">
        <label className="block font-medium text-foreground">
          Refine Plan with Feedback Note
        </label>
        <div className="flex gap-2">
          <input
            type="text"
            value={revisionPrompt}
            onChange={(e) => setRevisionPrompt(e.target.value)}
            placeholder="e.g. Focus on official benchmarks and exclude marketing blogs"
            className="flex-1 rounded-xl border border-border bg-[#1b1b1b] px-3 py-1.5 text-xs text-foreground"
          />
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              await onUpdateDraft(draft.id, {
                title,
                plan,
                revisionPrompt: revisionPrompt.trim() || undefined,
              });
              setRevisionPrompt("");
            }}
            className="inline-flex items-center gap-1 rounded-xl border border-border bg-[#262626] px-3 py-1.5 text-xs text-foreground hover:bg-[#303030] disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Save Changes</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function ResearchPlanEditor({
  open,
  onOpenChange,
  assessment,
  draft,
  busy,
  error,
  onAnswerClarifications,
  onUpdateDraft,
  onApproveAndRun,
}: ResearchPlanEditorProps) {
  const [answers, setAnswers] = useState<Record<string, string>>({});

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border border-border bg-popover sm:max-w-2xl rounded-2xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold text-foreground">
            Interactive Research Plan Review
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Clarify scope, edit sub-questions and task dependencies, then approve to lock the execution plan.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
            {error}
          </p>
        )}

        {assessment?.needsClarification && !draft ? (
          <div className="space-y-4 text-xs">
            <p className="text-muted-foreground">{assessment.clarityReason}</p>
            {assessment.questions.map((q) => (
              <div key={q.id} className="space-y-2 rounded-xl border border-border bg-[#1b1b1b] p-3">
                <p className="font-medium text-foreground">{q.question}</p>
                <p className="text-[11px] text-muted-foreground">{q.rationale}</p>
                {q.options && (
                  <div className="flex flex-wrap gap-1.5">
                    {q.options.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                        aria-pressed={answers[q.id] === opt}
                        className={`rounded-full border px-2.5 py-1 text-[11px] ${
                          answers[q.id] === opt
                            ? "border-white/40 bg-white/15 text-foreground"
                            : "border-border bg-[#151515] text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                )}
                <input
                  type="text"
                  value={answers[q.id] ?? ""}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder="Or write a custom answer..."
                  className="w-full rounded-lg border border-border bg-[#151515] px-2.5 py-1.5 text-xs text-foreground"
                />
              </div>
            ))}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void onAnswerClarifications({}, true)}
                className="rounded-full border border-border px-4 py-2 text-xs text-muted-foreground hover:text-foreground"
              >
                Skip & Draft Plan
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onAnswerClarifications(answers, false)}
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#171717] hover:opacity-90 disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Generate Plan Draft</span>
              </button>
            </div>
          </div>
        ) : draft ? (
          <PlanDraftBody
            key={`${draft.id}-${draft.version}`}
            draft={draft}
            busy={busy}
            onUpdateDraft={onUpdateDraft}
            onApproveAndRun={onApproveAndRun}
          />
        ) : (
          <div className="flex items-center justify-center py-8 text-xs text-muted-foreground">
            {busy ? "Preparing research plan draft..." : "No active plan draft."}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
