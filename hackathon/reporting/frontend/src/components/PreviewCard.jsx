import PropTypes from "prop-types";
import ColumnPicker from "./ColumnPicker";
import DataTable, { columnShape } from "./DataTable";
import { Button, Card, Tag } from "../ui";

/** What the report will look like, with made-up rows, before it is generated. */
const PreviewCard = ({ preview, columns, busy, updating, onColumnsChange, onMove, onGenerate }) => {
  const { spec, sample_rows: sampleRows, logic, estimated_rows: estimatedRows, too_large: tooLarge } = preview;
  const shownColumns = spec.columns.map((key) => columns.find((column) => column.key === key)).filter(Boolean);

  return (
    <Card className={`message report-card${updating ? " is-updating" : ""}`}>
      <Tag label="Preview: sample data, not real" type="warning" />
      <h2>{spec.title}</h2>
      <p className="muted">Tick the columns you want. Drag a heading, or use the arrows, to arrange them.</p>
      <ColumnPicker
        columns={columns}
        selected={spec.columns}
        disabled={busy}
        // A report needs at least one column.
        onChange={(keys) => keys.length && onColumnsChange(keys)}
      />
      <DataTable columns={shownColumns} rows={sampleRows} onMove={onMove} caption={`Sample of ${spec.title}`} />
      <ul className="logic">
        {logic.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div className="actions">
        <Button
          label={tooLarge ? "Too large: narrow by date or area" : "Generate report"}
          size="medium"
          isDisabled={tooLarge || busy}
          onClick={onGenerate}
        />
        <span className="muted">Up to {estimatedRows.toLocaleString()} rows.</span>
      </div>
    </Card>
  );
};

PreviewCard.propTypes = {
  preview: PropTypes.shape({
    spec: PropTypes.shape({ title: PropTypes.string, columns: PropTypes.arrayOf(PropTypes.string).isRequired }).isRequired,
    sample_rows: PropTypes.arrayOf(PropTypes.object).isRequired,
    logic: PropTypes.arrayOf(PropTypes.string).isRequired,
    estimated_rows: PropTypes.number.isRequired,
    too_large: PropTypes.bool,
  }).isRequired,
  columns: PropTypes.arrayOf(columnShape).isRequired,
  busy: PropTypes.bool,
  updating: PropTypes.bool,
  onColumnsChange: PropTypes.func.isRequired,
  onMove: PropTypes.func.isRequired,
  onGenerate: PropTypes.func.isRequired,
};

export default PreviewCard;
