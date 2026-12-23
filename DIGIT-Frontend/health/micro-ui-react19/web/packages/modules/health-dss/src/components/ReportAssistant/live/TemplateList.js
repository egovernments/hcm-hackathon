import React, { useCallback } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { labelOf, templateName } from "../../../services/reportAssistant/reportSpec";
import ErrorNote from "./ErrorNote";

/** The templates the user's role may run in this campaign. */
const TemplateList = ({ client, context, onChoose }) => {
  const { t } = useTranslation();
  const { data, error, loading, reload } = useLoad(
    useCallback(() => client.templates(context.tenantId, context.contextId), [client, context.tenantId, context.contextId]),
  );
  const templates = data?.templates || [];

  return (
    <section className="ra-panel" aria-label={t(RA.TAB_CREATE)}>
      {loading && <p role="status">{t(RA.LOADING)}</p>}
      <ErrorNote error={error} onRetry={reload} />
      {data && !templates.length && <p className="ra-empty">{t(RA.NO_TEMPLATES)}</p>}
      <div className="ra-grid">
        {templates.map((template) => (
          <button key={template.code} type="button" className="ra-tile" onClick={() => onChoose(template.code)}>
            <h2>{templateName(t, template)}</h2>
            {template.descriptionCode && <p>{labelOf(t, template.descriptionCode)}</p>}
          </button>
        ))}
      </div>
    </section>
  );
};

TemplateList.propTypes = {
  client: PropTypes.shape({ templates: PropTypes.func }).isRequired,
  context: PropTypes.shape({ tenantId: PropTypes.string, contextId: PropTypes.string }).isRequired,
  onChoose: PropTypes.func.isRequired,
};

export default TemplateList;
