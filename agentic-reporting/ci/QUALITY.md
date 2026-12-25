# Code quality

Three rules. The automatic checks hold us to them.

## 1. It is finished when the checks are green

A change counts as finished when lint, build and tests have passed on GitHub. If a run is red, putting that right comes before anything else. No test is skipped, and no limit is raised, to get it green.

## 2. A fix brings a test

Each corrected fault gets a test that would have caught it, in the same commit. We take the correction out once and see the test fail.

- The check asks each new commit of type `fix` for a test file that it adds or changes.
- If a test isn't possible, the message has a line `No test:` with the reason.
- The check can't see whether the test is about the fault. The author and whoever reads the change must look at that.

## 3. Files stay short

A file of code has at most 400 lines. Files that were longer when this rule began stand in `longer-files.json`, with their length. They can only get shorter.

We finished some work before this rule began, and it isn't public yet. When a piece of it comes, on or soon after 23 December 2026, its files get the length they have then, once. After that no number goes up.

- **What counts:** lines that aren't empty, comments too. A long line counts once for every 120 characters it begins. Many of our lines are very long, and joining lines shouldn't make a file look shorter.
- **What doesn't:** data, texts, lock files, and what our tools write.
- **When a listed file gets shorter,** `node ci/length.mjs --write` lowers its number. The command never raises one and never adds a file. That update is made by hand, and its commit says why.
- **Not a reason to split:** we don't cut a file in two just for the number. We take out a part when it has a job of its own.

Why 400: most of our files are far below it. In a longer one it is hard to see what a change touches.

## Where the checks stand

Rule 1: the workflow, described in [README.md](README.md). Rule 2: `commits.mjs`. Rule 3: `length.mjs`, called by `lint.sh`. Both have tests in `test/`.
