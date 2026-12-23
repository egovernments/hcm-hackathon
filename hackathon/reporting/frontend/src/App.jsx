import AppHeader from "./components/AppHeader";
import CampaignPanel from "./components/CampaignPanel";
import ChatThread from "./components/ChatThread";
import Composer from "./components/Composer";
import Welcome from "./components/Welcome";
import useCampaign from "./hooks/useCampaign";
import useChat from "./hooks/useChat";
import useDatasets from "./hooks/useDatasets";
import { AlertCard, Button } from "./ui";

/** Without chat, start from this report and change its columns. */
const MANUAL_SPEC = {
  title: "Coverage by ward",
  columns: ["ward", "target", "reached", "coverage_pct"],
  sort: [{ key: "coverage_pct", dir: "asc" }],
};

/** The whole screen: which campaign, the conversation, and the question box. */
const App = () => {
  const campaign = useCampaign();
  const { datasets, error } = useDatasets();
  const chat = useChat(campaign.scope);
  const busy = Boolean(chat.busy);

  // A conversation belongs to one campaign, so changing it starts again.
  const selectCampaign = async (scope) => {
    const selected = await campaign.select(scope);
    if (selected) chat.reset();
    return selected;
  };

  return (
    <>
      <AppHeader>
        {chat.messages.length > 0 && <Button label="Start again" variation="secondary" size="medium" isDisabled={busy} onClick={chat.reset} />}
      </AppHeader>
      <main className="app-main">
        {error && <AlertCard variant="error" label="The screen could not load" text={error} />}
        <CampaignPanel
          campaign={campaign.campaign}
          choices={campaign.choices}
          status={campaign.status}
          error={campaign.error}
          loading={campaign.loading}
          disabled={busy}
          onSelect={selectCampaign}
          onListCampaigns={campaign.listCampaigns}
        />
        {chat.messages.length === 0 && <Welcome disabled={busy} onAsk={chat.send} onManual={() => chat.startPreview(MANUAL_SPEC)} />}
        <ChatThread chat={chat} datasets={datasets} scope={campaign.scope} />
      </main>
      <Composer onSend={chat.send} disabled={busy} />
    </>
  );
};

export default App;
