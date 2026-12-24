import React from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, HeaderComponent } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import { templateDescription, templateName } from "../../../services/reportAssistant/reportSpec";
import { tabOfTemplate } from "../../../services/reportAssistant/tabs";
import Tile from "../Tile";
import ErrorNote from "./ErrorNote";

const LABELS = { create: RA.DEFAULT_REPORTS, yours: RA.YOUR_TEMPLATES, team: RA.TEAM_TEMPLATES };
const EMPTY = { create: RA.NO_DEFAULT_REPORTS, yours: RA.NO_TEMPLATES, team: RA.NO_TEAM_TEMPLATES };

/** The templates of one tab as cards. `templates` is the loaded list of all the user may run in this campaign. */
const TemplateList = ({ tab, templates, canShare, onChoose, onCreate }) => {
  const { t } = useTranslation();
  const { data, error, loading, reload } = templates;
  const shown = (data?.templates || []).filter((template) => tabOfTemplate(template) === tab);
  const saved = tab !== "create";

  return (
    <section className="ra-panel" aria-label={t(LABELS[tab])}>
      {!saved && <HeaderComponent className="ra-heading">{t(LABELS[tab])}</HeaderComponent>}
      {loading && <p role="status">{t(RA.LOADING)}</p>}
      <ErrorNote error={error} onRetry={reload} />
      {data && !shown.length && (
        <div className="ra-empty">
          <p>{t(tab === "team" && !canShare ? RA.TEAM_TEMPLATES_BY_OTHERS : EMPTY[tab])}</p>
          {saved && <Button variation="primary" size="medium" label={t(RA.CREATE_REPORT)} onClick={onCreate} />}
        </div>
      )}
      {shown.length > 0 && (
        <div className="ra-grid">
          {shown.map((template) => (
            <Tile
              key={template.code}
              template={template.visibility !== "SYSTEM"}
              code={template.code}
              name={templateName(t, template)}
              description={templateDescription(t, template)}
              onClick={() => onChoose(template.code)}
            />
          ))}
        </div>
      )}
    </section>
  );
};

TemplateList.propTypes = {
  tab: PropTypes.oneOf(Object.keys(LABELS)).isRequired,
  templates: PropTypes.shape({ data: PropTypes.object, error: PropTypes.object, loading: PropTypes.bool, reload: PropTypes.func }).isRequired,
  /** Whether the user may save a template for the team. */
  canShare: PropTypes.bool.isRequired,
  onChoose: PropTypes.func.isRequired,
  onCreate: PropTypes.func.isRequired,
};

export default TemplateList;
