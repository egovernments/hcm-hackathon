import PropTypes from "prop-types";
import useElapsedSeconds from "../hooks/useElapsedSeconds";

/** An animated bar with the time taken. The database reports no percentage, so none is shown. */
const Progress = ({ label }) => {
  const seconds = useElapsedSeconds();
  return (
    <div className="message progress">
      <div>
        {label}{" "}
        <span aria-hidden="true">
          {seconds >= 2 && `${seconds} s`}
          {seconds >= 8 && ". Large reports can take a while."}
        </span>
      </div>
      <div className="progress-bar" role="progressbar" aria-label={label} />
    </div>
  );
};

Progress.propTypes = { label: PropTypes.string.isRequired };

export default Progress;
