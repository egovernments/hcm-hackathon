# FieldWatch AI agent

A small Java service between the FieldWatch engine and an AI model. The engine sends masked data; the agent answers with a flag order, advice for the
day, or rules for the next campaign. It has no database and keeps nothing between calls. What it does for supervisors is in `../fieldwatch/AI.md`; the
contract is `openapi.yaml`.

## Run it

Java 17. Make a token of at least 32 characters for each tenant, such as with `openssl rand -hex 32`, and give the same one to that tenant's engine.

```sh
mvn package
AGENT_TOKENS="$TENANT:$TOKEN" AGENT_MODEL_URL=http://127.0.0.1:11434 PORT=8095 java -jar target/fieldwatch-agent.jar
```

| Variable | Default | Meaning |
|---|---|---|
| `AGENT_TOKENS` | | `tenant:token,tenant:token`. The tenant is taken from the token, never from the request. |
| `AGENT_MODEL_PROVIDER` | `OWN` | `OWN` is a model on our own network. `CLAUDE` is an outside service: get approval before sending real data. |
| `ANTHROPIC_API_KEY` | | Only for `CLAUDE` |
| `AGENT_MODEL_URL` | | Needed for `OWN`: a server with the OpenAI chat format, such as Ollama or vLLM. An address outside our network is refused. |
| `AGENT_MODEL_NAME` | `qwen3.5:9b`, or `claude-opus-5-6` for `CLAUDE` | That Claude model needs 30-day data retention at Anthropic |
| `AGENT_MODEL_EFFORT`, `AGENT_MODEL_TIMEOUT` | `medium`, `100s` | Keep the timeout below the engine's 120 seconds |

Give the service an internal address only. Tokens and keys belong in the environment, never in Git.

## Rules it keeps

- A field that is not in the contract is refused, so nothing unmasked can slip in.
- It never logs a request or an answer, only the job, the tenant and the time taken.
- It does not repeat a failed call. The engine does that, so one failure cannot turn into many paid calls.

What the model is told is in `src/main/resources/instructions`. Run `mvn verify` after a change: tests, Checkstyle and SpotBugs.
