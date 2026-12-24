/**
 * An error answer from the FieldWatch API. `status` is the HTTP code, `code`
 * the engine's error code (Errors[0].code), `fields` its params: the fields
 * that are empty or wrong, such as "context.finding" or "workflow.comments".
 */
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message || `Request failed (${status})`);
    this.name = "ApiError";
    this.status = status;
    this.code = body?.code || null;
    this.fields = body?.fields || [];
    this.body = body || null;
  }
}

/** The engine no longer knows the user: the token expired or the engine restarted. The two codes are its newer and older calls'. */
export const signInOver = (error) => error instanceof ApiError && error.status === 401 && ["InvalidAccessTokenException", "SIGN_IN"].includes(error.code);
export const isStatus = (error, status) => error instanceof ApiError && error.status === status;

/**
 * True when the error has one of these codes. Decide by code, not by HTTP
 * status: HCM services answer most errors with 400.
 */
export const isCode = (error, ...codes) => error instanceof ApiError && codes.includes(error.code);

/** The flag changed under the user: reload it and keep what they typed. */
export const CHANGED_CODES = ["MISMATCHED_ROW_VERSION", "NOT_ESCALATED", "NOT_AUTHORIZED", "FINAL", "MOVE_NOT_ALLOWED"];

/** Codes whose params name the fields to mark in a form. */
export const FIELD_CODES = ["MISSING_FIELD", "INVALID_ENTITY"];

/** "context.finding" or "workflow.comments" to "finding" or "comments": the name of the form field. */
export const fieldName = (param) => String(param).replace(/^(?:Flag\.)?(?:context|workflow)\./, "");

/**
 * The engine does not have this path, so the call is not built yet. Spring
 * answers 404 without a `code`; the engine's own handler answers 404 with
 * INVALID. (A missing flag is NON_EXISTENT_ENTITY.)
 */
export const notBuilt = (error) => error instanceof ApiError && error.status === 404 && (!error.code || error.code === "INVALID");
