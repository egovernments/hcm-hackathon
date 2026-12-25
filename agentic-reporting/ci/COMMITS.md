# Commit messages

Somebody who has never seen the code should understand from the message what is different now and why. One change per commit.

```
type(part): what is different now, in plain words (#issue)

Why: what was wrong or missing, in one or two sentences.
What changes: one to four short points, only if the subject isn't enough.
Known gap: what stays open. Leave it out if nothing does.
Checks: what was run on this state, with its result. Not checked: what wasn't.

Refs #issue
```

- **Type:** `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `ci` or `chore`. **Part:** the piece of the folder, such as `app`, `share`, `access` or `writer`.
- **Subject:** at most 72 characters, present tense, no full stop. Say what a person notices, not which file changed.
- **Checks:** only what really ran. If the tests ran on a later commit of the same push, say so.
- **Issue:** `Closes` only when it is really done. Without an issue, a line `No issue:` with the reason.
- **A fix brings a test** that would have caught the fault, in the same commit. If that isn't possible, a line `No test:` with the reason. Why: [QUALITY.md](QUALITY.md).
- **Nothing private:** no addresses of machines, no email addresses, no paths of home folders, no names of people.

## Example

```
fix(start): name the service that needs a port already in use (#12)

Why: start.sh said only which port was taken, so people had to look up what to stop.
What changes: one port per line, with the name of its service.
No test: it only changes what the script prints.
Known gap: it finds out only that a port is taken, not by which program.
Checks: tried with free ports and with one that was taken. Not checked: macOS.

Refs #12
```

The number 12 is made up here.

## The check

`node ci/commits.mjs` checks the commits that aren't on GitHub yet. The workflow does the same for the new commits of each push: form and length of the subject, `Why`, `Checks`, the issue, a test with each fix, and nothing private. It can't tell whether a message is true or easy to read; the author has to do that. Commits from before this page stay as they are.
