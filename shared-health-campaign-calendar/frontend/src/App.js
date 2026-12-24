import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Loader } from "@egovernments/digit-ui-components";
import PublicShell from "./components/PublicShell";
import { BASENAME } from "./config/appConfig";
import { ROUTES } from "./config/routes";

// Each part is its own chunk: visitors of the public calendar do not download the console, and the other way round.
const HomePage = lazy(() => import("./features/calendar-view/HomePage"));
const CalendarPage = lazy(() => import("./features/calendar-view/CalendarPage"));
const PrivacyPage = lazy(() => import("./features/privacy/PrivacyPage"));
const SignInPage = lazy(() => import("./features/console/SignInPage"));
const StartCampaignPage = lazy(() => import("./features/console/StartCampaignPage"));
const ConsoleShell = lazy(() => import("./features/console/ConsoleShell"));
const ConsoleHome = lazy(() => import("./features/console/ConsoleHome"));
const MyCampaignsPage = lazy(() => import("./features/console/MyCampaignsPage"));
const AddCampaignPage = lazy(() => import("./features/console/AddCampaignPage"));
const ProfilePage = lazy(() => import("./features/console/ProfilePage"));
const ChangeLogPage = lazy(() => import("./features/console/ChangeLogPage"));
const SetupPage = lazy(() => import("./features/console/SetupPage"));

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000, refetchOnWindowFocus: false, retry: 1 } },
});

const App = () => (
  <QueryClientProvider client={queryClient}>
    <BrowserRouter basename={BASENAME}>
      <Suspense fallback={<Loader variant="PageLoader" />}>
        <Routes>
          <Route element={<PublicShell />}>
            {/* Public, no sign-in. /campaigns/:campaignId opens one campaign in the all-countries calendar. */}
            <Route path={ROUTES.HOME} element={<HomePage />} />
            <Route path={ROUTES.COUNTRY} element={<CalendarPage />} />
            <Route path={ROUTES.ALL} element={<CalendarPage />} />
            <Route path={ROUTES.CAMPAIGN} element={<CalendarPage />} />
            <Route path={ROUTES.PRIVACY} element={<PrivacyPage />} />
            {/* Adding a campaign starts here; signing in comes after its first questions. */}
            <Route path={ROUTES.ADD} element={<StartCampaignPage />} />

            {/* Signed-in partners. The shell sends anyone not signed in to the sign-in page. */}
            <Route path={ROUTES.SIGN_IN} element={<SignInPage />} />
            {/* First sign-in: language, name, organisation, logo and uses, before the console. */}
            <Route path={ROUTES.MY_SETUP} element={<SetupPage />} />
            <Route element={<ConsoleShell />}>
              <Route path={ROUTES.MY_HOME} element={<ConsoleHome />} />
              <Route path={ROUTES.MY_CAMPAIGNS} element={<MyCampaignsPage />} />
              <Route path={ROUTES.MY_ADD} element={<AddCampaignPage />} />
              <Route path={ROUTES.MY_PROFILE} element={<ProfilePage />} />
              <Route path={ROUTES.MY_CHANGES} element={<ChangeLogPage />} />
              <Route path={ROUTES.MY_CHANGES_ONE} element={<ChangeLogPage />} />
            </Route>

            {/* As in the prototype, an address the site does not know opens the globe page. */}
            <Route path="*" element={<Navigate to={ROUTES.HOME} replace />} />
          </Route>
          <Route path={ROUTES.CALENDAR} element={<Navigate to={ROUTES.HOME} replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  </QueryClientProvider>
);

export default App;
