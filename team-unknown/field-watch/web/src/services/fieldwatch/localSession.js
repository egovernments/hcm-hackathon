// The demo sign-in while the engine has none. The engine has one shared
// access token (added by the dev proxy, never by this code) and records
// every step as demo-supervisor. So the person chosen here only labels this
// browser tab: the engine still shows every area and lets everyone act.
// Nothing is sent anywhere; the choice is kept in sessionStorage.

const KEY = "fw_local_session";
const TZ = import.meta.env.VITE_CAMPAIGN_TIMEZONE || "Asia/Kolkata";
const AREAS_LABEL = "Every area (the engine has no access by area yet)";

const USERS = [
  { user_id: "sup-aisha", display_name: "Aisha Bello", role: "FIELD_SUPERVISOR", level: 1, permissions: { replay: true, edit_rules: false } },
  { user_id: "sup-ravi", display_name: "Ravi Teja", role: "FIELD_SUPERVISOR", level: 1, permissions: { replay: true, edit_rules: false } },
  { user_id: "dist-meera", display_name: "Meera Nair", role: "DISTRICT_SUPERVISOR", level: 2, permissions: { replay: true, edit_rules: true } },
  { user_id: "cm-samuel", display_name: "Samuel Mensah", role: "CAMPAIGN_MANAGER", level: 3, permissions: { replay: true, edit_rules: true } },
];

const toMe = (u) => ({
  ...u,
  permissions: { ...u.permissions },
  areas: [],
  all_areas: true,
  local_session: true,
  campaign: { id: null, name: "Campaign data from the FieldWatch engine", day: null, tz: TZ, synthetic: false },
});

const find = (id) => USERS.find((u) => u.user_id === id);

export const demoUsers = async () => USERS.map((u) => ({ ...u, areas_label: AREAS_LABEL }));

export async function login(userId) {
  const user = find(userId);
  if (!user) throw new Error("Choose one of the demo users.");
  sessionStorage.setItem(KEY, user.user_id);
  return toMe(user);
}

export async function logout() {
  sessionStorage.removeItem(KEY);
  return null;
}

export async function me() {
  const user = find(sessionStorage.getItem(KEY));
  return user ? toMe(user) : null;
}
