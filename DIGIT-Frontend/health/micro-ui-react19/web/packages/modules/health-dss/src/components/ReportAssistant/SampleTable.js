import React from "react";
import PropTypes from "prop-types";

/** Made-up rows under the names of their columns. `before` puts something in front of a name. */
const SampleTable = ({ columns, rows, nameOf, before }) => (
  <div className="ra-scroll">
    <table className="ra-table">
      <thead>
        <tr>
          {columns.map((key, index) => (
            <th key={key} scope="col">
              {before?.(key, index)}
              {nameOf(key)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          // The sample rows never change order, so their position identifies them.
          <tr key={index}>
            {columns.map((key) => (
              <td key={key}>{row[key]}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

SampleTable.propTypes = {
  columns: PropTypes.arrayOf(PropTypes.string).isRequired,
  rows: PropTypes.arrayOf(PropTypes.object).isRequired,
  nameOf: PropTypes.func.isRequired,
  before: PropTypes.func,
};

export default SampleTable;
