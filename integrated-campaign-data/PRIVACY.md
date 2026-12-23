# Privacy and security note: integrated campaigns

**In this repository.** No real people. Campaigns come from the hackathon's synthetic database, families and
workers are made up, and no credentials are committed. CI scans every commit of the branch for secrets.

**In project-factory.** The merge reads campaign settings only: rules, products, dates and boundaries. It never
reads beneficiary data. Log lines name campaign numbers and counts, not people. A merge is refused
unless its tenant is the signed-in user's, and source campaigns are looked up in that tenant only.

**In the field app.** The `interventions` list holds settings, no personal data. It is kept on the device per
project, in the app's preferences. Families, registrations and deliveries use the app's existing database and sync; a delivery adds
the intervention's code, name and round, the id and type of who it was for, the dose and delivery strategy, and
the boundary code.

**In the demo web app.** By default everything lives in the memory of the local server and is gone when it stops.
With `DIGIT_HOST` set, records are saved in that environment, so point it only at a test one. The sign-in token
and the user's profile are kept in the browser tab's session storage; signing out clears them there, but does not
end the token on the server.

**Known limits.** project-factory has older dependencies with published advisories (44 high, none critical, when this
was written). They were there before this work. CI lists them on every run and fails on critical ones. Access to campaigns follows the platform's existing role checks; this work adds none.
