// The check of typed comments before a step is saved (services/commentCheck), as both step
// dialogs use it: one flag's and a group's. A comment that looks wrong gets a warning and the
// button becomes "… anyway"; the person decides.

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Notice } from "./ui.jsx";
import { useMe } from "../hooks/fieldwatch/index.js";
import { aiAnswers, aiStatusQuery } from "../services/ai.js";
import { VERDICT_LABELS, checkComments, remember } from "../services/commentCheck.js";

/** The typed comments of a form: [{ field, text }], without the empty ones. */
const typedIn = (form, values) =>
  form.filter((f) => f.kind === "textarea").map((f) => ({ field: f.name, text: String(values[f.name] ?? "").trim() })).filter((c) => c.text);

/** `about` is the flag, or what stands for a group (its id is then words, such as "group 7"). */
export function useCommentCheck({ about, action, form, values }) {
  const qc = useQueryClient();
  const user = useMe().data?.userId ?? null;
  const ai = aiAnswers(useQuery(aiStatusQuery).data, "comment");
  const [checking, setChecking] = useState(false);
  const [warnings, setWarnings] = useState({}); // field -> { verdict, reason }
  const [warnedFor, setWarnedFor] = useState(null); // the form values the warnings are about
  const [aiChecked, setAiChecked] = useState(false);
  const [shown, setShown] = useState([]); // every verdict warned about in this dialog
  const anyway = Object.values(warnings).some(Boolean) && warnedFor === JSON.stringify(values);

  /** Checks what is typed. `hold` is true when there is a warning to show first; `notChecked` says why Claude did not check. */
  const check = async () => {
    const typed = typedIn(form, values);
    if (!typed.length || anyway) return { hold: false, notChecked: null };
    setChecking(true);
    const useAi = aiAnswers(await qc.ensureQueryData(aiStatusQuery).catch(() => null), "comment");
    const result = await checkComments({ user, flag: about, action, comments: typed, values, ai: useAi });
    setChecking(false);
    if (!Object.keys(result.warnings).length) return { hold: false, notChecked: result.aiError };
    setWarnings(result.warnings);
    setShown((v) => [...new Set([...v, ...Object.values(result.warnings).map((w) => w.verdict)])]);
    setWarnedFor(JSON.stringify(values));
    setAiChecked(result.aiChecked);
    return { hold: true, notChecked: null };
  };

  return {
    ai, checking, anyway, aiChecked, shown, check,
    changed: (field) => setWarnings((w) => ({ ...w, [field]: undefined })),
    saved: () => remember(user, about.id, typedIn(form, values).map((c) => c.text)),
    /** For a Field's `warning`. */
    warningOf: (field) => warnings[field] && { title: VERDICT_LABELS[warnings[field].verdict], text: warnings[field].reason, ai: warnings[field].verdict !== "reused" },
  };
}

/** The lines above the form: that Claude will check, or that there is a warning. */
export function CommentCheckNotice({ comments, label, form, about = "this flag" }) {
  return (
    <>
      <div role="status">
        {comments.anyway && (
          <Notice tone="warn" title="Check your comment before saving">
            Change it, or choose “{label} anyway” to save it as written.
            {comments.aiChecked && " Claude checked it and can be wrong."}
          </Notice>
        )}
      </div>
      {comments.ai && !comments.anyway && form.some((f) => f.kind === "textarea") && (
        <p className="fw-small fw-muted">Before saving, Claude checks that each comment fits {about}. You can still save if you disagree.</p>
      )}
    </>
  );
}
