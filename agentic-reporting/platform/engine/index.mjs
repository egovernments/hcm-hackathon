// The engine: `node index.mjs`. Settings: CONTRACT.md 12.29. ENGINE_RULES, ENGINE_THINK and the like are read by their own parts.
import { start } from "./core/engine.mjs";

const { env } = process;
let engine = null;
// The service starts it again; the code says on purpose. People stay signed in, and nothing is lost: it is the same as any other restart.
const again = async () => { await engine?.stop(); process.exit(75); };
engine = await start({
  host: env.ENGINE_HOST, port: env.ENGINE_PORT ? Number(env.ENGINE_PORT) : undefined, state: env.ENGINE_STATE, feedFile: env.ENGINE_FEED, scenario: env.ENGINE_SCENARIO,
  at: env.ENGINE_AT, speed: env.ENGINE_SPEED ? Number(env.ENGINE_SPEED) : undefined, pause: env.ENGINE_PAUSE_FOR_PEOPLE !== "off",
  signIn: env.SIGN_IN, signInUrl: env.ENGINE_SIGNIN_URL, signInPort: env.ENGINE_SIGNIN_PORT ? Number(env.ENGINE_SIGNIN_PORT) : undefined, publicHosts: env.ENGINE_PUBLIC_HOSTS?.split(",").filter(Boolean),
  onNewRules: env.ENGINE_RESTART === "on" ? again : null, // only where something starts it again
});
for (const s of ["SIGTERM", "SIGINT"]) process.once(s, async () => { await engine.stop(); process.exit(0); });
