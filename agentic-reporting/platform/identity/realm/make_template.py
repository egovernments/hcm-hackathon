"""Writes realm.template.json: one DIGIT 3 style realm (realm = tenant = code), with our roles, claims and clients.

The template is the file to read and import from; this script only spares us repeating the same mapper for ten clients.
Placeholders are filled per tenant by ../identity: {{TENANT}}, {{LABEL}}, {{SECRET:<client>}}, and {{…_URL}} for where a tool is reached. People are added there too.
"""
import json
from pathlib import Path

# client: (what, redirect URIs, audiences besides itself: the services it may call with the person's token)
APPS = {
    "superset":       ("Superset", ["{{SUPERSET_URL}}/oauth-authorized/{{TENANT}}"], ["bridge", "storage"]),
    "app":            ("Main app and the console", ["{{APP_URL}}/auth/callback", "{{CONSOLE_URL}}/auth/callback"], ["share", "bridge", "storage", "writer"]),
    "share":          ("Share service", ["{{SHARE_URL}}/auth/callback"], ["bridge", "storage", "writer"]),
    "bridge":         ("Report bridge", ["{{BRIDGE_URL}}/auth/callback"], ["storage"]),
    "storage":        ("SeaweedFS: S3 and its screen", ["{{S3_ADMIN_URL}}/auth/callback", "{{FILES_URL}}/auth/callback"], []),
    "sql":            ("Browser SQL tool", ["{{SQL_URL}}/auth/callback"], ["clickhouse"]),
    "access-console": ("Access policy console", ["{{ACCESS_URL}}/auth/callback"], []),
    "writer":         ("Report writer", ["{{WRITER_URL}}/auth/callback"], ["bridge", "storage"]),
    "home":           ("Front door and home page", ["{{HOME_URL}}/auth/callback"], []),  # its token opens nothing else: each tool gets its own
}
ROLES = {
    "national": "National programme manager", "state": "State programme manager", "district": "District data officer",
    "supervisor": "Field supervisor", "partner": "Partner", "analyst": "Data analyst", "admin": "Manages people and access; sees no campaign data",
    "minister": "Test only: a role the access policy does not know",
}


def mapper(name, kind, **config):
    return {"name": name, "protocol": "openid-connect", "protocolMapper": kind, "consentRequired": False, "config": config}


def claim(name, claim_name, kind="oidc-usermodel-attribute-mapper", type_="String", **more):
    return mapper(name, kind, **{"claim.name": claim_name, "jsonType.label": type_, "access.token.claim": "true", "id.token.claim": "true", "userinfo.token.claim": "true", "introspection.token.claim": "true", **more})


def prop(name, claim_name, attr, type_="String"):
    return claim(name, claim_name, "oidc-usermodel-property-mapper" if attr == "emailVerified" else "oidc-usermodel-attribute-mapper", type_, **{"user.attribute": attr})


def audience(client):
    return mapper(f"audience {client}", "oidc-audience-mapper", **{"included.client.audience": client, "access.token.claim": "true", "id.token.claim": "false", "introspection.token.claim": "true"})


def scope(name, mappers, in_token=False):
    return {"name": name, "protocol": "openid-connect", "attributes": {"include.in.token.scope": str(in_token).lower(), "display.on.consent.screen": "false"}, "protocolMappers": mappers}


EXACT_LOGOUT = ("{{CONSOLE_URL}}/", "{{HOME_URL}}/")  # the HCM console prototype and the front door come back to one page after signing out
SCOPES = [
    scope("basic", [claim("sub", "sub", "oidc-sub-mapper"), claim("auth_time", "auth_time", "oidc-usersessionmodel-note-mapper", "long", **{"user.session.note": "AUTH_TIME"})]),
    scope("profile", [prop("username", "preferred_username", "username"), prop("given name", "given_name", "firstName"), prop("family name", "family_name", "lastName"),
                      mapper("full name", "oidc-full-name-mapper", **{"id.token.claim": "true", "access.token.claim": "true", "userinfo.token.claim": "true"})], True),
    scope("email", [prop("email", "email", "email"), prop("email verified", "email_verified", "emailVerified", "boolean")], True),
    # realm_access.roles is what DIGIT 3's gateway and services read. `roles` repeats it at the top level: SeaweedFS can only map top-level claims.
    scope("roles", [claim("realm roles", "realm_access.roles", "oidc-usermodel-realm-role-mapper", multivalued="true"), claim("realm roles, top level", "roles", "oidc-usermodel-realm-role-mapper", multivalued="true")]),
    # Ours. `tenant` is fixed per realm, so nobody can hold another tenant's value.
    scope("hcm", [claim("tenant", "tenant", "oidc-hardcoded-claim-mapper", **{"claim.value": "{{TENANT}}"}),
                  claim("areas", "areas", multivalued="true", **{"user.attribute": "areas"}),
                  claim("campaigns", "campaigns", multivalued="true", **{"user.attribute": "campaigns"})]),
]
DEFAULT = [s["name"] for s in SCOPES]
# Keycloak's own scope of this name, as the master realm has it: the admin API refuses a token without its audience. Only `share` may ask for it.
ADMIN_API = "kc-admin-api"
SCOPES.append(scope(ADMIN_API, [mapper("admin-api-audience", "oidc-admin-api-audience-mapper", **{"access.token.claim": "true", "introspection.token.claim": "true", "lightweight.claim": "true"})], True))


def client(cid, name, redirects=(), audiences=(), **more):
    return {"clientId": cid, "name": name, "protocol": "openid-connect", "enabled": True, "publicClient": False, "secret": f"{{{{SECRET:{cid}}}}}",
            "standardFlowEnabled": bool(redirects), "implicitFlowEnabled": False, "directAccessGrantsEnabled": False, "serviceAccountsEnabled": False,
            "fullScopeAllowed": True, "redirectUris": list(redirects), "webOrigins": [], "defaultClientScopes": DEFAULT, "optionalClientScopes": [],
            "attributes": {"pkce.code.challenge.method": "S256", "post.logout.redirect.uris": "##".join(sorted({r.split("/")[0] + ("/" if r.startswith(EXACT_LOGOUT) else "/*") for r in redirects})),
                           "access.token.signed.response.alg": "RS256", "id.token.signed.response.alg": "RS256"},
            "protocolMappers": [audience(a) for a in [cid, *audiences]], **more}


clients = [client(cid, name, uris, auds) for cid, (name, uris, auds) in APPS.items()]
# Before each scheduled run, the share service looks up what people may do now, with its own account (view-users, in its own realm only).
# Without "full scope", even an administrator's token taken through `share` can carry no admin role beyond view-users.
share = next(c for c in clients if c["clientId"] == "share")
share.update(serviceAccountsEnabled=True, fullScopeAllowed=False, optionalClientScopes=[ADMIN_API])
# No screen of its own. People get a ClickHouse token on the command line with the device flow (clickhouse/token.py).
ch = client("clickhouse", "ClickHouse")
ch["attributes"]["oauth2.device.authorization.grant.enabled"] = "true"
clients.append(ch)
# For automated tests only: signs in with a password and may call everything. The renderer leaves it out unless ALLOW_TEST_CLIENT=yes.
clients.append(client("tests", "Automated tests (demo only)", audiences=[*(a for a in APPS if a != "home"), "clickhouse"], directAccessGrantsEnabled=True))


def attribute(name, label, edit, multivalued=False, **more):
    return {"name": name, "displayName": label, "permissions": {"view": ["admin", "user"], "edit": edit}, "multivalued": multivalued, **more}


# areas and campaigns decide what a person may see, so only an administrator may change them.
PROFILE = {"attributes": [
    attribute("username", "${username}", ["admin"], validations={"length": {"min": 3, "max": 64}}),
    attribute("email", "${email}", ["admin"], validations={"email": {}, "length": {"max": 255}}),
    attribute("firstName", "${firstName}", ["admin"], validations={"length": {"max": 255}}),
    attribute("lastName", "${lastName}", ["admin"], validations={"length": {"max": 255}}),
    attribute("areas", "Areas, such as Zemebodor/Belepim, or * for everywhere", ["admin"], True, validations={"length": {"max": 255}}),
    attribute("campaigns", "Campaigns, or * for all", ["admin"], True, validations={"length": {"max": 255}}),
], "groups": []}

realm = {
    "realm": "{{TENANT}}", "displayName": "{{LABEL}}", "loginTheme": "digit", "enabled": True,
    "sslRequired": "none",  # plain http on the private network; must become "external" with https
    "registrationAllowed": False, "resetPasswordAllowed": False, "editUsernameAllowed": False, "loginWithEmailAllowed": True, "duplicateEmailsAllowed": False,
    "bruteForceProtected": True, "failureFactor": 5, "maxFailureWaitSeconds": 900, "waitIncrementSeconds": 60, "passwordPolicy": "length(12) and notUsername and notEmail",
    "defaultSignatureAlgorithm": "RS256",
    "accessTokenLifespan": 600,       # the access policy refuses tokens older than 10 minutes
    "ssoSessionIdleTimeout": 28800, "ssoSessionMaxLifespan": 36000,
    "revokeRefreshToken": False, "organizationsEnabled": False,
    "eventsEnabled": True, "eventsExpiration": 2592000, "adminEventsEnabled": True, "adminEventsDetailsEnabled": True,
    "roles": {"realm": [{"name": r, "description": d} for r, d in ROLES.items()]},
    # A group per job carries the role. Area stays on the person: a group's attributes would be inherited, and could widen someone's area.
    "groups": [{"name": r, "realmRoles": [r], **({"clientRoles": {"realm-management": ["manage-users", "view-users", "query-users", "query-groups"]}} if r == "admin" else {})} for r in ROLES],
    "clientScopes": SCOPES, "defaultDefaultClientScopes": DEFAULT,
    "clients": clients,
    "scopeMappings": [{"client": "share", "roles": list(ROLES)}],
    "clientScopeMappings": {"realm-management": [{"clientScope": ADMIN_API, "roles": ["view-users"]}]},
    "users": [{"username": "service-account-share", "enabled": True, "serviceAccountClientId": "share", "clientRoles": {"realm-management": ["view-users"]}}],
    "components": {"org.keycloak.userprofile.UserProfileProvider": [{"providerId": "declarative-user-profile", "config": {"kc.user.profile.config": [json.dumps(PROFILE)]}}]},
}
Path(__file__).with_name("realm.template.json").write_text(json.dumps(realm, indent=2, ensure_ascii=False) + "\n")
