import React, { useCallback } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { HeaderComponent } from "@egovernments/digit-ui-components";
import { RA, TEMPLATE_DESCRIPTIONS } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { asDropdown } from "../../../services/reportAssistant/chat";
import { labelOf, templateName } from "../../../services/reportAssistant/reportSpec";
import Choices from "../Choices";
import Tile from "../Tile";
import ErrorNote from "./ErrorNote";

/** The templates the user's role may run in this campaign. */
const TemplateList = ({ client, context, onChoose }) => {
  const { t } = useTranslation();
  const { data, error, loading, reload } = useLoad(
    useCallback(() => client.templates(context.tenantId, context.contextId), [client, context.tenantId, context.contextId]),
  );
  const templates = data?.templates || [];

  /* HCM's message wins; until it has one, our own line says what the report holds. */
  const describe = (template) => {
    const code = template.extends || template.code;
    if (template.descriptionCode && t(template.descriptionCode) !== template.descriptionCode) return t(template.descriptionCode);
    return TEMPLATE_DESCRIPTIONS[code] ? t(TEMPLATE_DESCRIPTIONS[code]) : labelOf(t, template.descriptionCode || code, templateName(t, template));
  };

  const groups = [
    { title: RA.DEFAULT_REPORTS, saved: false, items: templates.filter((template) => template.visibility === "SYSTEM") },
    { title: RA.YOUR_TEMPLATES, saved: true, items: templates.filter((template) => template.visibility !== "SYSTEM") },
  ];

  const all = groups.flatMap(({ title, saved, items }) =>
    items.map((template) => ({
      value: template.code,
      label: saved ? `${t(title)}: ${templateName(t, template)}` : templateName(t, template),
      description: describe(template),
    })),
  );

  return (
    <div className="ra-catalogue">
      {loading && <p role="status">{t(RA.LOADING)}</p>}
      <ErrorNote error={error} onRetry={reload} />
      {data && !templates.length && <p className="ra-empty">{t(RA.NO_TEMPLATES)}</p>}
      {asDropdown(all) && (
        <section className="ra-panel">
          <Choices label={t(RA.CHOOSE_REPORT)} options={all} onChoose={([{ value }]) => onChoose(value)} />
        </section>
      )}
      {(asDropdown(all) ? [] : groups)
        .filter((group) => group.items.length)
        .map((group) => (
          <section key={group.title} className="ra-panel" aria-label={t(group.title)}>
            <HeaderComponent className="ra-heading">{t(group.title)}</HeaderComponent>
            <div className="ra-grid">
              {group.items.map((template) => (
                <Tile
                  key={template.code}
                  template={group.saved}
                  code={template.code}
                  name={templateName(t, template)}
                  description={describe(template)}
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
