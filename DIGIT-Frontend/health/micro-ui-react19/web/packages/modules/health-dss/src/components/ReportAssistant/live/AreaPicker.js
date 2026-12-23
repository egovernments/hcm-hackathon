import React, { useCallback, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import Select from "../Select";
import ErrorNote from "./ErrorNote";

const WHOLE = "";

/** One level of areas under a parent, and, once one is picked, the level below it. */
const Level = ({ client, criteria, parentCode, onChange }) => {
  const { t } = useTranslation();
  const [picked, setPicked] = useState(WHOLE);
  const { data, error, reload } = useLoad(
    useCallback(() => client.boundaries({ ...criteria, ...(parentCode && { parentCode }) }), [client, criteria, parentCode]),
  );
  const areas = data?.boundaries || [];

  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!areas.length) return null;

  return (
    <>
      <Select
        label={areas[0].type}
        options={[{ value: WHOLE, label: t(RA.ALL_AREAS) }, ...areas.map((area) => ({ value: area.code, label: area.label || area.code }))]}
        value={picked}
        onChange={(code) => {
          setPicked(code);
          onChange(code || parentCode || WHOLE);
        }}
      />
      {picked && <Level key={picked} client={client} criteria={criteria} parentCode={picked} onChange={onChange} />}
    </>
  );
};

Level.propTypes = {
  client: PropTypes.shape({ boundaries: PropTypes.func }).isRequired,
  criteria: PropTypes.shape({ tenantId: PropTypes.string, contextId: PropTypes.string }).isRequired,
  parentCode: PropTypes.string,
  onChange: PropTypes.func.isRequired,
};

export default Level;
