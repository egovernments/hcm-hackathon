# Front door

One Keycloak sign-in, then a home page with only the tools this person may open. It also answers a proxy that asks, for each request, whether the person may use a tool that has no sign-in of its own.

- It listens on 127.0.0.1:8551. A proxy such as nginx stands in front of it. Our proxy's settings are not in this copy.
- Who may open what comes from `../access/policy.yaml`. A tool in `home/links.json` names one action in `needs`.

| Key in links.json | Meaning |
|---|---|
| `needs` | the policy action. Without it the tool is not on the signed-in page |
| `enter` | the tool has its own Keycloak sign-in; this path starts it |
| `gate` | it has none; the proxy asks the door about every request on this port |
| `tenants` | whose data it holds: a list, or `"separates"` for a tool that keeps tenants apart. Without it nobody gets in |
| `cookies` | the only cookies a tool behind the door receives |

If the door is down, the proxy answers 503 and nobody gets in.

```bash
PUBLIC_URL=http://127.0.0.1:8500 node server.mjs
node --test test/tools.test.mjs     # no service needed
node --test test/door.test.mjs      # needs Keycloak and the proxy
```
