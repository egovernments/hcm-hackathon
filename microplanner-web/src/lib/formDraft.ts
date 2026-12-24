// The form while the planner makes it: which questions it asks, and what that looks like. No UI here.
// The server makes the form that counts (app/services/collecting/forms.py); this one is for the preview.

import type { Form, FormTemplate, FormTemplates, Layout, OwnQuestion, Question, SetForm } from "../api/collectTypes";
import { isPosition, POSITION, SITE } from "./answers";

const OWN = "own_";

export function fromTemplate(template: FormTemplate, own: OwnQuestion[] = []): SetForm {
  return { based_on: template.code, fields: template.fields, required: template.required, own_questions: own };
}

/** The saved form, to go on with. */
export function fromForm(form: Form): SetForm {
  const questions = [...form.layout.sites, ...form.layout.villages];
  const known = questions.filter((q) => !q.key.startsWith(OWN));
  return {
    based_on: form.based_on,
    fields: known.map((q) => q.key),
    required: known.filter((q) => q.required).map((q) => q.key),
    own_questions: questions
      .filter((q) => q.key.startsWith(OWN))
      .map(({ label, kind, required, options }) => ({ label, kind, required, options })),
  };
}

/**
 * Ask a question, or not any more. What belongs together stays together: latitude and longitude, and questions
 * about a site with the question which site a village uses.
 */
export function ask(draft: SetForm, offered: FormTemplates, key: string, on: boolean): SetForm {
  const aboutSites = offered.site_questions;
  let keys = POSITION.includes(key) ? POSITION : [key];
  if (on && aboutSites.includes(key)) keys = [...keys, SITE];
  if (!on && key === SITE) keys = [...keys, ...aboutSites];
  const fields = on ? [...new Set([...draft.fields, ...keys])] : draft.fields.filter((f) => !keys.includes(f));
  return { ...draft, fields, required: draft.required.filter((f) => fields.includes(f)) };
}

export function require(draft: SetForm, key: string, on: boolean): SetForm {
  const keys = POSITION.includes(key) ? POSITION : [key];
  const others = draft.required.filter((f) => !keys.includes(f));
  return { ...draft, required: on ? [...others, ...keys] : others };
}

export function layoutOf(draft: SetForm, offered: FormTemplates): Layout {
  const isRequired = (q: Question) => draft.required.includes(q.key) || offered.always_required.includes(q.key);
  const questions = offered.questions.map((q) => ({ ...q, required: isRequired(q) }));
  const isAsked = (q: Question) => draft.fields.includes(q.key);
  const aboutSite = (q: Question) => offered.site_questions.includes(q.key);
  const aboutVillage = questions.filter((q) => !aboutSite(q));
  const own = draft.own_questions.map(ownQuestion);
  return {
    sites: questions.filter((q) => aboutSite(q) && isAsked(q)),
    villages: [...aboutVillage.filter(isAsked), ...own],
    new_villages: [
      ...aboutVillage
        .filter((q) => isAsked(q) || isPosition(q))
        .map((q) => ({ ...q, required: q.required || isPosition(q) })),
      ...own,
    ],
  };
}

function ownQuestion(own: OwnQuestion, index: number): Question {
  const isNumber = own.kind === "number";
  return {
    ...own,
    key: `${OWN}${index + 1}`,
    unit: null,
    whole: false,
    minimum: isNumber ? 0 : null,
    maximum: isNumber ? 1_000_000 : null,
  };
}
