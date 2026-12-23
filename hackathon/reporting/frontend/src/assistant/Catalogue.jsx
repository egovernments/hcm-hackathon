import PropTypes from "prop-types";
import { HeaderComponent } from "../ui";
import { DEFAULT_REPORTS, reportById } from "./mockApi";

const Tile = ({ name, description, template, onClick }) => (
  <button type="button" className={template ? "ra-tile ra-tile-template" : "ra-tile"} aria-label={`Create ${name}`} onClick={onClick}>
    <span className="ra-badge" aria-hidden="true">
      {template ? "★" : name.charAt(0)}
    </span>
    <strong>{name}</strong>
    <span className="ra-note">{description}</span>
    <span className="ra-go" aria-hidden="true">
      {template ? "Use template" : "Create report"} →
    </span>
  </button>
);

Tile.propTypes = {
  name: PropTypes.string.isRequired,
  template: PropTypes.bool,
  description: PropTypes.string.isRequired,
  onClick: PropTypes.func.isRequired,
};

/** Default reports and the user's saved templates. Choosing either opens the assistant. */
const Catalogue = ({ templates, onChoose }) => (
  <div className="ra-catalogue">
    <section className="ra-panel" aria-label="Default reports">
      <HeaderComponent className="ra-heading">Default reports</HeaderComponent>
      <div className="ra-grid">
        {DEFAULT_REPORTS.map((report) => (
          <Tile
            key={report.id}
            name={report.name}
            description={report.description}
            onClick={() => onChoose({ report, name: report.name, answers: {} })}
          />
        ))}
      </div>
    </section>
    <section className="ra-panel" aria-label="Your templates">
      <HeaderComponent className="ra-heading">Your templates</HeaderComponent>
      <div className="ra-grid">
        {templates.map((template) => {
          const report = reportById(template.base);
          return (
            <Tile
              key={template.id}
              template
              name={template.name}
              description={`Based on ${report.name}: ${Object.values(template.answers).join(", ")}`}
              onClick={() => onChoose({ report, name: template.name, answers: template.answers, columns: template.columns })}
            />
          );
        })}
      </div>
      {templates.length === 0 && <p className="ra-note">Save a report as a template and it will appear here.</p>}
    </section>
  </div>
);

Catalogue.propTypes = {
  templates: PropTypes.arrayOf(
    PropTypes.shape({ id: PropTypes.string, name: PropTypes.string, base: PropTypes.string, answers: PropTypes.object, columns: PropTypes.array }),
  ).isRequired,
  onChoose: PropTypes.func.isRequired,
};

export default Catalogue;
