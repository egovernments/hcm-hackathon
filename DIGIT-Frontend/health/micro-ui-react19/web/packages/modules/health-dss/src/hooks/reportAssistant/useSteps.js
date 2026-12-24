import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { RA } from "../../configs/reportAssistant/keys";
import {
  answered,
  answerText,
  back,
  introText,
  nextStep,
  openFlow,
  questionText,
  specOf,
  suggested,
  suggestionAnswered,
  suggestionRequest,
  understoodText,
  wantsMore,
} from "../../services/reportAssistant/ask";
import { loadAreas, withNames } from "../../services/reportAssistant/areas";
import { chosenFormat } from "../../services/reportAssistant/chat";
import { now } from "../../services/reportAssistant/clock";

/**
 * The questions asked in the thread before a report is made. They run on the screen, without the assistant.
 * `add` puts lines in the thread; `load` runs a call while the chat shows that it is busy.
 */
const useSteps = (client, context, locale, { add, load }) => {
  const { t } = useTranslation();
  const [flow, setFlow] = useState(null);
  // The last day the service takes for a schedule, once it has turned one down.
  const [latestEnd, setLatestEnd] = useState();
  // Read after a wait, when the state of the render that started it is old.
  const current = useRef(null);
  const turn = useRef(0);
  const { tenantId, contextId } = context;

  const put = (next) => {
    current.current = next;
    setFlow(next);
  };
  const end = () => {
    turn.current += 1;
    put(null);
  };
  const ask = (next, ...lines) => {
    put(next);
    add(...lines.filter(({ text }) => text), { role: "assistant", text: questionText(next, t) });
  };

  /** Asks what comes next. Before the summary the service may suggest a grouping or a filter; without an answer it is left out. */
  const goOn = (next, ...lines) => {
    if (!wantsMore(next)) {
      ask(next, ...lines);
      return undefined;
    }
    turn.current += 1;
    const mine = turn.current;
    put(next);
    add(...lines.filter(({ text }) => text));
    return load(async () => {
      const preview = await client.preview(...suggestionRequest(next)).then(
        (found) => found.preview,
        () => null,
      );
      if (mine === turn.current) ask(suggested(next, preview));
    });
  };

  /** Reads what the report is and asks the first open question. A held report is read once and sent in full from here on. */
  const read = async (spec, { said, known, before, ...start }) => {
    turn.current += 1;
    const mine = turn.current;
    const preview = known || (await client.preview(spec)).preview;
    const full = { ...preview.spec, tenantId, contextId, locale };
    const same = before?.spec.templateCode === full.templateCode;
    const [template, areas] = same
      ? [before.template, before.areas]
      : await Promise.all([
          client.template(tenantId, full.templateCode).then((answer) => answer.template),
          loadAreas(client, { tenantId, contextId, locale }).then((found) => withNames(found, t)),
        ]);
    // Left meanwhile, by a new chat or another report.
    if (mine !== turn.current) return;
    const next = openFlow({ preview, spec: full, template, areas, context, before, ...start });
    const told = same || start.schedule ? [] : [{ role: "assistant", text: introText(next, t) }];
    await goOn(next, { role: "user", text: said }, ...told, { role: "assistant", text: same ? "" : understoodText(next, t, locale) });
  };

  const begin = (spec, start = {}) => {
    put(null);
    return load(() => read(spec, start));
  };

  /** Goes on after a reply to something typed in between. While the reply itself asks, the steps wait. */
  const follow = async (reply) => {
    const before = current.current;
    if (!before?.choices || (reply.actions || []).some(({ kind }) => kind === "form" || kind === "choice")) return;
    if (reply.preview?.spec?.templateCode) await read(null, { known: reply.preview, before, format: chosenFormat(reply)?.toUpperCase() });
    else ask(before);
  };

  const answer = (id, patch) => {
    const next = answered(current.current, id, patch, now());
    return goOn(next, { role: "user", text: answerText(next, id, t) });
  };

  /** An answer to what the service suggested, or null to skip it. Another report is read before the thread moves to it. */
  const suggest = (question, option) => {
    const flowNow = current.current;
    const said = { role: "user", text: option ? option.text : t(RA.SKIP) };
    if (!option?.spec) return goOn(suggestionAnswered(flowNow, question, option), said);
    turn.current += 1;
    const mine = turn.current;
    return load(async () => {
      const [{ template }, { preview }] = await Promise.all([client.template(tenantId, option.spec.templateCode), client.preview(option.spec)]);
      if (mine !== turn.current) return;
      const next = suggestionAnswered(flowNow, question, option, { template, preview });
      await goOn(next, said, { role: "assistant", text: introText(next, t) });
    });
  };

  const goBack = () => {
    const next = back(current.current);
    if (next) ask(next);
    else {
      end();
      add({ role: "assistant", text: t(RA.STEPS_STOPPED) });
    }
  };

  /** Says that the report was started or scheduled, then asks `followUp`, if there is one. */
  const made = (said, done, followUp) => {
    turn.current += 1;
    put(followUp ? { followUp } : null);
    add(
      ...[said && { role: "user", text: said }, { role: "assistant", text: done }, followUp && { role: "assistant", text: followUp.text }].filter(
        Boolean,
      ),
    );
  };

  return {
    flow,
    latestEnd,
    setLatestEnd,
    begin,
    follow,
    answer,
    suggest,
    edit: (id) => nextStep(current.current).id !== id && ask({ ...current.current, editing: id }),
    schedule: (said) => ask({ ...current.current, schedule: {} }, { role: "user", text: said }),
    back: goBack,
    made,
    decline: (said) => {
      end();
      add({ role: "user", text: said });
    },
    end,
    /** The choices so far, for the assistant; undefined outside the steps. */
    spec: () => (current.current?.choices ? specOf(current.current) : undefined),
  };
};

export default useSteps;
