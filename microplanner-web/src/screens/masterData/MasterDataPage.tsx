// "Standard figures": the organisation's master data, to read. A plan starts from them and changes only its own
// copy; changing them is a new version of the file (Ch 9.10).

import { api } from "../../api/client";
import { ErrorNote, Spinner, useLoad } from "../../components/ui";
import { go } from "../../route";
import { MasterDataView } from "./MasterDataView";

export function MasterDataPage() {
  const list = useLoad(() => api.masterDataList(), []);
  return (
    <>
      <div className="row page-head">
        <div className="grow">
          <h1 className="big">Standard figures</h1>
          <p className="lead flush">
            What a team covers in a day, what a vehicle carries and costs, what a day of work and a net cost. Every new
            plan starts from these. A plan can change its own copy; these stay as they are.
          </p>
        </div>
        <button className="q" onClick={() => go({ page: "home" })}>
          Back to your microplans
        </button>
      </div>
      <ErrorNote error={list.error} />
      {list.loading && !list.data && <Spinner label="Loading the standard figures…" />}
      {list.data?.length === 0 && <p className="note">No standard figures are loaded on this server.</p>}
      <div className="stack">
        {list.data?.map((data) => (
          <MasterDataView key={data.id} data={data} agentsPerTeam={null} />
        ))}
      </div>
    </>
  );
}
