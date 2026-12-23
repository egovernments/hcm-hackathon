---
name: verify-answer
description: Have a separate Claude check an answer or decision against the official brief and the code before the team relies on it.
argument-hint: "[the claim to check; default is my last answer]"
disable-model-invocation: true
---

Check this: $ARGUMENTS

If nothing is given above, check the main claims and recommendations in your last answer.

1. Write each claim as one plain sentence. Don't include your reasoning, how sure you are, or that you made the claim.
2. Start one new general-purpose agent (not a fork). Give it the claims and this brief:

   > Try to prove each claim wrong. Change no files and contact no outside service. Paths are from the repo root. Read `health-campaign-services/insights-engine/docs/brief/OFFICIAL_BRIEF.md` first, then the source column in `health-campaign-services/insights-engine/docs/HACKATHON_CONTEXT.md` section 7, then the code and files each claim touches: `health-campaign-services/insights-engine/` (including `mdms/`), and the field app under `health-campaign-field-worker-app/apps/`. Also consider parts not built yet: rule editing by the campaign manager, the feedback report, the API, push and Superset. `health-campaign-services/insights-engine/docs/brief/evaluation-not-the-brief.md` is not the brief. Don't treat our own notes as proof; go to the brief or the code. For each claim return: verdict (CORRECT, WRONG, PARTLY or CAN'T TELL), the exact quote or file:line that decides it, and what you did not check.

3. Open the evidence for every WRONG or PARTLY verdict yourself before accepting it.
4. Reply with a table: Claim, Verdict, Evidence. Then say what changes, and what nobody checked. If you were wrong, say so first.
5. Don't change any files until the user agrees.
