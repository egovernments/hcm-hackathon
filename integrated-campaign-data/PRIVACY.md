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

## Boundary crosswalk

**What it reads.** Boundary trees and projects from HCM, with the caller's own sign-in on every request; HCM
decides who may see them. Its records mode is off unless a setting turns it on. When on, it also reads a read-only
database, with one query: a count of address records (the addresses of delivery tasks, of individuals and of
households, or of households only when asked) per boundary code per coordinate rounded to about 110 m, for a named
set of boundary codes. It reads no rows, names, ids or exact coordinates, and it never writes.

**Aggregates only.** A boundary code's count in a map cell (an H3 cell, about 1 km across) is dropped when it is
below a minimum, 5 by default (`RECORDS_MIN_COUNT`), so one household or person is never shown alone. The minimum is applied
before any sum, so every figure returned is a sum of counts that were each at or above it. Counts of a campaign's
own delivery tasks, where the caller chooses the projects and the dates, are also rounded down to a multiple of
the minimum, so subtracting two answers cannot give a count below the minimum. Before any records query the
service makes one household search with the caller's own sign-in; if HCM refuses it, no counts are returned.

**Nothing stored.** No database and no files of its own. Trees and record counts are held in memory for a limited
time (15 minutes by default) and are gone when the service stops. Projects are not kept at all. The service has no
login of its own to HCM; the database connection is given in the environment and is never logged, and neither are
sign-in tokens, boundary codes from queries, the addresses it calls or HCM's error text.

**Signing in on its page.** The service has a page, and a person can sign in to it with their HCM username and
password. Where the HCM gateway does not accept the page's origin, the password is sent to this service, which
passes it straight to HCM's own sign-in and returns the token with the person's name, roles and tenant. The
username and password are used for that one request and are not stored or logged; the token is held only in the
open page's memory and is gone when the page is reloaded. This pass-through is off unless a setting turns it on,
and attempts are limited. The better arrangement, where it is available, is for the browser to sign in to HCM
directly so that no password reaches this service.

**In this repository.** The seed dataset in `boundary-crosswalk/seed/` is made up: places, projects, record counts
and coordinates (which are in the sea). Nothing from a real environment is committed.

**Known limits.** For a tenant whose data is an imported copy that HCM does not serve, the tree is read from the
database and the caller is checked against one home tenant named in settings, not against the copied tenant.
Counts of address records cover everything filed under a boundary code, not one campaign or date; only task counts
are tied to a campaign and its dates. An exact count of address records and a rounded count of tasks for the same
place can be put side by side, which shows a range for the other records there, not a count. Five wrong
passwords for one username lock that username out of the page's sign-in for five minutes, whoever typed them. A change between
two answers about tasks can still show that something was filed in a cell in that period, though not how much;
the fix is to count tasks in fixed periods and accept only date windows aligned to them, which is not built.
