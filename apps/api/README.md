# apps/api

Local NestJS API: programs (scope files), traffic import, endpoint inventory
and audit trail. SQLite via Prisma. Listens on loopback only.

## Run

```sh
pnpm build            # from the repo root
pnpm api:start        # applies migrations, then serves http://127.0.0.1:8765/api
```

Settings (environment variables, all optional):

| Variable | Default |
| --- | --- |
| `SCOPELACE_PORT` | `8765` |
| `SCOPELACE_HOST` | `127.0.0.1` (loopback addresses only) |
| `SCOPELACE_DATA_DIR` | `<repo>/data` |
| `SCOPELACE_ALLOWED_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` |
| `SCOPELACE_MAX_UPLOAD_BYTES` | 100 MB |
| `SCOPELACE_MAX_ENTRIES` | 100000 |
| `SCOPELACE_INBOX_DIR` | `~/ScopeLaceInbox` (drop folder, one subfolder per program) |
| `SCOPELACE_TEAM_POLL_MS` | `60000` (team folder: how often your file is written and teammates' files merged) |
| `SCOPELACE_MODEL_API` | `ollama`; `openai` for an OpenAI-compatible server on this computer (LM Studio, llama.cpp, vLLM, Jan) |
| `SCOPELACE_MODEL_URL` | `http://127.0.0.1:11434` (Ollama) or `http://127.0.0.1:1234` (OpenAI-compatible); loopback only. `SCOPELACE_OLLAMA_URL` still works |
| `SCOPELACE_MODEL_TRIAGE`, `SCOPELACE_MODEL_DEEP`, `SCOPELACE_MODEL_SECOND` | `qwen3:8b`, `qwen3-coder:30b`, `qwen3:32b` with Ollama; `auto` (the loaded model) with an OpenAI-compatible server |
| `SCOPELACE_CLAUDE_BIN` | unset: the standalone Claude Code CLI on PATH, else `~/.local/bin`, `~/.claude/local`, `/opt/homebrew/bin`, `/usr/local/bin`. Copies inside editor extensions are never picked. |
| `SCOPELACE_CLAUDE_MODEL` | unset (Claude Code's default) |

## Routes (prefix `/api`)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Liveness and database check |
| POST | `/programs` | Create a program from a scope file (JSON body) |
| GET | `/programs`, `/programs/:id` | List or read programs |
| PUT | `/programs/:id/scope` | Replace a program's scope (audited) |
| POST | `/programs/:id/imports` | Upload a traffic file (multipart field `file`); `?dryRun=true` previews |
| GET | `/programs/:id/imports` | Import history |
| GET | `/programs/:id/endpoints` | Endpoint inventory (`?host=`, `?method=`) |
| GET | `/programs/:id/exchanges` | Redacted exchanges, newest first (`?endpointId=`, `?take=`, `?cursor=`) |
| GET | `/programs/:id/exchanges/:exchangeId` | One redacted request/response |
| GET | `/audit` | Audit trail, newest first |

Writes need the header `X-ScopeLace-Client: 1`. Requests must use a
loopback Host, and browser requests must come from an allowed origin; this
stops other websites in your browser from using the API.

## What an import does

1. Detects the format (HAR today; more adapters later).
2. Checks every request against the program's scope; refused traffic is
   counted by reason and host, never stored.
3. Redacts what is kept, drops bodies over 5 MB, stores bodies up to 256 KB.
4. Skips requests already stored, groups the rest into endpoints, and
   commits everything in one transaction with an import history row.
