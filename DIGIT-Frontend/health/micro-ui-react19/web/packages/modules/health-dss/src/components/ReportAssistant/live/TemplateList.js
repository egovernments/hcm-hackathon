import React, { useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import { measured } from "../../../hooks/reportAssistant/measured";
import { templateDescription, templateGroup, templateName } from "../../../services/reportAssistant/reportSpec";
import Tile from "../Tile";
import ErrorNote from "./ErrorNote";

const measureToolbar = measured("--ra-tools");
const GROUPS = [
  { id: "SYSTEM", label: RA.DEFAULT_REPORTS, empty: RA.NO_DEFAULT_REPORTS },
  { id: "USER", label: RA.YOUR_TEMPLATES, empty: RA.NO_TEMPLATES },
  { id: "TEAM", label: RA.TEAM_TEMPLATES, empty: RA.NO_TEAM_TEMPLATES },
];

/** The reports to create, as cards in three groups. `templates` is the loaded list of all the user may run in this campaign. */
const TemplateList = ({ templates, canShare, onChoose }) => {
  const { t } = useTranslation();
  const { data, error, loading, reload } = templates;
  const [group, setGroup] = useState("SYSTEM");
  const defaults = useRef(null);
  const inGroup = (id) => (data?.templates || []).filter((template) => templateGroup(template) === id);
  const shown = inGroup(group);
  const { empty } = GROUPS.find(({ id }) => id === group);
  const openDefaults = () => {
    defaults.current.focus();
    setGroup("SYSTEM");
  };

  return (
    <section className="ra-panel" aria-label={t(RA.TAB_CREATE)}>
      <div ref={measureToolbar} className="ra-toolbar">
        <div className="ra-segments">
          {GROUPS.map(({ id, label }) => (
            <button key={id} ref={id === "SYSTEM" ? defaults : undefined} type="button" aria-pressed={group === id} onClick={() => setGroup(id)}>
              {t(label)} {data && <span className="ra-count">{inGroup(id).length}</span>}
            </button>
          ))}
        </div>
      </div>
      {loading && <p role="status">{t(RA.LOADING)}</p>}
      <ErrorNote error={error} onRetry={reload} />
      {data && !shown.length && (
        <div className="ra-empty">
          <p>{t(group === "TEAM" && !canShare ? RA.TEAM_TEMPLATES_BY_OTHERS : empty)}</p>
          {group !== "SYSTEM" && <Button variation="primary" size="medium" label={t(RA.CREATE_REPORT)} onClick={openDefaults} />}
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
  templates: PropTypes.shape({ data: PropTypes.object, error: PropTypes.object, loading: PropTypes.bool, reload: PropTypes.func }).isRequired,
  /** Whether the user may save a template for the team. */
  canShare: PropTypes.bool.isRequired,
  onChoose: PropTypes.func.isRequired,
};

export default TemplateList;
