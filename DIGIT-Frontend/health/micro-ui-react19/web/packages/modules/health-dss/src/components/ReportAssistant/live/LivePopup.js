import React, { useCallback, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../../configs/reportAssistant/keys";
import useConversation from "../../../hooks/reportAssistant/useConversation";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { loadAreas, withNames } from "../../../services/reportAssistant/areas";
import { forTags, lastWeek } from "../../../services/reportAssistant/ask";
import { chosenFormat, lastPreview } from "../../../services/reportAssistant/chat";
import { now } from "../../../services/reportAssistant/clock";
import { findingsFor, withTile } from "../../../services/reportAssistant/guide";
import { areaCodeOf, datesOf, patchOf, toReport } from "../../../services/reportAssistant/liveData";
import { ALL, requestOf, SAME, startingChoices, wrongChoice } from "../../../services/reportAssistant/required";
import { applyPatch, buildSpec, runnable, withColumns, withKept } from "../../../services/reportAssistant/reportSpec";
import { Question, Tags } from "../ConversationPane";
import ChatThread from "./ChatThread";
import ChatWorkspace from "./ChatWorkspace";
import ErrorNote from "./ErrorNote";
import GuideCard from "./GuideCard";
import PreviewPopup from "./PreviewPopup";
import ReportChoices from "./ReportChoices";
import ReportPane from "./ReportPane";

/** The chat and the live preview of one template. Its area and period are set by the tags, or asked for in the chat. */
const Workspace = ({ client, context, template, report, areas, findings, choice, locale, userId, thread, onCreate, onSchedule, onAlert }) => {
  const { t } = useTranslation();
  const conversation = useConversation({ ...choice, report, explicit: true }, t);
  const { answers, adopt, columns, setColumns, needsDates, answerText } = conversation;
  const { from, to } = datesOf(answers, now());
  // The tags ask for the area and the period; what they do not ask for is chosen beside the preview.
  const [rest, setRest] = useState(() => startingChoices({ template, spec: {}, context, asking: true }));
  const tagged = report.prompts.map(({ id }) => id);
  // What the thread settled that no tag shows, such as which rows to keep.
  const [kept, setKept] = useState({});
  const sameArea = kept.area && kept.area === answers.area;
  const areaCode = sameArea ? undefined : areaCodeOf(answers, areas);
  const answered = sameArea ? SAME : answers.area === RA.OPT_CAMPAIGN ? ALL : "";
  const base = runnable(template);
  const flow = thread?.chat.steps.flow;
  const talked = flow?.choices && flow.spec.templateCode === base.code ? flow : null;
  const [format, setFormat] = useState("");
  const columnsSaid = useRef("");
  useEffect(() => {
    if (!talked) return;
    const { answers: said, rest: others, kept: more, columns: named, format: type } = forTags(talked, t);
    setFormat(type.toLowerCase());
    // A box ticked here stays, unless the thread itself changed the columns.
    if (named && named.join() !== columnsSaid.current) {
      columnsSaid.current = named.join();
      setColumns(named);
    }
    adopt(said);
    setRest((current) => ({ ...current, ...others }));
    setKept(more);
    // Only the thread's own choices are taken over: what a tag changes later stays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [talked]);
  const choices = {
    ...rest,
    ...(tagged.includes("area") && { area: areaCode || answered }),
    ...(tagged.includes("period") && { period: answers.period, from, to }),
  };
  const { cycle } = requestOf(rest);
  const several = rest.cycles === SAME;

  const specFor = useCallback(
    (format, extra) => {
      const { tenantId, contextId } = context;
      const spec = buildSpec({ tenantId, contextId, template: runnable(template), format, locale, areaCode, cycle, from, to });
      return withKept(extra ? applyPatch(spec, extra) : spec, template, { ...kept, codes: sameArea ? kept.codes : undefined }, several);
    },
    [context, template, locale, areaCode, cycle, from, to, kept, sameArea, several],
  );

  const campaign = { start: context.campaignStartDate, end: context.campaignEndDate };
  const question = <Question conversation={conversation} campaign={campaign} />;
  /** The assistant is told what the tags and columns say. No file type is sent, as none is chosen yet. */
  const send = (message, shown) => thread.chat.send({ spec: withColumns(specFor(), template, columns), ...message }, shown);
  /** "All areas" or "Whole campaign" on a tag is an answer, which a request does not show. */
  const askFor = (spec, start) => thread.chat.askFor(spec, { ...start, chosen: { templateCode: base.code, choices } });
  /** A tile, or Create report, starts the questions in the thread. The text box holds the keyboard until the first one. */
  const begin = (tile) => {
    document.getElementById(thread.id)?.focus();
    const spec = specFor(template.formats.find((item) => context.formats.includes(item)));
    askFor(tile ? withTile(spec, template, columns, tile) : withColumns(spec, template, columns), { said: t(tile?.label || RA.CREATE_REPORT) });
  };
  /** While the thread asks, what is picked on a tag is an answer there, and the thread goes on from it. */
  const pick = (id, value, range) => {
    if (flow) thread.chat.steps.answer(id, patchOf({ id, value, range }, areas, now(), lastWeek(context, now())));
    else conversation.pick(id, value, range);
  };
  const tags = { ...conversation, pick, disabled: Boolean(flow) && (!talked || thread.chat.busy) };

  return (
    <div className="ra-split">
      <section className="ra-chat" aria-label={t(RA.CONVERSATION)}>
        <Tags report={report} conversation={tags} campaign={campaign} />
        {thread ? (
          <ChatThread
            {...thread}
            chat={{ ...thread.chat, send, askFor }}
            intro={
              <GuideCard
                template={template}
                context={context}
                userId={userId}
                areas={areas}
                findings={findings}
                name={choice.name}
                small={thread.lines.length > 0 || thread.chat.busy}
                onStart={begin}
              />
            }
          >
            {!flow && needsDates && question}
          </ChatThread>
        ) : (
          <div className="ra-thread" aria-live="polite">
            <p className="ra-bubble">{t(RA.CHAT_OFF)}</p>
            {question}
          </div>
        )}
      </section>
      <ReportPane
        client={client}
        context={context}
        template={template}
        report={report}
        specFor={specFor}
        choice={choice}
        columns={columns}
        setColumns={setColumns}
        answerText={answerText}
        columnName={conversation.labelOf}
        waiting={needsDates || Boolean(wrongChoice(rest))}
        choices={choices}
        initialFormat={format}
        controls={
          // The thread asks for these while it has the word.
          !flow && (
            <ReportChoices
              template={template}
              context={context}
              spec={{}}
              areas={areas}
              value={rest}
              only={["area", "cycle"].filter((id) => !tagged.includes(id))}
              onChange={setRest}
            />
          )
        }
        onCreate={onCreate}
        onSchedule={onSchedule}
        onAlert={onAlert}
      />
    </div>
  );
};

/** The assistant's window for a template of the service. */
const LivePopup = ({
  client,
  chat,
  context,
  choice,
  choices,
  locale,
  userId,
  onClose,
  onCreate,
  onSchedule,
  onAlert,
  onSave,
  onOpenReport,
  inChat,
  hiddenInsights,
}) => {
  const { t } = useTranslation();
  // The chat is shared with the chat window: only what is said from here on belongs to this report.
  const [start] = useState(chat.lines.length);
  const lines = chat.lines.slice(start);
  // An older error of the shared chat is not about this report.
  const [asked, setAsked] = useState(false);
  const previewed = lastPreview(lines);
  // The report the thread went over to, such as the totals of a list.
  const [other, setOther] = useState("");
  const { flow } = chat.steps;
  useEffect(() => {
    if (flow?.choices) setOther(flow.picked.some(({ from }) => from) ? flow.spec.templateCode : "");
  }, [flow]);
  const nameOf = (wanted) => choices.find(({ code }) => code === wanted)?.name;
  const name = (previewed && nameOf(previewed.preview.spec.templateCode)) || (other && nameOf(other)) || choice.name;
  const shownCode = other || choice.code;
  const thread = context.features.includes("CHAT") && {
    id: "report-message",
    client,
    ...inChat,
    chat: {
      ...chat,
      askFor: (...args) => {
        setAsked(true);
        return chat.askFor(...args);
      },
      error: lines.length || asked ? chat.error : null,
    },
    lines,
    previewed,
    context,
    locale,
    userId,
    onSave,
    onOpenReport,
  };

  /** The template, and the areas one level below the user's own, to ask about. */
  const loaded = useLoad(
    useCallback(async () => {
      const criteria = { tenantId: context.tenantId, contextId: context.contextId, locale };
      const [{ template }, areas] = await Promise.all([client.template(context.tenantId, shownCode), loadAreas(client, criteria)]);
      return { template, areas, findings: await findingsFor(client, criteria, template) };
    }, [client, context, shownCode, locale]),
  );

  const { setClosedPreview } = chat;
  const { end } = chat.steps;
  const leave = useRef(end);
  leave.current = end;
  // The questions about one report do not follow the user to another window.
  useEffect(() => {
    leave.current();
    return () => leave.current();
  }, []);
  const previewId = previewed?.id;
  useEffect(() => {
    // Seen here, so the chat window does not open it again.
    if (previewId) setClosedPreview(previewId);
  }, [previewId, setClosedPreview]);

  // The first preview replaces the box the user was typing in with one of its own.
  const replaced = Boolean(previewed);
  useEffect(() => {
    if (replaced) document.getElementById("report-message")?.focus();
  }, [replaced]);

  return (
    <PreviewPopup title={name} subtitle={context.campaignName} onClose={onClose}>
      {previewed && (
        <ChatWorkspace
          id={previewed.id}
          client={client}
          context={context}
          locale={locale}
          preview={previewed.preview}
          format={chosenFormat(previewed)}
          name={name}
          disabled={chat.busy}
          onSend={chat.send}
          onCreate={onCreate}
          onSchedule={onSchedule}
          onAlert={onAlert}
          thread={<ChatThread {...thread} />}
        />
      )}
      {!previewed && loaded.loading && <p role="status">{t(RA.LOADING)}</p>}
      {!previewed && <ErrorNote error={loaded.error} onRetry={loaded.reload} />}
      {!previewed && loaded.data && (
        <Workspace
          key={loaded.data.template.code}
          client={client}
          context={context}
          template={loaded.data.template}
          report={toReport(t, loaded.data.template, withNames(loaded.data.areas, t))}
          areas={withNames(loaded.data.areas, t)}
          findings={loaded.data.findings.filter(({ id }) => !hiddenInsights.includes(id))}
          choice={choice}
          locale={locale}
          userId={userId}
          thread={thread || undefined}
          onCreate={onCreate}
          onSchedule={onSchedule}
          onAlert={onAlert}
        />
      )}
    </PreviewPopup>
  );
};

const shared = {
  client: PropTypes.object.isRequired,
  context: PropTypes.object.isRequired,
  choice: PropTypes.shape({ code: PropTypes.string, name: PropTypes.string }).isRequired,
  locale: PropTypes.string.isRequired,
  onCreate: PropTypes.func.isRequired,
  onSchedule: PropTypes.func.isRequired,
  onAlert: PropTypes.func.isRequired,
};

Workspace.propTypes = {
  ...shared,
  template: PropTypes.object.isRequired,
  report: PropTypes.object.isRequired,
  areas: PropTypes.array.isRequired,
  findings: PropTypes.array.isRequired,
  userId: PropTypes.string.isRequired,
  thread: PropTypes.object,
};
LivePopup.propTypes = {
  ...shared,
  chat: PropTypes.object.isRequired,
  choices: PropTypes.arrayOf(PropTypes.shape({ code: PropTypes.string, name: PropTypes.string })).isRequired,
  userId: PropTypes.string.isRequired,
  onClose: PropTypes.func.isRequired,
  /** How the thread creates and schedules: the window stays open. */
  inChat: PropTypes.shape({ onGenerate: PropTypes.func, onSchedule: PropTypes.func }).isRequired,
  /** The findings the user dismissed on the page. */
  hiddenInsights: PropTypes.arrayOf(PropTypes.string).isRequired,
  onSave: PropTypes.func.isRequired,
  onOpenReport: PropTypes.func.isRequired,
};

export default LivePopup;
