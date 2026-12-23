# FieldWatch AI agent

A small Java service between the FieldWatch engine and an AI model. The engine sends masked data; the agent answers with a flag order, advice for the
day, or rules for the next campaign. It has no database and keeps nothing between calls. What it does for supervisors is in `../fieldwatch/AI.md`; the
contract is `openapi.yaml`.

## Run it

Java 17. Make a token of at least 32 characters for each tenant, such as with `openssl rand -hex 32`, and give the same one to that tenant's engine.

```sh
mvn package
# ANTHROPIC_API_KEY is set in the environment, never on this line or in Git
AGENT_TOKENS="$TENANT:$TOKEN" PORT=8095 java -jar target/fieldwatch-agent.jar
```

| Variable | Default | Meaning |
|---|---|---|
| `AGENT_TOKENS` | | `tenant:token,tenant:token`. The tenant is taken from the token, never from the request. |
| `AGENT_MODEL_PROVIDER` | `CLAUDE` | `CLAUDE` is an outside service: before sending data of a real campaign, even masked, get approval and have zero data retention switched on for our Anthropic organization. `OWN` is a model on our own network. |
| `ANTHROPIC_API_KEY` | | Needed for `CLAUDE` |
| `AGENT_MODEL_URL` | | Needed for `OWN`: a server with the OpenAI chat format, such as Ollama or vLLM. An address outside our network is refused. |
| `AGENT_MODEL_NAME` | `claude-opus-5-5`, or `qwen3.5:9b` for `OWN` | Do not use Claude Opus 5.6 or a Fable model: Anthropic must keep their data for 30 days |
| `AGENT_MODEL_EFFORT`, `AGENT_MODEL_TIMEOUT` | `medium`, `100s` | Keep the timeout below the engine's 120 seconds |

Give the service an internal address only. Tokens and keys belong in the environment, never in Git.

## Rules it keeps

- A field that is not in the contract is refused, so nothing unmasked can slip in.
- It never logs a request or an answer, only the job, the tenant and the time taken.
- It does not repeat a failed call. The engine does that, so one failure cannot turn into many paid calls.

What the model is told is in `src/main/resources/instructions`. Run `mvn verify` after a change: tests, Checkstyle and SpotBugs.
