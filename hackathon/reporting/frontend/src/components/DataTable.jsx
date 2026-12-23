import { useState } from "react";
import PropTypes from "prop-types";
import { Button } from "../ui";

const PAGE_SIZE = 50;

const show = (value) => (value === null || value === undefined ? "-" : String(value));

/**
 * A table that shows one page of rows at a time. With `onMove`, headings can be dragged,
 * or shifted with the arrow buttons for people who do not drag.
 */
const DataTable = ({ columns, rows, onMove, caption }) => {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const shown = Math.min(page, pages - 1); // the rows can shrink under the current page
  const first = shown * PAGE_SIZE;

  const drop = (event, to) => {
    event.preventDefault();
    const from = event.dataTransfer.getData("text/column");
    if (from !== "") onMove(Number(from), to);
  };

  const arrow = (column, from, to, symbol, name) => (
    <button
      type="button"
      className="col-arrow"
      title={name}
      aria-label={`${name}: ${column.label}`}
      disabled={to < 0 || to >= columns.length}
      onClick={() => onMove(from, to)}
    >
      {symbol}
    </button>
  );

  return (
    <div className="data-table">
      <div className="data-table-scroll">
        <table>
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {columns.map((column, index) => (
                <th
                  key={column.key}
                  scope="col"
                  draggable={Boolean(onMove)}
                  onDragStart={(event) => event.dataTransfer.setData("text/column", String(index))}
                  onDragOver={(event) => onMove && event.preventDefault()}
                  onDrop={(event) => onMove && drop(event, index)}
                >
                  <span className="col-heading">
                    {column.label}
                    {onMove && (
                      <span className="col-arrows">
                        {arrow(column, index, index - 1, "◀", "Move left")}
                        {arrow(column, index, index + 1, "▶", "Move right")}
                      </span>
                    )}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(first, first + PAGE_SIZE).map((row, index) => (
              <tr key={first + index} style={{ "--row": Math.min(index, 12) }}>
                {columns.map((column) => (
                  <td key={column.key}>{show(row[column.key])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <nav className="pager" aria-label="Table pages">
          <Button label="Previous" variation="secondary" size="small" isDisabled={shown === 0} onClick={() => setPage(shown - 1)} />
          <span aria-live="polite">
            Rows {(first + 1).toLocaleString()} to {Math.min(first + PAGE_SIZE, rows.length).toLocaleString()} of {rows.length.toLocaleString()}
          </span>
          <Button label="Next" variation="secondary" size="small" isDisabled={shown === pages - 1} onClick={() => setPage(shown + 1)} />
        </nav>
      )}
    </div>
  );
};

export const columnShape = PropTypes.shape({ key: PropTypes.string.isRequired, label: PropTypes.string.isRequired });

DataTable.propTypes = {
  columns: PropTypes.arrayOf(columnShape).isRequired,
  rows: PropTypes.arrayOf(PropTypes.object).isRequired,
  onMove: PropTypes.func,
  caption: PropTypes.string.isRequired,
};

export default DataTable;
