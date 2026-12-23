# Report service

Java service behind the report API. The contract `../openapi/report-service.yaml` is the source of truth.

## What is here

- API interfaces and models are generated from the contract at build time into `target/generated-sources`. Nothing generated is committed.
- One controller per contract tag in `org.egov.hcm.report.api`. An operation that is not built yet answers `501`.
- Operations tagged `Internal` are served under their own base path, never under the public one.
- One error handler turns every failure into the contract error shape: `ResponseInfo` + `Errors[{code, message, description, params}]`.
- HTTP status and retryability of each error code are read from the contract's `x-error-catalogue` at start-up.

## Build and test

Java 25 and Maven run inside Docker. Run from `hackathon/reporting`:

```
docker run --rm -v "$PWD":/w -v "$HOME/.m2":/root/.m2 -w /w/report-service maven:3.9-eclipse-temurin-25 mvn -B verify
```

Build the image. The build context is `hackathon/reporting`, so the contract is reachable:

```
docker build -f report-service/Dockerfile -t report-service .
```

- `Dockerfile.dockerignore` limits the context to the contract and this folder.
- The image build skips tests; run `mvn verify` first.
- The image runs as a non-root user.

## Configuration

All settings live in `src/main/resources/application.yml` and can be overridden by environment variables.

| Setting | Environment variable | Default |
|---|---|---|
| HTTP port | `SERVER_PORT` | `8080` |
| Public base path | `REPORT_API_BASE_PATH` | `/report-service/v1` |
| Internal base path | `REPORT_API_INTERNAL_BASE_PATH` | `/report-service-internal/v1` |

## Generator notes

| Contract shape | Generated as | Fix in `pom.xml` |
|---|---|---|
| `FilterValue.values` items `[string, integer]` | `List<Object>` | `schemaMappings` |
| `PreviewResult.sampleRows` items `[string, number, boolean, null]` | `List<List<Object>>` | `schemaMappings` |
| `InsightCard.values` map of `[number, string]` | `Map<String, Object>` | `schemaMappings` |
| `PreviewResult.synthetic` `const: true` | one-value enum | template override in `src/main/openapi-templates` |
| `Action` `oneOf` with `kind` discriminator | interface with Jackson subtypes | none needed |
| Optional arrays | `null` when absent | `containerDefaultToNull` |

- `FilterValue.values` accepts any JSON value after this mapping. The spec validator must refuse an item that is not a string or a whole number before a filter is used.
