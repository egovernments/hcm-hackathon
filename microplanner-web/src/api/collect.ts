// The "collect data" routes: the planner's side (collectApi) and the page behind a link (fillApi).

import { download, plan, request } from "./client";
import type {
  Answers,
  AreaAnswer,
  AreaCandidates,
  AreaFacts,
  CollectArea,
  Collection,
  FillForm,
  Form,
  FormTemplates,
  ImportedPeople,
  PersonChoice,
  SetForm,
} from "./collectTypes";
import type { PlanSummary } from "./types";

const area = (id: string, areaId: string) => `${plan(id)}/collection/areas/${encodeURIComponent(areaId)}`;

export const collectApi = {
  formTemplates: (id: string) => request<FormTemplates>("GET", `${plan(id)}/form/templates`),
  saveForm: (id: string, body: SetForm) => request<Form>("PUT", `${plan(id)}/form`, body),
  /** After this the form stays as it is, and people can get their links. */
  finishForm: (id: string) => request<Collection>("POST", `${plan(id)}/form/finish`),
  /** A new version to work on; refused once somebody has started to fill in the old one. */
  changeForm: (id: string) => request<Form>("POST", `${plan(id)}/form/change`),

  collection: (id: string) => request<Collection>("GET", `${plan(id)}/collection`),
  /** The message can come before the day. */
  setCollection: (id: string, body: { deadline: string | null; message: string | null }) =>
    request<Collection>("PUT", `${plan(id)}/collection`, body),
  /** Who HCM or an earlier plan knows; only health areas with somebody. */
  candidates: (id: string) => request<AreaCandidates[]>("GET", `${plan(id)}/collection/candidates`),
  /** Every health area without a person gets the one who is known for it. */
  fillPeople: (id: string) => request<Collection>("POST", `${plan(id)}/collection/people/fill`),
  /** Another person gets another link. */
  setPerson: (id: string, areaId: string, choice: PersonChoice) =>
    request<CollectArea>("PUT", area(id, areaId), choice),
  /** The old link stops working at once. `isOn` false: and there is no new one. */
  newLink: (id: string, areaId: string, isOn: boolean) =>
    request<CollectArea>("POST", `${area(id, areaId)}/new-link`, { is_on: isOn }),
  downloadPeople: (id: string) => download("GET", `${plan(id)}/collection/people`),
  uploadPeople: (id: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<ImportedPeople>("POST", `${plan(id)}/collection/people`, form);
  },

  /** The outlines of the health areas; each has its HCM code. */
  map: (id: string) =>
    request<GeoJSON.FeatureCollection<GeoJSON.Geometry, { code: string }>>("GET", `${plan(id)}/collection/map`),
  facts: (id: string) => request<AreaFacts[]>("GET", `${plan(id)}/collection/facts`),
  answer: (id: string, areaId: string) => request<AreaAnswer>("GET", `${area(id, areaId)}/answer`),
  accept: (id: string, areaId: string) => request<CollectArea>("POST", `${area(id, areaId)}/answer/accept`),
  sendBack: (id: string, areaId: string, comment: string) =>
    request<CollectArea>("POST", `${area(id, areaId)}/answer/send-back`, { comment }),
  /** Build the plan from every accepted answer; also again, when more came in. */
  build: (id: string) => request<PlanSummary>("POST", `${plan(id)}/collection/build`),
};

/** The link is the only key: no user id. It goes in a header, so that it is not in the logs of a server. */
const key = (token: string) => ({ "X-Fill-Token": token });

export const fillApi = {
  open: (token: string) => request<FillForm>("GET", "/fill", undefined, key(token)),
  /** `saveNumber`: of the copy that was changed. 409: it was changed somewhere else since. */
  save: (token: string, saveNumber: number, answers: Answers) =>
    request<{ save_number: number }>("PUT", "/fill", { save_number: saveNumber, answers }, key(token)),
  submit: (token: string, saveNumber: number, answers: Answers) =>
    request<FillForm>("POST", "/fill/submit", { save_number: saveNumber, answers }, key(token)),
  notMine: (token: string, note: string | null) => request<null>("POST", "/fill/not-mine", { note }, key(token)),
};
