import React from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { HeaderComponent } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";
import { DEFAULT_REPORTS, reportById } from "../../services/reportAssistant/mockData";
import { nameOf } from "./format";
import Tile from "./Tile";

/** Default reports and the user's saved templates. Choosing either opens the assistant. */
const Catalogue = ({ templates, onChoose }) => {
  const { t } = useTranslation();
  return (
    <div className="ra-catalogue">
      <section className="ra-panel" aria-label={t(RA.DEFAULT_REPORTS)}>
        <HeaderComponent className="ra-heading">{t(RA.DEFAULT_REPORTS)}</HeaderComponent>
        <div className="ra-grid">
          {DEFAULT_REPORTS.map((report) => (
            <Tile
              key={report.id}
              code={report.id}
              name={t(report.name)}
              description={t(report.description)}
              onClick={() => onChoose({ report, name: t(report.name), answers: {} })}
            />
          ))}
        </div>
      </section>
      <section className="ra-panel" aria-label={t(RA.YOUR_TEMPLATES)}>
        <HeaderComponent className="ra-heading">{t(RA.YOUR_TEMPLATES)}</HeaderComponent>
        <div className="ra-grid">
          {templates.map((template) => {
            const report = reportById(template.base);
            const name = nameOf(template, t);
            const filters = Object.values(template.answers).map((value) => t(value));
            return (
              <Tile
                key={template.id}
                template
                name={name}
                description={[t(report.name), ...filters].join(" · ")}
                onClick={() => onChoose({ report, name, answers: template.answers, columns: template.columns })}
              />
            );
          })}
        </div>
        {templates.length === 0 && <p className="ra-note">{t(RA.NO_TEMPLATES)}</p>}
      </section>
    </div>
  );
};

Catalogue.propTypes = {
  templates: PropTypes.arrayOf(PropTypes.shape({ id: PropTypes.string, base: PropTypes.string, answers: PropTypes.object, columns: PropTypes.array }))
    .isRequired,
  onChoose: PropTypes.func.isRequired,
};

export default Catalogue;
