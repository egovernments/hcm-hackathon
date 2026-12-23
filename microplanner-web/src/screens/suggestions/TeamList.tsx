// The Excel list for the people on the ground, with empty columns for what they find.

import { useState } from "react";
import { api } from "../../api/client";
import { ErrorNote, useAction } from "../../components/ui";

export function TeamList({ planId }: { planId: string }) {
  const [saved, setSaved] = useState<string | null>(null);
  const action = useAction();
  const download = async () => {
    const name = await action.run(() => api.downloadFieldChecks(planId));
    if (name) setSaved(name);
  };
  return (
    <>
      <button className="s" disabled={action.busy} onClick={() => void download()}>
        Download the list for the team (Excel)
      </button>
      {saved && <span className="up small">Saved {saved}</span>}
      <ErrorNote error={action.error} />
    </>
  );
}
