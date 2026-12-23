import { useCallback, useEffect, useState } from "react";

/**
 * Runs a call when it changes and keeps its answer. The call must be memoised; pass null to
 * wait. An answer that arrives after the call has changed is dropped.
 */
const useLoad = (call) => {
  const [state, setState] = useState({ call: null, data: null, error: null });
  const [turn, setTurn] = useState(0);
  const reload = useCallback(() => setTurn((value) => value + 1), []);

  useEffect(() => {
    if (!call) return undefined;
    let current = true;
    call().then(
      (data) => current && setState({ call, data, error: null }),
      (error) => current && setState({ call, data: null, error }),
    );
    return () => {
      current = false;
    };
  }, [call, turn]);

  const settled = state.call === call;
  return { data: settled ? state.data : null, error: settled ? state.error : null, loading: Boolean(call) && !settled, reload };
};

export default useLoad;
