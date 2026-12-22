import { lazy, Suspense } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Loader } from "@egovernments/digit-ui-components";
import PublicShell from "./components/PublicShell";
import { BASENAME } from "./config/appConfig";
import { ROUTES } from "./config/routes";

// The privacy page is its own chunk, so the calendar does not download it.
const CalendarViewPage = lazy(() => import("./features/calendar-view/CalendarViewPage"));
const PrivacyPage = lazy(() => import("./features/privacy/PrivacyPage"));

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000, refetchOnWindowFocus: false, retry: 1 } },
});

const NotFound = () => {
  const { t } = useTranslation();
  return (
    <main className="shcc-page">
      <h1>{t("SHCC_NOT_FOUND")}</h1>
      <Link to={ROUTES.HOME}>{t("SHCC_BACK_HOME")}</Link>
    </main>
  );
};

const App = () => (
  <QueryClientProvider client={queryClient}>
    <BrowserRouter basename={BASENAME}>
      <Suspense fallback={<Loader variant="PageLoader" />}>
        <Routes>
          {/* The calendar draws its own header. /campaigns/:campaignId opens one campaign in it. */}
          <Route element={<PublicShell />}>
            <Route path={ROUTES.HOME} element={<CalendarViewPage />} />
            <Route path={ROUTES.CAMPAIGN} element={<CalendarViewPage />} />
            <Route path={ROUTES.PRIVACY} element={<PrivacyPage />} />
            <Route path="*" element={<NotFound />} />
          </Route>
          <Route path={ROUTES.CALENDAR} element={<Navigate to={ROUTES.HOME} replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  </QueryClientProvider>
);

export default App;
