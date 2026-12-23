import { useEffect, useState } from "react";
import { getDatasets } from "../api/client";

/** The columns each report can have, as `{ datasetKey: [{ key, label }] }`. */
const useDatasets = () => {
  const [datasets, setDatasets] = useState({});
  const [error, setError] = useState("");
  useEffect(() => {
    getDatasets()
      .then((list) => setDatasets(Object.fromEntries(list.map((dataset) => [dataset.key, dataset.columns]))))
      .catch((failure) => setError(failure.message));
  }, []);
  return { datasets, error };
};

export default useDatasets;
