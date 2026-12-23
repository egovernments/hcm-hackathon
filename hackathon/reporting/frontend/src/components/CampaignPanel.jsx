import { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { AlertCard, Button, Card, TextInput } from "../ui";
import { campaignLabel, campaignNumber } from "../utils/campaign";

const TYPING_PAUSE_MS = 500;

/** One line saying what the campaign in use covers. */
const summary = ({ countries = [], states = [], latest_cycle: cycle, last_date: lastDate }) =>
  `${[...countries, ...states].join(", ")}. Latest cycle ${cycle}, data to ${lastDate}.`;

/**
 * Which tenant and campaign the reports are about. Shows one summary line once chosen,
 * and a form to change it.
 */
const CampaignPanel = ({ campaign, choices, status, error, loading, onSelect, onListCampaigns, disabled }) => {
  const [open, setOpen] = useState(false);
  const [tenant, setTenant] = useState("");
  const [entry, setEntry] = useState(""); // what is in the campaign box

  useEffect(() => {
    if (!campaign) return;
    setTenant(campaign.tenant);
    setEntry(campaign.campaign);
  }, [campaign]);

  // List the tenant's campaigns once typing pauses, rather than on every key.
  useEffect(() => {
    const timer = setTimeout(() => onListCampaigns(tenant.trim()), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [tenant, onListCampaigns]);

  const current = choices.find((choice) => choice.campaign === campaign?.campaign);
  const name = current ? campaignLabel(current) : campaign?.campaign;
  const shownEntry = current && entry === current.campaign ? campaignLabel(current) : entry;

  const submit = async (event) => {
    event.preventDefault();
    if (await onSelect({ tenant: tenant.trim(), campaign: campaignNumber(entry) })) setOpen(false);
  };

  const showForm = open || !campaign;

  return (
    <Card className="campaign-panel">
      {campaign && (
        <div className="campaign-summary">
          <div>
            <strong>{name}</strong>
            <div className="muted">
              Tenant {campaign.tenant}. {summary(campaign)}
            </div>
          </div>
          <Button label={open ? "Close" : "Change campaign"} variation="secondary" size="medium" onClick={() => setOpen(!open)} />
        </div>
      )}
      {showForm && (
        <form className="campaign-form" onSubmit={submit}>
          <div className="field">
            <label htmlFor="tenant">Tenant</label>
            <TextInput
              id="tenant"
              type="text"
              name="tenant"
              value={tenant}
              onChange={(event) => {
                setTenant(event.target.value);
                setEntry("");
              }}
            />
          </div>
          <label className="campaign-field">
            <span>Campaign</span>
            <input
              className="plain-input"
              list="campaigns"
              autoComplete="off"
              placeholder="Pick from the list or type the number"
              value={shownEntry}
              onChange={(event) => setEntry(event.target.value)}
              // Clear the campaign in use on focus, so the list shows them all. A half-typed number stays.
              onFocus={() => entry === campaign?.campaign && setEntry("")}
              onBlur={() => entry === "" && setEntry(campaign?.tenant === tenant ? campaign.campaign : "")}
            />
          </label>
          <datalist id="campaigns">
            {choices.map((choice) => (
              <option key={choice.campaign} value={campaignLabel(choice)}>
                Cycle {choice.latest_cycle}, data to {choice.last_date}
              </option>
            ))}
          </datalist>
          <Button type="submit" label={loading ? "Checking…" : "Use this campaign"} size="medium" isDisabled={disabled || loading || !entry} />
          <p className="muted" aria-live="polite">
            {status}
          </p>
        </form>
      )}
      {error && <AlertCard variant="error" label="Campaign not available" text={error} />}
    </Card>
  );
};

CampaignPanel.propTypes = {
  campaign: PropTypes.shape({
    tenant: PropTypes.string,
    campaign: PropTypes.string,
    countries: PropTypes.arrayOf(PropTypes.string),
    states: PropTypes.arrayOf(PropTypes.string),
    latest_cycle: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
    last_date: PropTypes.string,
  }),
  choices: PropTypes.arrayOf(PropTypes.shape({ campaign: PropTypes.string.isRequired })).isRequired,
  status: PropTypes.string,
  error: PropTypes.string,
  loading: PropTypes.bool,
  onSelect: PropTypes.func.isRequired,
  onListCampaigns: PropTypes.func.isRequired,
  disabled: PropTypes.bool,
};

export default CampaignPanel;
