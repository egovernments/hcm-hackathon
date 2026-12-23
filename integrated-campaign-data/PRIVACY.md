# Privacy and security note: integrated campaigns

**In this repository.** No real people. Campaigns come from the hackathon's synthetic database, families and
workers are made up, and no credentials are committed. CI scans every commit of the branch for secrets.

**In project-factory.** The merge reads campaign settings only: rules, products, dates and boundaries. It never
reads beneficiary data. Log lines name campaign numbers and counts, not people. Source campaigns are looked up in
the tenant of the request, so a campaign of another tenant is reported as not found.

**In the field app.** The `interventions` list holds settings, no personal data. It is kept on the device per
project, in the app's preferences. Families, registrations and deliveries use the app's existing database and sync; a delivery adds
only the intervention code, name, round and the id of the person or household it was for.

**In the demo web app.** Everything lives in the memory of the local server and is gone when it stops. The
sign-in token is kept in the browser tab's session storage. Point it only at a test environment.

**Known limits.** project-factory has older dependencies with published advisories; CI lists them on every run
and fails on critical ones. Access to campaigns follows the platform's existing role checks; this work adds none.
