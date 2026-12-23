# Engineering Quality Standards

> **Purpose:** Build hackathon-ready software that is reliable, secure, maintainable, easy to read, reusable, and demonstrably developed throughout the event.
>
> **How to use:** Treat this document as project-level instructions. Follow it for every change. Prefer small, verified improvements over rushed, broad rewrites. Do not claim a check passed unless you actually ran it and inspected the result.

---

## 1. Definition of Done

A change is complete only when all applicable items are true:

- [ ] The implementation solves the stated requirement and handles expected edge cases.
- [ ] The code is readable, focused, and follows the project's existing conventions.
- [ ] Responsibilities are separated; functions, components, and modules have clear purposes.
- [ ] Shared logic is reused where that genuinely reduces duplication.
- [ ] Configuration and environment-specific values are not hardcoded.
- [ ] Relevant tests are added or updated, and pass locally.
- [ ] Formatting, linting, type-checking, and build checks pass where configured.
- [ ] No credentials, tokens, private keys, real personal data, or sensitive logs are committed.
- [ ] No generated build output, caches, temporary files, or unrelated changes are committed.
- [ ] The change is documented where a future developer would need context.
- [ ] Work is committed in a focused commit and delivered through a pull request (PR), if the repository workflow supports PRs.

If a check cannot be run, state why and what remains unverified. Never hide, disable, or weaken a check just to get a green result.

## 2. Code Quality — 20 points

### Required practices

1. **Tests alongside code**
   - Add or update tests in the same change as the implementation.
   - Cover normal behavior, important edge cases, and failure paths.
   - Prefer tests that verify observable behavior over tests coupled to private implementation details.
   - Keep tests deterministic; avoid depending on real external services or real user data.
   - Use mocks, fakes, fixtures, and synthetic data where appropriate.

2. **Linting and formatting**
   - Use the repository's existing formatter and linter.
   - If none exists, inspect the language and framework before recommending a minimal standard setup; do not introduce a large toolchain without need.
   - Run lint and formatting checks before committing.
   - Do not silence warnings broadly. If an exception is necessary, keep it narrow and explain why.

3. **Types and error handling**
   - Use the strongest practical type safety supported by the project.
   - Validate untrusted inputs at system boundaries.
   - Handle errors explicitly and provide useful, non-sensitive messages.
   - Avoid empty catch blocks, unexplained fallbacks, and unchecked type assertions.

4. **Maintainability**
   - Prefer clear names and straightforward control flow.
   - Keep functions and components small enough to understand in one sitting.
   - Remove dead code, unused imports, and commented-out implementations.
   - Avoid clever abstractions that make a simple feature harder to follow.

### Before marking complete

Run the relevant tests, linter, formatter check, type checker, and build. Report the exact commands and outcomes.

## 3. Builds and CI — 15 points

- Ensure the project builds from a clean, documented setup.
- Keep CI checks reproducible and aligned with local checks.
- CI should run relevant tests, linting, type checks, and build validation.
- Fix the root cause of failures; do not skip tests or make CI permissive merely to pass.
- Keep environment-specific configuration in environment variables or approved config files.
- Document required environment variables in an `.env.example` file using placeholder values only.
- Never put real secrets in `.env.example`, source code, test fixtures, screenshots, logs, or CI configuration.
- If CI is unavailable or cannot be configured during the event, document the equivalent local verification and the limitation.

## 4. Security and Privacy — 20 points

Security and privacy are release-blocking requirements.

### Secrets and configuration

- Never commit API keys, passwords, access tokens, private keys, certificates, or production connection strings.
- Read secrets from environment variables or an approved secret manager.
- Keep `.env` and other local secret files out of version control.
- Commit only safe templates such as `.env.example` with dummy values.
- If a secret is exposed, remove it from the code and history where feasible, rotate/revoke it immediately, and report the incident. Deleting the visible line alone does not make a leaked secret safe.

### Data protection

- Use synthetic or anonymized data for development, demos, screenshots, logs, tests, and seeded databases.
- Do not use real customer, employee, patient, or other personal data unless explicitly authorized and essential.
- Collect and retain only the data required for the feature.
- Do not log passwords, tokens, personal identifiers, private payloads, or sensitive request headers.
- Avoid exposing sensitive information in error messages, URLs, analytics, client-side bundles, or demo recordings.

### Secure implementation

- Validate and sanitize untrusted input at boundaries.
- Use parameterized queries or safe ORM APIs; never build SQL by concatenating untrusted input.
- Enforce authorization on the server for protected operations; hiding a UI control is not authorization.
- Apply least privilege to permissions, service accounts, and API scopes.
- Use secure defaults for authentication, sessions, CORS, cookies, and file uploads, following the framework's guidance.
- Do not invent or implement cryptography. Use well-maintained standard libraries.
- Review dependencies for known vulnerabilities and avoid unnecessary packages.
- Run available static analysis, dependency scanning, and secret scanning tools.
- Treat third-party content and external API responses as untrusted input.

### Security review checklist

- [ ] No committed credentials or secrets.
- [ ] Synthetic data only in repository fixtures and demo assets.
- [ ] No PII or sensitive data in logs, screenshots, or error responses.
- [ ] Inputs validated and authorization enforced server-side.
- [ ] Static analysis and dependency/secret scans run where available.
- [ ] Security exceptions documented with impact and mitigation.

## 5. Reusability and Architecture — 15 points

### Build on existing foundations

- First inspect the repository, architecture, existing components, APIs, and conventions.
- Reuse existing HCM/DIGIT capabilities, services, components, design systems, utilities, and established patterns where they fit.
- Do not duplicate a capability that already exists in the codebase or supported platform.
- Before integrating with HCM/DIGIT, verify the actual APIs, contracts, and project conventions. Do not guess endpoint names, schemas, or behavior.
- Prefer extension through documented interfaces and configuration over forking or copying existing functionality.

### DRY: Don't Repeat Yourself

- Extract repeated logic when the repetition represents the same business rule or behavior.
- Keep one authoritative source for shared rules, constants, validation, and transformations.
- Reuse existing helpers and components before creating new ones.
- Do not abstract two pieces of code merely because they look similar if they represent different concepts or are likely to change independently.
- Avoid premature generalization. A small amount of clear duplication is better than a generic framework with unnecessary complexity.
- When extracting shared code, give it a clear name, a narrow interface, and tests.

### Single Responsibility Principle (SRP)

- A function, component, class, or module should have one clear responsibility and one primary reason to change.
- Separate presentation, business rules, data access, validation, and integration concerns where appropriate.
- Keep UI components focused on rendering and user interaction; move complex business logic into appropriate services or domain functions.
- Keep API handlers/controllers focused on request orchestration, validation, authorization, and response mapping; avoid burying large business workflows inside them.
- Avoid “god” classes, giant components, multi-purpose utility files, and modules that know too much about unrelated features.

### Configuration, not hardcoding

- Put environment-specific values, feature flags, URLs, thresholds, and deployment settings in configuration.
- Keep business rules centralized and explicit; do not scatter magic numbers or strings.
- Use constants or enums for repeated domain values when that improves clarity.
- Validate required configuration at startup and fail clearly when it is missing.
- Never put secrets in ordinary configuration committed to source control.

### Reusable component guidelines

A reusable component or library should have:

- A clear, cohesive purpose.
- A small and understandable public API.
- Explicit inputs and outputs with appropriate types.
- Minimal hidden side effects.
- Sensible defaults and documented configuration.
- Tests for its public behavior.
- No unnecessary dependency on a specific screen, feature, or environment.

## 6. Readability and Developer Experience

Optimize code for the next developer who has to understand it.

- Choose descriptive names that explain intent, not just implementation.
- Prefer early returns and simple control flow over deeply nested conditionals.
- Keep nesting and function parameters to a reasonable minimum.
- Extract complex conditions into well-named functions or variables.
- Keep files cohesive; split files when they contain multiple unrelated responsibilities.
- Organize imports consistently and remove unused code.
- Add comments to explain **why** a non-obvious decision exists, not to narrate what each line does.
- Document public interfaces, important invariants, complex algorithms, and non-obvious integration behavior.
- Avoid abbreviations unless they are established domain terms.
- Keep formatting consistent with the repository.
- Make the happy path easy to see and error paths explicit.

### A useful code review question

> Could a developer unfamiliar with this change understand its purpose, inputs, outputs, and failure behavior without asking the author?

If not, improve the names, structure, tests, or documentation.

## 7. Commit Quality — 10 points

Use small, focused commits. A commit should represent one logical change.

Recommended format:

```text
<type>(<scope>): <short imperative description> [ISSUE-123]
```

Examples:

```text
feat(employee): add employee search filter [HCM-42]
fix(auth): validate expired access tokens [DIGIT-18]
test(profile): cover missing contact details [HCM-51]
refactor(shared): extract date formatting utility [DEV-27]
docs(setup): document local development steps
```

Suggested types: `feat`, `fix`, `test`, `refactor`, `docs`, `build`, `ci`, `chore`.

Rules:

- Keep each commit focused and reasonably small.
- Use imperative descriptions, such as “add”, “fix”, or “remove”.
- Reference an issue or task ID when one exists.
- Do not commit unrelated formatting or generated files with a feature change.
- Do not rewrite shared history or force-push unless the team workflow explicitly permits it.
- Never commit secrets, local environment files, build output, or temporary debugging artifacts.

## 8. Repository Hygiene and PR Workflow — 10 points

- Do all hackathon work on a feature branch, not directly on the protected/default branch.
- Deliver work through a PR whenever the repository supports it.
- Keep PRs focused, reviewable, and linked to the relevant issue/task.
- Include a clear PR description: problem, solution, design decisions, tests run, screenshots where useful, and known limitations.
- Request review and address feedback before merging, where time and team workflow allow.
- Do not commit build output, compiled bundles, coverage output, caches, logs, temporary files, local databases, or editor-specific files unless the project explicitly requires them.
- Maintain `.gitignore` for the project's toolchain.
- Review `git status` and the staged diff before every commit.
- Do not include unrelated changes or generated files just because they are present locally.
- Keep setup and run instructions accurate.

## 9. Steady Progress — 10 points

Demonstrate consistent progress across the hackathon rather than one large last-minute burst.

- Break work into small, demonstrable tasks.
- Commit meaningful progress regularly as working increments are completed.
- Keep issues/tasks updated with status, blockers, and evidence.
- Open a draft PR early when useful; keep it updated as the implementation evolves.
- Prefer a thin, end-to-end working slice before adding breadth.
- Integrate with the main branch regularly using the team's approved workflow.
- Run tests and checks throughout development, not only at the end.
- Record decisions and trade-offs while they are fresh.
- Do not create meaningless commits, split trivial changes solely to inflate activity, or fabricate progress. Each commit should represent real, reviewable work.

Suggested cadence (adapt to the event schedule):

1. **Start:** inspect the repository, understand requirements, identify existing HCM/DIGIT capabilities, create tasks and a feature branch.
2. **Early implementation:** deliver a small vertical slice, add tests, and open a draft PR.
3. **Middle:** implement remaining features in focused increments, integrate regularly, and keep checks green.
4. **Late:** stabilize, fix defects, complete security review, update documentation, and prepare a clear demo.
5. **Submission:** verify the final PR, CI status, commit history, and repository hygiene.

## 10. Claude's Required Working Method

For every task, follow this sequence:

### Before coding

1. Inspect the repository structure and relevant files.
2. Read project documentation and existing conventions.
3. Identify existing HCM/DIGIT APIs, services, components, and utilities that may be reused.
4. Understand the requirement and acceptance criteria.
5. Identify security, privacy, data, and compatibility implications.
6. Propose the smallest maintainable implementation when the change is non-trivial.

### While coding

1. Make the smallest coherent change that solves the requirement.
2. Follow DRY and SRP without overengineering.
3. Reuse established components and abstractions.
4. Keep configuration externalized and validate it.
5. Add or update tests alongside implementation.
6. Keep code readable and comments purposeful.
7. Avoid unrelated refactors and dependency additions.

### After coding

1. Review the complete diff, not just the files you edited.
2. Run relevant tests, lint, formatting checks, type checks, static analysis, and build.
3. Check for secrets, PII, unsafe logging, and generated artifacts.
4. Confirm documentation and `.env.example` are accurate where relevant.
5. Report exactly what changed and which checks passed or failed.
6. Identify anything not verified, any known risks, and suggested follow-up work.
7. Recommend a focused commit message and PR summary. Do not claim to have committed, pushed, opened a PR, or run CI unless that action actually happened.

### Repository-specific adaptation

- Treat existing repository conventions as the default unless they conflict with security or correctness.
- Do not assume a language, framework, test runner, linter, CI provider, or HCM/DIGIT contract. Discover it from the repository.
- If a required tool is missing, recommend the lightest suitable option and explain the trade-off before adding it.
- Ask before destructive operations, broad rewrites, schema migrations with data-loss risk, or changes to shared infrastructure.
- Never remove tests or weaken quality gates to make a change pass.

## 11. Final Response Format for Each Completed Task

At the end of a task, provide a concise report:

```text
Implemented
- What changed and why.

Design
- Responsibilities/modules/components affected.
- Reuse opportunities applied.
- Important trade-offs.

Verification
- Tests: PASS / FAIL / NOT RUN (include command)
- Lint: PASS / FAIL / NOT RUN (include command)
- Type check: PASS / FAIL / NOT RUN (include command)
- Build: PASS / FAIL / NOT RUN (include command)
- Security checks: PASS / FAIL / NOT RUN (include command)

Quality checklist
- DRY and SRP reviewed: YES / NO
- Configuration externalized: YES / NO / NOT APPLICABLE
- Synthetic data used: YES / NO / NOT APPLICABLE
- No secrets or PII introduced: YES / NO
- No generated output or unrelated files: YES / NO
- Documentation updated: YES / NO / NOT APPLICABLE

Remaining risks / follow-ups
- List anything not verified or still outstanding.

Suggested commit
- <type>(<scope>): <description> [ISSUE-ID]

PR summary
- A short, reviewer-friendly summary and test evidence.
```

Be honest: use `NOT RUN` when a check was not run. Never report a pass based only on expectation.

---

## 12. Hackathon Scorecard Self-Check

Use this as a final self-assessment. It mirrors the stated scoring categories; it does not guarantee points.

| Category | Weight | Evidence to show judges/reviewers |
|---|---:|---|
| Code quality | 20 | Tests alongside code, readable structure, lint configured and passing |
| Builds | 15 | Reproducible build and passing CI checks |
| Security & privacy | 20 | No committed credentials, synthetic data, static analysis, no PII leakage |
| Reusability | 15 | Appropriate HCM/DIGIT reuse, configuration instead of hardcoding, reusable components/libraries |
| Commit quality | 10 | Focused structured commits with issue references |
| Hygiene | 10 | No generated build output committed, feature branch and PR workflow |
| Steady progress | 10 | Genuine incremental work and meaningful progress throughout the event |
| **Total** | **100** | **Demonstrable evidence, not claims** |

### Final submission checklist

- [ ] All scorecard categories have concrete evidence.
- [ ] Main user journey works from a clean setup.
- [ ] Tests, lint, type checks, build, and CI status are recorded.
- [ ] Security and privacy review is complete.
- [ ] No secrets, real personal data, or unnecessary generated files are present.
- [ ] Reuse of HCM/DIGIT is clear and justified.
- [ ] Code follows DRY and SRP without unnecessary abstraction.
- [ ] Commit history is focused and understandable.
- [ ] PR description includes implementation details and verification evidence.
- [ ] Demo flow and known limitations are documented.

**Core principle:** Optimize for working software that another engineer can safely understand, test, extend, and maintain—not merely code that appears complete during a demo.
