import React, { useCallback } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { HeaderComponent } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { labelOf, templateName } from "../../../services/reportAssistant/reportSpec";
import Tile from "../Tile";
import ErrorNote from "./ErrorNote";

/** The templates the user's role may run in this campaign. */
const TemplateList = ({ client, context, onChoose }) => {
  const { t } = useTranslation();
  const { data, error, loading, reload } = useLoad(
    useCallback(() => client.templates(context.tenantId, context.contextId), [client, context.tenantId, context.contextId]),
  );
  const templates = data?.templates || [];

  const groups = [
    { title: RA.DEFAULT_REPORTS, saved: false, items: templates.filter((template) => template.visibility === "SYSTEM") },
    { title: RA.YOUR_TEMPLATES, saved: true, items: templates.filter((template) => template.visibility !== "SYSTEM") },
  ];

  return (
    <div className="ra-catalogue">
      {loading && <p role="status">{t(RA.LOADING)}</p>}
      <ErrorNote error={error} onRetry={reload} />
      {data && !templates.length && <p className="ra-empty">{t(RA.NO_TEMPLATES)}</p>}
      {groups
        .filter((group) => group.items.length)
        .map((group) => (
          <section key={group.title} className="ra-panel" aria-label={t(group.title)}>
            <HeaderComponent className="ra-heading">{t(group.title)}</HeaderComponent>
            <div className="ra-grid">
              {group.items.map((template) => (
                <Tile
                  key={template.code}
                  template={group.saved}
                  name={templateName(t, template)}
                  description={template.descriptionCode ? labelOf(t, template.descriptionCode) : labelOf(t, template.extends || template.code)}
                  onClick={() => onChoose(template.code)}
                />
              ))}
            </div>
          </section>
        ))}
    </div>
  );
};

TemplateList.propTypes = {
  client: PropTypes.shape({ templates: PropTypes.func }).isRequired,
  context: PropTypes.shape({ tenantId: PropTypes.string, contextId: PropTypes.string }).isRequired,
  onChoose: PropTypes.func.isRequired,
};

export default TemplateList;
