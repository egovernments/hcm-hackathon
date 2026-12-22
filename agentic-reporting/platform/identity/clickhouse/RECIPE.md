# A Keycloak person in ClickHouse

Tested on ClickHouse 25.8.33.6 with `node clickhouse/prove.mjs` (about 30 seconds, on a throwaway server), and with one read-only query on the real one at 8524.

## How it works

1. `platform/access` makes the user `hcm_<tenant>_<username>` and gives it two roles: what they may read, and which rows.
2. The person signs in to a tool and gets a Keycloak token meant for `clickhouse`.
3. The tool sends that user name, with **the token as the password**.
4. ClickHouse asks `authenticator.mjs`: is this a good token, and is it this user's? Yes lets them in.

```sql
CREATE USER hcm_hcmdemo_analyst IDENTIFIED WITH http SERVER 'keycloak_token' SCHEME 'Basic' SETTINGS readonly = 2 CONST;
GRANT hcm_hcmdemo_analyst, hcm_hcmdemo_at_zemebodor TO hcm_hcmdemo_analyst;
```

```xml
<http_authentication_servers><keycloak_token>
  <uri>http://signin:8080/</uri><max_tries>1</max_tries>
  <connection_timeout_ms>1000</connection_timeout_ms><receive_timeout_ms>3000</receive_timeout_ms><send_timeout_ms>1000</send_timeout_ms>
</keycloak_token></http_authentication_servers>
```

Run the checker with [`compose.example.yaml`](compose.example.yaml). **It must be a container on ClickHouse's network:** this machine's firewall stops containers from reaching programs on the host.

## What we saw

- Somebody else's token, a forged token and an empty password are refused. So is a good token whose user hasn't been made.
- **A person with a role but no row rule sees every tenant's rows.** ClickHouse shows everything to anyone no rule applies to. Every table needs one rule for all: `CREATE ROW POLICY closed ON t USING 0 TO ALL`. The access compiler makes these; a new table without one is open.
- Over HTTP each query asks the checker again, so access ends with the token. The native protocol is checked once per connection, so an open connection outlives the token. Offer HTTP only.
- When the checker is down, nobody gets in.
- The token isn't written to the query log.
- The checker could send settings, such as an area, but the person can overwrite them. Never build row rules on them. Its answer body stays empty.

## Trade-offs

| | Token as password | Short-lived user and password |
|---|---|---|
| Who holds a secret | Nobody new | Whoever makes the users needs an administrator account at all times |
| Ends | With the token, 10 minutes | At `VALID UNTIL`; an open connection may live longer |
| Role or area changed in Keycloak | After the next `./access apply`. The checker proves who someone is, not their roles | Same, or fresh each time if made on demand |
| Account closed in Keycloak | Within 10 minutes | When the user expires |
| Works in | Tools that let us set the password for each query | Any tool |
| Main risk | The token crosses the network as a password, so real use needs https to ClickHouse | A password that can be copied and shared |

**Use the first.** Keep the second for a tool that can't do it. Superset uses neither: it has its own narrow account per tenant, and its own row rules.

**The gap to close:** roles in ClickHouse are a copy. If someone loses their role in Keycloak but keeps their account, ClickHouse doesn't notice until the next apply. The checker could also refuse a token whose roles no longer match the policy; the warehouse's version already asks the policy.
