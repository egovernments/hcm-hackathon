/**
 * The six checks behind the server test page. S5 and S6 write real records.
 */
import { SKIP_HEAD_NAME, TEST_HOUSEHOLD, sampleCapture, sampleSkip } from './sample-visit.js';
/** Analyse and confirm make several upstream calls each. */
const TIMEOUT_MS = 120_000;
const newVisitId = () => `srv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const record = (value) => typeof value === 'object' && value !== null ? value : {};
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
export class ServerChecks {
    deps;
    analysed = null;
    /** Kept until the skip succeeds, so pressing again cannot file a second house. */
    skipId = null;
    constructor(deps) {
        this.deps = deps;
    }
    /** S5 needs a passing S4. */
    get canConfirm() {
        return this.analysed !== null;
    }
    /** Never rejects. */
    async run(id) {
        try {
            return await this[id]();
        }
        catch (error) {
            return {
                pass: false,
                lines: ['The check itself broke.'],
                details: { error: String(error) },
            };
        }
    }
    async S1() {
        const answer = await this.call('/api/health');
        const dependencies = Object.entries(record(answer.body['dependencies'])).map(([name, value]) => ({ name, status: String(record(value)['status']) }));
        const pass = answer.status === 200 &&
            dependencies.length > 0 &&
            dependencies.every((d) => d.status === 'ok');
        return this.outcome(pass, dependencies.length ? dependencies.map((d) => `${d.name}: ${d.status}`) : [failure(answer)], answer);
    }
    async S2() {
        const gps = await this.deps.getGps();
        if (!gps) {
            return {
                pass: false,
                lines: ['No GPS. Allow location for this page, step into the open and try again.'],
                details: { gps: null },
            };
        }
        const answer = await this.call('/api/duplicate/check', gps);
        const spoken = String(answer.body['spoken'] ?? '');
        // "Couldn't check" still says go ahead, but it is not a working check.
        const pass = answer.status === 200 && spoken !== '' && !spoken.startsWith("Couldn't check");
        return this.outcome(pass, [
            spoken ? `Spoken: “${spoken}”` : failure(answer),
            `GPS accuracy ${Math.round(gps.accuracyM)} m. Took ${seconds(answer.ms)}.`,
        ], answer, { gps });
    }
    async S3() {
        const answer = await this.call('/api/duplicate/check', TEST_HOUSEHOLD);
        const spoken = String(answer.body['spoken'] ?? '');
        const pass = answer.status === 200 && answer.body['status'] === 'possible_match';
        return this.outcome(pass, [spoken ? `Spoken: “${spoken}”` : failure(answer), `Took ${seconds(answer.ms)}.`], answer);
    }
    async S4() {
        this.analysed = null;
        const capture = sampleCapture(newVisitId());
        const answer = await this.call('/api/visit/analyse', capture);
        const scenario = record(answer.body['scenario'])['id'];
        const allClear = answer.body['allClear'] === true;
        const pass = answer.status === 200 && scenario === 'normal_delivery' && allClear;
        if (pass)
            this.analysed = { capture, result: answer.body };
        const lines = [`Took ${seconds(answer.ms)}.`];
        if (answer.status === 200) {
            lines.push(`Scenario: ${String(scenario)}. All clear: ${allClear ? 'yes' : 'no'}.`);
            const summary = answer.body['summarySpoken'];
            if (typeof summary === 'string')
                lines.push(`Spoken: “${summary}”`);
        }
        else {
            lines.push(failure(answer));
        }
        return { ...this.outcome(pass, lines, answer), transcript: capture.transcript };
    }
    async S5() {
        if (!this.analysed) {
            return { pass: false, lines: ['Run S4 first and get a PASS.'], details: {} };
        }
        const { capture, result } = this.analysed;
        const answer = await this.call('/api/visit/confirm', { capture, result });
        const household = record(answer.body['household']);
        const pass = answer.status === 200 && typeof household['id'] === 'string';
        const lines = pass ? householdLines(household) : [failure(answer)];
        if (pass && answer.body['dastakRecordSaved'] === false) {
            lines.push('Saved to HCM, but not to Dastak’s own record.');
        }
        lines.push(`Took ${seconds(answer.ms)}.`);
        return {
            ...this.outcome(pass, lines, answer, { visitId: capture.visitId }),
            transcript: capture.transcript,
        };
    }
    async S6() {
        this.skipId ??= newVisitId();
        const skip = sampleSkip(this.skipId);
        const answer = await this.call('/api/visit/skip', skip);
        const household = record(answer.body['household']);
        const pass = answer.status === 200 && typeof household['id'] === 'string';
        if (pass)
            this.skipId = null;
        const lines = pass
            ? [`Head of household: ${SKIP_HEAD_NAME}`, ...householdLines(household)]
            : [failure(answer)];
        lines.push(`Took ${seconds(answer.ms)}.`);
        return this.outcome(pass, lines, answer, { visitId: skip.visitId });
    }
    outcome(pass, lines, answer, extra = {}) {
        return {
            pass,
            lines,
            details: { ...extra, httpStatus: answer.status, ms: answer.ms, response: answer.body },
        };
    }
    async call(path, body) {
        const from = Date.now();
        try {
            const response = await this.deps.fetch(path, {
                cache: 'no-store',
                signal: AbortSignal.timeout(TIMEOUT_MS),
                ...(body
                    ? {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(body),
                    }
                    : {}),
            });
            const parsed = await response.json().catch(() => null);
            return { status: response.status, body: record(parsed), ms: Date.now() - from };
        }
        catch {
            return { status: 0, body: {}, ms: Date.now() - from };
        }
    }
}
function householdLines(household) {
    const reference = household['clientReferenceId'];
    return [
        `Household ID: ${String(household['id'])}`,
        ...(typeof reference === 'string' ? [`Reference: ${reference}`] : []),
    ];
}
function failure(answer) {
    if (!answer.status)
        return 'No answer from the server.';
    const said = answer.body['spoken'] ?? answer.body['error'];
    return `The server answered ${answer.status}${said ? `: ${String(said)}` : '.'}`;
}
