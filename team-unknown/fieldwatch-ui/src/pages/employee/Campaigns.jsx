// The campaign manager chooses a campaign here, between the login and the dashboard, and comes back to change it. With one
// campaign the page goes on by itself. An engine that cannot list them yet has only the campaign of the login to show.
// A login belongs to one campaign, so another one needs a new login. The engine gives it when it can; one that lists
// campaigns but cannot open them takes the password again, as `user@campaign`.

import { useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { Button, Loader, Notice } from "../../components/ui.jsx";
import { EntryPage, PasswordField } from "../../components/EntryPage.jsx";
import { isMissing, useCampaignId, useCampaigns, useLogout, useMe, useOpenCampaign } from "../../hooks/fieldwatch/index.js";
import { notBuilt } from "../../services/errors.js";
import { API_MODE, USE_MOCK } from "../../services/http.js";
import { canReviewCampaign } from "../../utils/campaignReview.js";
import { campaignDates, inOrder } from "../../utils/campaigns.js";

const SHOWN = 6;
const nameOf = (c) => c.campaignName || c.campaignNumber || "The campaign of your login";

function CampaignCard({ campaign: c, tz, current, busy, disabled, onOpen }) {
  const about = [c.campaignName && c.campaignNumber, c.projectType].filter(Boolean).join(" · ") || (c.campaignNumber && "The campaign of your login");
  const dates = campaignDates(c, tz);
  return (
    <button type="button" className="fw-campaign-card" disabled={disabled || !c.running} onClick={onOpen}>
      <b>{nameOf(c)}</b>
      {c.running ? <span className={current ? "tag" : "go"}>{current ? "Current" : "Open"}</span> : <span className="tag off">Not set up</span>}
      {about && <span className="about">{about}</span>}
      {(dates || busy) && <span className="dates">{busy ? "Opening…" : dates}</span>}
    </button>
  );
}

/** For the campaign that was clicked, when the engine cannot open it with the login of now. */
function PasswordForm({ campaign, pending, error, onSubmit, onCancel }) {
  const [password, setPassword] = useState("");
  const submit = (e) => {
    e.preventDefault();
    onSubmit(password);
    setPassword("");
  };
  return (
    <form className="fw-signin-form fw-open-campaign" onSubmit={submit}>
      <h2>Open {nameOf(campaign)}</h2>
      <p>Each campaign has its own login, so enter your password again.</p>
      {error && <Notice tone="error">{error}</Notice>}
      {!USE_MOCK && <PasswordField value={password} onChange={setPassword} />}
      <Button variation="primary" type="submit" label={pending ? "Opening…" : "Open campaign"} disabled={pending} />
      <Button variation="link" label="Cancel" onClick={onCancel} />
    </form>
  );
}

/** Why a campaign did not open. The engine says the same for a wrong password and for a campaign that is not theirs. */
const reasonOf = (error, id) =>
  error.code === "invalid_request" ? `${id} did not open. The password is wrong, or you have no login for this campaign.` : error.message;

function Choice({ me, fromLogin, next }) {
  const query = useCampaigns();
  const currentId = useCampaignId(me.campaign);
  const open = useOpenCampaign();
  const logout = useLogout();
  const navigate = useNavigate();
  const [asked, setAsked] = useState(null); // a listed campaign the engine cannot open without the password
  const [all, setAll] = useState(false);

  if (query.isLoading) return <EntryPage><h1>Choose a campaign</h1><Loader label="Loading your campaigns" /></EntryPage>;
  if (query.data?.length <= 1) return <Navigate to={next} replace />;

  const go = (to) => navigate(to, { replace: fromLogin });
  const campaigns = inOrder(query.data || [], { campaignNumber: currentId, campaignName: me.campaign?.id ? me.campaign.name : null });
  const pendingId = open.isPending ? open.variables.campaignNumber : null;
  const error = open.error && !notBuilt(open.error) ? reasonOf(open.error, open.variables.campaignNumber) : null;
  const openOther = (c, password) =>
    open.mutate({ userId: me.userId, campaignNumber: c.campaignNumber, password }, { onSuccess: () => go("/"), onError: (e) => notBuilt(e) && setAsked(c) });
  const choose = (c, current) => {
    if (current) return go(next);
    setAsked(null);
    return openOther(c);
  };

  return (
    <EntryPage>
      <h1>Choose a campaign</h1>
      <p>{me.displayName}, the dashboard shows one campaign at a time.{query.data && " You can change it later from the top of any page."}</p>
      {query.error && (
        <Notice tone="error" title="Your campaigns could not be loaded">
          <p>{query.error.message}</p>
          <Button size="small" label="Try again" onClick={() => query.refetch()} />
        </Notice>
      )}
      {error && !asked && <Notice tone="error">{error}</Notice>}
      <div className="fw-campaign-list">
        {campaigns.slice(0, all ? undefined : SHOWN).map((c, i) => (
          <CampaignCard
            key={c.campaignNumber ?? "own"} campaign={c} tz={me.campaign?.tz} current={i === 0 && !fromLogin}
            busy={i > 0 && pendingId === c.campaignNumber} disabled={open.isPending} onOpen={() => choose(c, i === 0)}
          />
        ))}
        {campaigns.length > SHOWN && !all && <Button size="small" label={`Show all ${campaigns.length} campaigns`} onClick={() => setAll(true)} />}
      </div>
      {isMissing(query) && <p className="fw-small fw-muted">The engine cannot list your other campaigns yet. They show here as soon as it can.</p>}
      {asked && (
        <PasswordForm key={asked.campaignNumber} campaign={asked} pending={open.isPending} error={error} onSubmit={(password) => openOther(asked, password)} onCancel={() => setAsked(null)} />
      )}
      <p className="fw-entry-exit">
        <Button variation="link" size="small" label={API_MODE === "engine" ? "Logout" : "Switch user"} onClick={() => logout.mutate(undefined, { onSettled: () => navigate("/login") })} />
      </p>
    </EntryPage>
  );
}

/** `state`: { login, next } right after a login, where one campaign needs no choice and the page that was asked for comes next. */
export default function Campaigns() {
  const { data: me } = useMe();
  const { state } = useLocation();
  if (!me) return <Navigate to="/login" replace />;
  if (!canReviewCampaign(me)) return <Navigate to="/" replace />;
  return <Choice me={me} fromLogin={!!state?.login} next={state?.next || "/"} />;
}
