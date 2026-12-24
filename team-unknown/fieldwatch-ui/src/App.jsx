import { Link, Route, Routes } from "react-router-dom";
import { Card, ErrorState, Loader } from "./components/ui.jsx";
import { SignedInShell } from "./components/Shell.jsx";
import { useMe } from "./hooks/fieldwatch/index.js";
import SignIn from "./pages/employee/SignIn.jsx";
import Campaigns from "./pages/employee/Campaigns.jsx";
import Home from "./pages/employee/Home.jsx";
import FlagDetails from "./pages/employee/FlagDetails.jsx";
import GroupDetails from "./pages/employee/GroupDetails.jsx";
import Rules from "./pages/employee/Rules.jsx";
import LearnedRules from "./pages/employee/LearnedRules.jsx";
import Scoreboard from "./pages/employee/Scoreboard.jsx";
import CampaignReview from "./pages/employee/CampaignReview.jsx";

function NotFound() {
  return (
    <Card>
      <h1>Page not found</h1>
      <p>
        <Link to="/">Go to your flags</Link>
      </p>
    </Card>
  );
}

export default function App() {
  const me = useMe();
  if (me.isLoading) return <Loader label="Starting FieldWatch" />;
  if (me.error) return <div className="fw-signin"><ErrorState error={me.error} onRetry={me.refetch} /></div>;
  return (
    <Routes>
      <Route path="/login" element={<SignIn />} />
      <Route path="/campaigns" element={<Campaigns />} />
      <Route element={<SignedInShell />}>
        <Route index element={<Home />} />
        <Route path="flags/:id" element={<FlagDetails />} />
        <Route path="groups/:id" element={<GroupDetails />} />
        <Route path="rules" element={<Rules />} />
        <Route path="learned-rules" element={<LearnedRules />} />
        <Route path="scoreboard" element={<Scoreboard />} />
        <Route path="campaign-review" element={<CampaignReview />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
