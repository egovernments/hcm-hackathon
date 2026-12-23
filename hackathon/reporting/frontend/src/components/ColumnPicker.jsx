import PropTypes from "prop-types";
import { CheckBox } from "../ui";
import { columnShape } from "./DataTable";

/** A tick box for every column the report can have. */
const ColumnPicker = ({ columns, selected, onChange, disabled }) => (
  <fieldset className="column-picker">
    <legend className="sr-only">Columns to show</legend>
    {columns.map((column) => (
      <CheckBox
        key={column.key}
        label={column.label}
        checked={selected.includes(column.key)}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked ? [...selected, column.key] : selected.filter((key) => key !== column.key))}
      />
    ))}
  </fieldset>
);

ColumnPicker.propTypes = {
  columns: PropTypes.arrayOf(columnShape).isRequired,
  selected: PropTypes.arrayOf(PropTypes.string).isRequired,
  onChange: PropTypes.func.isRequired,
  disabled: PropTypes.bool,
};

export default ColumnPicker;
