# Report service

Java service behind the report API. The contract `../openapi/report-service.yaml` is the source of truth.

## What is here

- API interfaces and models are generated from the contract at build time into `target/generated-sources`. Nothing generated is committed.
- One controller per contract tag in `org.egov.hcm.report.api`. An operation that is not built yet answers `501`.
- Operations tagged `Internal` are served under their own base path, never under the public one.
- One error handler turns every failure into the contract error shape: `ResponseInfo` + `Errors[{code, message, description, params}]`.
- HTTP status and retryability of each error code are read from the contract's `x-error-catalogue` at start-up.

## Build and test

Java 25 and Maven run inside Docker. Run from `hackathon/reporting`. The tests read `../hcm_report_templates.json`, so the mount is the `hackathon` folder:

```
docker run --rm -v "$PWD/..":/w -v "$HOME/.m2":/root/.m2 -w /w/reporting/report-service maven:3.9-eclipse-temurin-25 mvn -B verify
```

Build the image. The build context is `hackathon/reporting`, so the contract is reachable:

```
docker build -f report-service/Dockerfile -t report-service .
```

- `Dockerfile.dockerignore` limits the context to the contract and this folder.
- The image build skips tests; run `mvn verify` first.
- The image runs as a non-root user.
- The image holds no tenant configuration. Mount the config files at run time and point the `REPORT_CONFIG_*` variables at them.

## Configuration

All settings live in `src/main/resources/application.yml` and can be overridden by environment variables.

| Setting | Environment variable | Default |
|---|---|---|
| HTTP port | `SERVER_PORT` | `8080` |
| Public base path | `REPORT_API_BASE_PATH` | `/report-service/v1` |
| Internal base path | `REPORT_API_INTERNAL_BASE_PATH` | `/report-service-internal/v1` |

Tenant configuration is read from files at start-up. Each path has no default: an unset path, an unreadable file or a file that fails validation stops the service. Error messages name the file, the field and the template, never the file contents.

| Property | Environment variable | Holds |
|---|---|---|
| `report.config.templates-file` | `REPORT_CONFIG_TEMPLATES_FILE` | Report templates, dataset catalog, column, filter and value-set libraries, defaults (`../../hcm_report_templates.json`) |
| `report.config.role-mapping-file` | `REPORT_CONFIG_ROLE_MAPPING_FILE` | Per role: `scopeLevel`, `templates` (codes or `*`), `personalData`, `historyVisibility` (`OWN`, `SCOPE`), `features` (`config/role-mapping.json`) |
| `report.config.limits-file` | `REPORT_CONFIG_LIMITS_FILE` | `warnRows`, optional `hardMaxRows`, `previewSampleRows`, `downloadLinkLifetime`, `runExecutorThreads` (`config/limits.json`) |
| `report.config.boundary-hierarchy-file` | `REPORT_CONFIG_BOUNDARY_HIERARCHY_FILE` | Boundary types from top (level 1) to bottom (`config/boundary-hierarchy.json`) |

- Tests set these paths in `src/test/resources/config/application.yml`, relative to this folder.
- A preset takes every field of its base; a field it sets replaces the base field whole. `config.defaults` then fill each `access`, `output`, `schedule` and `delivery` field that neither sets.
- `access` is the exception: a field the preset leaves out comes from the base's `access` first, so a preset can never widen who may run it. `access.roles: []` lets no role run the template.
- Table, alias and column names are checked against strict identifier patterns at load. A dataset column source is a column or one of a few allow-listed expression forms (`has(col, 'CODE')`, `sum(col)`, `concat(toString(col), ',', toString(col))`); anything else stops the service.
- Format, schedule type, channel and insight rule names are kept as strings; they are checked against their registries once those exist.
- An enabled template whose dataset has no `source` and no `builder` fails validation, as in `../../scripts/check_report_templates.py`.
- The files in `config/` are synthetic and tenant-neutral. Each is a JSON array of records, each record shaped like the `data` of an MDMS v2 master, so they can be uploaded unchanged.
- Row limits per format and per file or sheet come from the templates' `output.rowLimits`; `limits.json` does not repeat them.
- The rest of the service reads configuration through `ConfigPort`. `ConfigFileAdapter` is the only implementation; an MDMS-backed adapter replaces it at integration.
- A role may run a template when the role mapping lists it (or `*`), the template's `access.roles` contains the role (or `*`), and the template is enabled. A role with no mapping gets no templates.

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
