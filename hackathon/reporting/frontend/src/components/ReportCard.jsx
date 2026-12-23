import { useEffect, useState } from "react";
import PropTypes from "prop-types";
import ColumnPicker from "./ColumnPicker";
import DataTable, { columnShape } from "./DataTable";
import DownloadButtons from "./DownloadButtons";
import LogicPanel from "./LogicPanel";
import { mergeColumns } from "../utils/columns";
import { Accordion, Button, Card } from "../ui";

/** A generated report: its rows, the columns to show, downloads and how it was worked out. */
const ReportCard = ({ report, columns, scope, busy, updating, onColumnsChange, onMove }) => {
  const { title, rows, spec, logic, sql, params } = report;
  const [ticked, setTicked] = useState(spec.columns);

  // Follow the report when its columns change, for example after "Update report".
  useEffect(() => setTicked(spec.columns), [spec.columns]);

  return (
    <Card className={`message report-card${updating ? " is-updating" : ""}`}>
      <h2>{title}</h2>
      <p className="muted">{rows.length.toLocaleString()} rows. Drag a heading, or use the arrows, to arrange columns.</p>
      <DataTable columns={report.columns} rows={rows} onMove={onMove} caption={title} />
      <DownloadButtons scope={scope} spec={spec} />
      <Accordion title={<span>Choose columns</span>}>
        <ColumnPicker columns={columns} selected={ticked} onChange={setTicked} disabled={busy} />
        <Button
          label="Update report"
          size="medium"
          isDisabled={busy || !ticked.length}
          onClick={() => onColumnsChange(mergeColumns(spec.columns, ticked))}
        />
      </Accordion>
      <LogicPanel logic={logic} sql={sql} params={params} />
    </Card>
  );
};

ReportCard.propTypes = {
  report: PropTypes.shape({
    title: PropTypes.string.isRequired,
    rows: PropTypes.arrayOf(PropTypes.object).isRequired,
    columns: PropTypes.arrayOf(columnShape).isRequired,
    spec: PropTypes.shape({ columns: PropTypes.arrayOf(PropTypes.string).isRequired }).isRequired,
    logic: PropTypes.arrayOf(PropTypes.string).isRequired,
    sql: PropTypes.string,
    params: PropTypes.object,
  }).isRequired,
  columns: PropTypes.arrayOf(columnShape).isRequired,
  scope: PropTypes.object.isRequired,
  busy: PropTypes.bool,
  updating: PropTypes.bool,
  onColumnsChange: PropTypes.func.isRequired,
  onMove: PropTypes.func.isRequired,
};

export default ReportCard;
