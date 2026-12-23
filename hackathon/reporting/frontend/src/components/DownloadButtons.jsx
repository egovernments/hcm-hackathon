import { useState } from "react";
import PropTypes from "prop-types";
import { exportReport } from "../api/client";
import { saveFile } from "../utils/download";
import { AlertCard, Button } from "../ui";

const FORMATS = [
  { format: "xlsx", label: "Download Excel" },
  { format: "csv", label: "Download CSV" },
];

/** Download a report as a file. The server builds it with the same columns as the screen. */
const DownloadButtons = ({ scope, spec }) => {
  const [preparing, setPreparing] = useState("");
  const [error, setError] = useState("");

  const download = async (format) => {
    setPreparing(format);
    setError("");
    try {
      const { blob, filename } = await exportReport(scope, spec, format);
      saveFile(blob, filename);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPreparing("");
    }
  };

  return (
    <div className="actions">
      {FORMATS.map(({ format, label }) => (
        <Button
          key={format}
          label={preparing === format ? "Preparing file…" : label}
          variation="secondary"
          size="medium"
          isDisabled={Boolean(preparing)}
          onClick={() => download(format)}
        />
      ))}
      {error && <AlertCard variant="error" label="Download failed" text={error} />}
    </div>
  );
};

DownloadButtons.propTypes = {
  scope: PropTypes.object.isRequired,
  spec: PropTypes.object.isRequired,
};

export default DownloadButtons;
