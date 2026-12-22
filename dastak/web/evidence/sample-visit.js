/**
 * The made-up records the server test page sends. The capture is the H1 brain
 * fixture (server/brain/fixtures); a test keeps the two the same.
 */
export const TEST_HOUSEHOLD = { lat: 12.933, lng: 77.6245, accuracyM: 5 };
export const SKIP_HEAD_NAME = 'Test Fernandes';
const H1 = {
    workerId: 'worker-kb-01',
    gps: { lat: 12.9352, lng: 77.6245, accuracyM: 8 },
    round: 1,
    transcript: 'Worker: Namaste, I am here for the malaria prevention campaign, we are giving the SPAQ medicine to small children. Who lives here? Family: This is Suresh, I am the head. My wife Lakshmi, and our son Arjun. He is 18 months. Worker: This is Koramangala fourth cross, no? Family: Yes. Worker: Is Arjun well today? Any fever? Family: No, he is fine. Worker: Good. For 18 months he gets the SPAQ 2 pack. Lakshmi ji, please give him the first tablet now, I will watch. Good, he has swallowed it. These two tablets are for day two and day three, you give them at home, morning time. Family: Okay. Worker: And remember, this medicine prevents malaria but not one hundred percent, so if he gets any fever take him for a check. Do not share the medicine with anyone. Keep the empty blister pack, we will check it next visit. If he vomits within thirty minutes of the tablet, let him rest ten minutes and give the dose again. We come again around the twentieth of next month. Family: Fine, thank you.',
};
/** Stamped now, under a new id, so each run files a new household. */
export function sampleCapture(visitId, now = new Date()) {
    return {
        visitId,
        workerId: H1.workerId,
        startedAt: new Date(now.getTime() - 6 * 60_000).toISOString(),
        endedAt: now.toISOString(),
        gps: { ...H1.gps },
        doorwayFrame: '',
        frames: [],
        transcript: H1.transcript,
        round: H1.round,
    };
}
export function sampleSkip(visitId) {
    return {
        visitId,
        lat: H1.gps.lat,
        lng: H1.gps.lng,
        doorwayFrame: '',
        reason: 'closed',
        spokenReason: 'sample skip from the server test page',
        headName: SKIP_HEAD_NAME,
        hcmOutcome: 'closed',
    };
}
