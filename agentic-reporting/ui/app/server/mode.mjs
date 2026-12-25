/** With SIGN_IN=token there are no demo people anywhere in this app: only a sign-in with Keycloak counts. */
export const MODE = process.env.SIGN_IN ?? "both", NO_DEMO = MODE === "token";
