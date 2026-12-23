/** An error answer from the FieldWatch API: `status` is the HTTP code, `body` the JSON error. */
export class ApiError extends Error {
  constructor(status, body) {
    const error = body?.Errors?.[0] || body; // the calls under /fieldwatch answer { Errors: [{ code, message, params }] }
    super(error?.message || `Request failed (${status})`);
    this.name = "ApiError";
    this.status = status;
    this.code = error?.code || null;
    this.fields = error?.fields || error?.params || [];
    this.body = body || null;
  }
}

export const isStatus = (error, status) => error instanceof ApiError && error.status === status;

/**
 * A 404 without a `code`: Spring's answer for a path the engine does not
 * have, so the call is not built yet. (A missing flag is 404 NOT_FOUND.)
 */
export const notBuilt = (error) => error instanceof ApiError && error.status === 404 && !error.code;
