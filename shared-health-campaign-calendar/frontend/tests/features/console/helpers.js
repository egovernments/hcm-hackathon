import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { todayDay } from "../../../src/features/calendar-view/dates";

/** A campaign as the calendar view maps it, starting `from` days after today and lasting `days` days. */
export const mine = (over = {}) => {
  const today = todayDay();
  const { from = 5, days = 4, ...rest } = over;
  return {
    id: "c1",
    code: "CMP-1",
    name: "Polio round 1",
    countryKey: "mozambique",
    disease: "polio",
    intervention: "Polio vaccination",
    organisation: "Helping Hands",
    source: "paper",
    sourceSystem: "MANUAL",
    stage: "planned",
    rounds: [{ s: today + from, e: today + from + days - 1 }],
    areas: [],
    areaCount: 3,
    campaignNumber: null,
    planUrl: null,
    ...rest,
  };
};

/** A raw CalendarCampaign as the service's search returns it. */
export const raw = (over = {}) => ({
  id: "r1",
  campaignName: "Polio round 1",
  campaignType: "POLIO",
  campaignTypeName: "Polio vaccination",
  organisationName: "Helping Hands",
  sourceSystem: "MANUAL",
  status: "PLANNED",
  stage: "PLANNED",
  country: "mozambique",
  startDate: Date.UTC(2027, 1, 3, 12),
  endDate: Date.UTC(2027, 1, 6, 12),
  ...over,
});

export const ME = { id: "u1", email: "someone@example.org", name: "Amina Okafor", organisation: "Helping Hands" };

/** Shows where the router is, for assertions on navigation. */
export const Where = () => {
  const location = useLocation();
  return <p data-testid="where">{location.pathname}</p>;
};

/**
 * Renders `element` at `path` inside a router and a fresh query client. With `context`, the page sits under a
 * layout route that gives it that outlet context, as the console shell does.
 */
export const renderAt = (element, { path = "/", route = path, hash = "", context, state, client } = {}) => {
  const queryClient = client || new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Layout = () => <Outlet context={context} />;
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[{ pathname: route, hash, state }]}>
        <Routes>
          {context ? (
            <Route element={<Layout />}>
              <Route path={path} element={element} />
            </Route>
          ) : (
            <Route path={path} element={element} />
          )}
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...utils, queryClient };
};
