import type { FormTemplates, Question, SetForm } from "../../api/collectTypes";
import { heading } from "../../lib/answerWords";
import { ask, require } from "../../lib/formDraft";

/** Every question the campaign knows: ask it or not, and must it be answered. */
export function QuestionChoice({
  offered,
  draft,
  onChange,
}: {
  offered: FormTemplates;
  draft: SetForm;
  onChange: (draft: SetForm) => void;
}) {
  const aboutSite = (q: Question) => offered.site_questions.includes(q.key);
  const shown = offered.questions.filter((q) => q.key !== "lon"); // one question with the latitude
  const name = (q: Question) => (q.key === "lat" ? "Position (latitude and longitude)" : heading(q));
  const groups = [
    { title: "About each village", list: shown.filter((q) => !aboutSite(q)) },
    { title: "About each site", list: shown.filter(aboutSite) },
  ];
  return (
    <div className="two-lists">
      {groups.map(({ title, list }) => (
        <div key={title} className="c pad">
          <h3>{title}</h3>
          {list.map((q) => {
            const always = offered.always_required.includes(q.key);
            const asked = draft.fields.includes(q.key);
            return (
              <div key={q.key} className="row tight divided question-line">
                <label className="row tight grow">
                  <input
                    type="checkbox"
                    checked={asked}
                    disabled={always}
                    onChange={(e) => onChange(ask(draft, offered, q.key, e.target.checked))}
                  />
                  {name(q)}
                </label>
                {always ? (
                  <span className="muted small">The plan needs it</span>
                ) : (
                  asked && (
                    <label className="row tight small">
                      <input
                        type="checkbox"
                        aria-label={`${name(q)} must be answered`}
                        checked={draft.required.includes(q.key)}
                        onChange={(e) => onChange(require(draft, q.key, e.target.checked))}
                      />
                      Must be answered
                    </label>
                  )
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
