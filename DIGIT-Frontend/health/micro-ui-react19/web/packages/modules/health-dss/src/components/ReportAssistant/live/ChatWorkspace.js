import React, { useCallback, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { loadAreas, withNames } from "../../../services/reportAssistant/areas";
import { previewFacts } from "../../../services/reportAssistant/chat";
import { toReport } from "../../../services/reportAssistant/liveData";
import { missingChoices, requestOf, startingChoices, wrongChoice } from "../../../services/reportAssistant/required";
import { applyPatch, rerunSpec } from "../../../services/reportAssistant/reportSpec";
import ErrorNote from "./ErrorNote";
import Narrow from "./Narrow";
import ReportChoices from "./ReportChoices";
import ReportPane from "./ReportPane";

/** The report the assistant prepared, in the same pane as a report picked from the templates. */
const Prepared = ({ client, context, preview, template, areas, name, locale, format: chosen, disabled, onSend, ...actions }) => {
  const { t } = useTranslation();
  const report = toReport(t, template, areas);
  const sheet = preview.spec.sheets?.find(({ key }) => key === template.sheets[0].key);
  const [columns, setColumns] = useState(sheet?.columns || template.sheets[0].columns);
  const [value, setValue] = useState(() => startingChoices({ template, spec: preview.spec, context, asking: true }));
  const missing = missingChoices(template, value);
  const facts = previewFacts({ ...preview, spec: rerunSpec(preview.spec, requestOf(value)) }, areas, t);
  const columnName = (key) => t(report.columns.find((column) => column.key === key).label);

  const specFor = useCallback(
    (format, extra) => {
      const asked = { ...preview.spec, tenantId: context.tenantId, contextId: context.contextId, locale };
      const spec = rerunSpec(asked, { format, ...requestOf(value) });
      return extra ? applyPatch(spec, extra) : spec;
    },
    [preview, context, locale, value]
  );
  const answerText = (id) => {
    if (missing.some((item) => item.id === id)) return t(RA.NOT_CHOSEN);
    return id === "period" ? facts.dates || t(RA.OPT_CAMPAIGN) : (facts.areas && facts.areas.join(", ")) || t(RA.ALL_AREAS);
  };

  return (
    <ReportPane
      client={client}
      context={context}
      template={template}
      report={report}
      specFor={specFor}
      choice={{ name }}
      columns={columns}
      setColumns={setColumns}
      answerText={answerText}
      columnName={columnName}
      initialFormat={chosen}
      waiting={Boolean(wrongChoice(value))}
      choices={value}
      controls={<ReportChoices template={template} context={context} spec={preview.spec} areas={areas} value={value} onChange={setValue} />}
      narrow={(shown) => <Narrow preview={shown} columns={facts.columns} areas={areas} context={context} disabled={disabled} onSend={onSend} />}
      {...actions}
    />
  );
};

/** The conversation on the left, the report it has led to on the right. A new preview, by its `id`, starts the pane afresh. */
const ChatWorkspace = ({ id, thread, preview, ...props }) => {
  const { client, context, locale } = props;
  const { t } = useTranslation();
  const code = preview.spec.templateCode;
  const loaded = useLoad(
    useCallback(async () => {
      const criteria = { tenantId: context.tenantId, contextId: context.contextId, locale };
      const [{ template }, areas] = await Promise.all([client.template(context.tenantId, code), loadAreas(client, criteria)]);
      return { template, areas };
    }, [client, context, code, locale])
  );

  return (
    <div className="ra-split">
      <div className="ra-chat">{thread}</div>
      {loaded.data ? (
        <Prepared key={id} {...props} preview={preview} template={loaded.data.template} areas={withNames(loaded.data.areas, t)} />
      ) : (
        <section className="ra-result">
          {loaded.loading && <p role="status">{t(RA.LOADING)}</p>}
          <ErrorNote error={loaded.error} onRetry={loaded.reload} />
        </section>
      )}
    </div>
  );
};

const shared = {
  client: PropTypes.object.isRequired,
  context: PropTypes.object.isRequired,
  preview: PropTypes.object.isRequired,
  locale: PropTypes.string.isRequired,
};

Prepared.propTypes = {
  ...shared,
  template: PropTypes.object.isRequired,
  areas: PropTypes.array.isRequired,
  name: PropTypes.string.isRequired,
  format: PropTypes.string,
  disabled: PropTypes.bool.isRequired,
  onSend: PropTypes.func.isRequired,
};
ChatWorkspace.propTypes = { ...shared, id: PropTypes.string.isRequired, thread: PropTypes.node.isRequired };

export default ChatWorkspace;
