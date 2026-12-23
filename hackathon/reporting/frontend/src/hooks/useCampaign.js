import { useCallback, useEffect, useState } from "react";
import { getCampaign, getCampaigns } from "../api/client";

/** The tenant and campaign in use, and the campaigns a tenant offers. */
const useCampaign = () => {
  const [campaign, setCampaign] = useState(null); // what the server says the campaign covers
  const [choices, setChoices] = useState([]);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [listTenant, setListTenant] = useState("");

  /** Check a tenant and campaign and, if they are right, work with them from now on. */
  const select = useCallback(async (scope) => {
    setLoading(true);
    setError("");
    try {
      const info = await getCampaign(scope);
      setCampaign(info);
      setListTenant(info.tenant);
      return true;
    } catch (failure) {
      setError(failure.message);
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  // Start with the server's default campaign, if it has one.
  useEffect(() => {
    select({});
  }, [select]);

  useEffect(() => {
    setChoices([]);
    if (!listTenant) {
      setStatus("");
      return undefined;
    }
    let current = true; // false once the tenant changes, so a slow reply is dropped
    setStatus("Finding campaigns…");
    getCampaigns(listTenant)
      .then((rows) => {
        if (!current) return;
        setChoices(rows);
        setStatus(rows.length ? `${rows.length} campaigns with delivery data.` : "No campaigns with delivery data for this tenant.");
      })
      .catch(() => current && setStatus("Could not list campaigns. You can still type the number."));
    return () => {
      current = false;
    };
  }, [listTenant]);

  const scope = campaign ? { tenant: campaign.tenant, campaign: campaign.campaign } : {};
  return { campaign, scope, choices, status, error, loading, select, listCampaigns: setListTenant };
};

export default useCampaign;
