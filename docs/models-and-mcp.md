# Your own models and AI clients

ScopeLace ships with examples for [Ollama](https://ollama.com), but the
model is yours to choose. Two ways in, both on this computer only:

1. **ScopeLace uses your local model server** for its own suggestions
   (endpoint ideas, questions about a request, watch-rule drafts and
   suggestions, reading a program policy).
2. **Your AI client reads ScopeLace** through a read-only MCP server: Claude
   Desktop or Claude Code, Cursor, LM Studio, Open WebUI or any MCP client,
   with whatever model you run there.

## 1. Your local model server

**Rules & tools → AI models → Your model server.**

| Server | Pick | Default address |
| --- | --- | --- |
| Ollama | Ollama | `http://127.0.0.1:11434` |
| LM Studio (Developer → Start server) | LM Studio | `http://127.0.0.1:1234` |
| llama.cpp `llama-server` | llama.cpp server | `http://127.0.0.1:8080` |
| vLLM | vLLM | `http://127.0.0.1:8000` |
| Jan (Local API Server) | Jan | `http://127.0.0.1:1337` |
| LocalAI, KoboldCpp, text-generation-webui… | Other (OpenAI-compatible) | its address |

1. Pick the server and check the address.
2. **Test connection** lists the models it offers. Nothing is saved yet.
3. Choose a model for each job:
   - **Quick look**: every new endpoint, questions about a request, rule drafts. A small, fast model (for example `qwen3:8b`).
   - **Careful look**: endpoints with high-severity matches. The largest model you can run.
   - **Second opinion**: optional, a different model that checks the first.

   With an OpenAI-compatible server, `auto` means the first model it has loaded.
4. **API key**, only if your server asks for one (vLLM started with
   `--api-key`, LM Studio with a key, a proxy in front of Ollama). It is
   stored in `data/model-server.key`, readable by your user only, sent only
   to that server, and never shown again. Leave it empty to keep the saved
   one, or use *Remove the saved key*.
5. **Save.** Your password is asked, because this decides where redacted
   traffic goes. New jobs use it at once, and the choice is kept in
   `data/model-server.json`.

Only addresses on this computer are accepted here (`127.0.0.1`,
`localhost`, `::1`). Cloud models are a separate, opt-in setting: see below. The `SCOPELACE_MODEL_API`, `SCOPELACE_MODEL_URL` and
`SCOPELACE_MODEL_TRIAGE` / `_DEEP` / `_SECOND` environment variables still
set the defaults. What you save in the app wins.

## Cloud models (optional)

Your local model does everything by default. For some jobs a bigger cloud
model helps, for example reviewing a finding. Two steps, each with your
password:

1. **Add a provider** in Rules & tools → AI models → *Cloud models*. Claude goes through
   Anthropic's official SDK: **Anthropic**, or Claude inside your own cloud
   account on **Amazon Bedrock** (your AWS credentials or a Bedrock API key),
   **Google Cloud Vertex AI** (`gcloud auth application-default login`) or
   **Microsoft Foundry**. Other models go through the OpenAI-style API:
   **OpenAI**, **OpenRouter** (one key, many models), **DeepSeek**,
   **Mistral**, **Groq** or **Azure OpenAI**. Each shows where data goes,
   for example "DeepSeek, China" or "Your AWS account, eu-central-1".
   Saving sends nothing; *Test* sends one fixed line with no program data.
2. **Switch a program to it** in that program's Settings → *AI for this
   program*: pick the jobs (review a finding, ask about a request, look at
   endpoints for ideas, draft watch rules), press *See what would be sent*
   to read the exact masked text for the newest request, then *Switch on*.

While a program uses a cloud model, the top bar says *AI sends to …* and
every answer says where it was sent. Each call is in the audit log with its
tokens and estimated cost (known for Claude models; type the prices for
others). Set a monthly limit under *Cloud models*: calls stop once it is
reached. *Use the local model only* switches the program back at once.

DeepSeek's and other open models also run in Ollama, with nothing sent.

### For companies: a policy file

Put a JSON file where ScopeLace reads it: the path in `SCOPELACE_POLICY_FILE`,
or `policy.json` in the data folder. ScopeLace only reads it.

```json
{
  "cloudModels": "allowed",
  "allowedProviders": ["bedrock", "vertex", "foundry"],
  "maxMonthlyUsd": 200
}
```

`"cloudModels": "off"` switches cloud models off for everyone on that
machine. `allowedProviders` lists the presets allowed (`openai`,
`openrouter`, `deepseek`, `mistral`, `groq`, `azure-openai`, `anthropic`,
`bedrock`, `vertex`, `foundry`). `maxMonthlyUsd` is a cap no user setting can
raise; with it, only providers with known prices can be used. A file that
cannot be read switches cloud models off.

## Who is testing: security research, QA or both

You choose this first when you set up a program, and can change it under
**Settings → Who is testing**. It changes what the model is asked for, not
what is allowed:

| | Security research | QA | Both |
| --- | --- | --- | --- |
| Endpoint ideas | Access control, identity, input handling, business logic | Validation, status codes, error handling, contract changes, slow answers, regressions, each written as a test case with the expected result | Security ideas first, then functional ones, each title marked [Security] or [QA] |
| Suggested watch rules | Sensitive fields, internal paths, debug headers, IDs of other users | Failing calls, validation rejections, missing fields, deprecated endpoints, inconsistent status codes | Both kinds |
| Rule packs | Suggested from the stack in your traffic | **QA checks** first | QA checks suggested too |
| Program setup | Platform scope import (HackerOne, Bugcrowd…) offered | Not shown | Offered |
| Coverage checklist | Web assessment phases (recon to report) | QA test cycle: environment and accounts, features walked, documented vs. called, functional checks, contracts and regressions, slow answers, every endpoint marked | The assessment plus the QA functional, contract and performance phases |
| Goal map | Goals such as "read another workspace's tasks" | Goals such as "checkout works for guest users" | Both kinds, side by side |

## 2. Your AI client, through MCP

ScopeLace includes an MCP server (`scopelace-mcp`). It is **read-only**: it
can show the API map, findings, stored traffic (secrets already masked), the
retest state and the report. No tool imports, changes scope, decides a
finding or sends a request to a target.

1. In the program, open **Settings → Command line** and create a key. It
   works for that program only.
2. Open **Use it from your AI client (MCP)** under the key and copy the
   configuration. It already contains the right command for how you
   installed ScopeLace.
3. Paste it into your client:

| Client | Where |
| --- | --- |
| Claude Desktop | Settings → Developer → Edit config (`claude_desktop_config.json`), under `mcpServers` |
| Claude Code | `claude mcp add scopelace --env SCOPELACE_KEY=slk_… -- <command> <args>` |
| Cursor | Settings → MCP → Add new server (`~/.cursor/mcp.json`) |
| LM Studio | Its `mcp.json` (see LM Studio's MCP documentation) |
| Others | Their MCP settings, as a "stdio" server |

The configuration looks like this, with your paths:

```json
{
  "mcpServers": {
    "scopelace": {
      "command": "/Users/you/.local/bin/scopelace-mcp",
      "args": [],
      "env": { "SCOPELACE_KEY": "slk_…" }
    }
  }
}
```

Installed from source, the command is your Node.js and the argument is
`scripts/scopelace-mcp.mjs`. ScopeLace must be running.

**Tools:** `scopelace_program`, `scopelace_endpoints`,
`scopelace_search_traffic` (the traffic query language, for example
`status:5xx and path:/api/orders`), `scopelace_get_request`,
`scopelace_findings`, `scopelace_retest` and `scopelace_report`.

**Mind where the model runs.** The MCP server only reads, and only on this
computer. What the client's model sees leaves the computer if that model is a
cloud one. The traffic is redacted, but paths, parameters and response
content are still the target's. Use a local model in the client when the
program's rules ask for it. Captured traffic is marked as untrusted for the
model, because a page can contain text written to steer it.

Revoke the key under Settings → Command line to cut the client off.

## Why ScopeLace does not call other MCP servers

ScopeLace's own AI never gets tools: it reads redacted traffic and answers
with JSON that the app checks. Letting it call outside MCP servers would
let a model act, for example send requests to a target, and ScopeLace never
does that. Your client can combine ScopeLace with other MCP servers under
your control, and you decide what each one may do.
