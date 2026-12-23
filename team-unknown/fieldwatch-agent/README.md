# FieldWatch AI agent

A small Java service between the FieldWatch engine and an AI model. The engine sends masked data; the agent answers with a flag order, advice for the
day, rules for the next campaign, or the lookup that answers a question. It has no database and keeps nothing between calls. What it does for supervisors is in `../fieldwatch/AI.md`; the
contract is `openapi.yaml`.

## How the code is laid out

The same way as the engine:

| Package | What is in it |
|---|---|
| `config` | `AgentProperties` (every setting, from the environment) and `ChatModels` (picks the model, refuses Claude without approval) |
| `web/controllers` | `AgentController`: the endpoints and `/health` |
| `web/models` | `Contract`: every request and answer, with its limits |
| `web/access` | `TokenFilter`: one token for each tenant, compared in constant time, and a limit on calls each minute |
| `guard` | `DataGuard`: refuses a request or an answer that holds a phone number, email, link, id, place or markup. The error names the field, never the value |
| `model` | `ChatModel`, `ClaudeChat` (Anthropic SDK), `OwnChat` (a model on our own network) |

## Endpoints

All take `Authorization: Bearer <token>` and answer errors in the DIGIT shape (`Errors[].code`, such as `SENSITIVE_DATA`).
Each answer has `X-Agent-Model`, `X-Agent-Input-Tokens` and `X-Agent-Output-Tokens`, which the engine records in `ai_call`.

| Path | For |
|---|---|
| `POST /fieldwatch-agent/flag/v1/_prioritize` | The order of open flags |
| `POST /fieldwatch-agent/advice/v1/_create` | Advice for the day, per area |
| `POST /fieldwatch-agent/rule/v1/_suggest` | Rules for the next campaign |
| `POST /fieldwatch-agent/insight/v1/_create` | Insights for the dashboard |
| `POST /fieldwatch-agent/question/v1/_interpret` | Which lookup answers a supervisor's question. Only the masked question comes in, never a flag or the result |
| `GET /health` | `200 ready` or `503 not_ready`, with the provider |

## Run it

Java 17. Make a token of at least 32 characters for each tenant, such as with `openssl rand -hex 32`, and give the same one to that tenant's engine.
Copy `.env.example` to a file outside Git, fill it in and load it into the environment.

```sh
mvn package
# Tokens and the key come from the environment, never from this line or from Git
PORT=8095 java -jar target/fieldwatch-agent.jar
```

| Variable | Default | Meaning |
|---|---|---|
| `AGENT_TOKENS` | | `tenant:token,tenant:token`. The tenant is taken from the token, never from the request. |
| `AGENT_MAX_REQUEST_SIZE`, `AGENT_CALLS_PER_MINUTE` | `256KB`, `30` | Larger requests and more calls are refused |
| `AGENT_MODEL_PROVIDER` | `OWN` | `OWN` is a model on our own network. `CLAUDE` is Anthropic, an outside service |
| `AGENT_OUTSIDE_MODEL_APPROVED` | `false` | Must be `true` for `CLAUDE`, or the agent does not start. Set it only once sending the masked data is approved and zero data retention is on for our Anthropic organization |
| `ANTHROPIC_API_KEY` | | Needed for `CLAUDE`. Read by the agent only. Without it, `/health` says `not_ready` and nothing is sent |
| `AGENT_CLAUDE_URL`, `AGENT_CLAUDE_HOSTS` | `https://api.anthropic.com`, `api.anthropic.com` | The address must be https and one of the hosts |
| `AGENT_CLAUDE_MODEL`, `AGENT_CLAUDE_MAX_TOKENS` | `claude-opus-5-5`, `32000` | Do not use Claude Opus 5.6 or a Fable model: Anthropic must keep their data for 30 days |
| `AGENT_MODEL_URL` | | Needed for `OWN`: a server with the OpenAI chat format, such as Ollama or vLLM. An address outside our network is refused |
| `AGENT_OWN_MODEL`, `AGENT_OWN_MAX_TOKENS` | `qwen3.5:9b`, `4000` | |
| `AGENT_MODEL_NAME` | | Overrides the provider's model |
| `AGENT_MODEL_EFFORT`, `AGENT_MODEL_TIMEOUT`, `AGENT_MODEL_CONNECT_TIMEOUT` | `medium`, `100s`, `5s` | Keep the timeout below the engine's 120 seconds |

Give the service an internal address only. Tokens and keys belong in the environment, never in Git.

## Rules it keeps

- A field that is not in the contract is refused, so nothing unmasked can slip in. Requests hold labels, bands and counts only: no notes, names or places.
- Every request and every answer passes `DataGuard` and the contract limits. A bad answer is refused with `502`, never passed on.
- It never logs a request or an answer, only the job, the tenant and the time taken.
- It does not repeat a failed call. The engine does that, so one failure cannot turn into many paid calls. There is no fallback to another model.

What the model is told is in `src/main/resources/instructions`. Run `mvn verify` after a change: tests, Checkstyle and SpotBugs.

After a change of `question.md` or of the model, also ask the real model the 50 questions of `src/test/resources/questions.json`. It passes when every question
outside our context is refused and 90 in 100 lookups are right. With Claude this makes 50 paid calls, so it runs only when asked for:

```sh
AGENT_CHECK_QUESTIONS=true mvn test -Dtest=QuestionListTest   # with the AGENT_MODEL_... settings of the model to check
```
