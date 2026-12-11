# Agentic Chatbot

A chat assistant that decides for itself when to use tools. A LangGraph agent runs on Groq's `openai/gpt-oss-120b` behind a FastAPI backend, and a React frontend shows the reply as it streams in.

## Features

- **Real agent loop.** The model can call tools, read the results and call more, until it has an answer. It can search the web, do maths, look up weather and stock prices, tell the date and time, remember facts about you, and search a PDF you attach.
- **Streaming UI.** Replies arrive token by token over server-sent events, with live "tool running" chips, a Stop button and Markdown rendering with copyable code blocks.
- **Long-term memory.** Facts you ask it to remember are stored in PostgreSQL and shared across your conversations. You can review and delete them in the UI.
- **Chat with a PDF.** Attach one PDF per conversation and ask questions about it. The text is split into chunks, embedded with `all-MiniLM-L6-v2` and stored in PostgreSQL with pgvector, so it survives restarts. Answers cite page numbers.
- **Saved conversations.** Every conversation is checkpointed to PostgreSQL, titled from its first message, and can be reopened or deleted.
- **No login, separate users.** Each browser generates a random ID (kept in `localStorage`) that scopes its conversations, memories and PDFs. Nobody sees anyone else's data, and there is nothing to sign up for.
- **Abuse limits.** Per-IP rate limits, a daily message cap and size limits protect the model quota. Data nobody has touched for 90 days is deleted automatically.
- **Failure handling.** Model rate limits, bad keys, timeouts and network errors show a readable message in the chat. The model call has a timeout and retries, and very long conversations are trimmed to the latest messages before they reach the model.

## Architecture

```
React + Vite (frontend/)  --HTTP + SSE-->  FastAPI (api.py)  -->  LangGraph agent (backend.py)
                                                                       |-- tools (agent_tools.py)
                                                                       |-- PostgreSQL + pgvector (db.py)
                                                                            checkpoints, memories, thread owners,
                                                                            PDF chunks and embeddings
```

The graph has two nodes. `chat_node` calls the model, and `tools` runs whatever tools it asked for. After each tool run, control returns to `chat_node`. The turn ends when the model answers in plain text.

## Tools

| Tool | What it does | Needs |
|---|---|---|
| `tavily_search` | Web search | `TAVILY_API_KEY` |
| `get_current_weather` | Current weather for a city | `OPENWEATHER_API_KEY` |
| `get_stock_price` | Latest stock quote | `ALPHA_VANTAGE_API_KEY` |
| `calculator` | Exact arithmetic, parsed safely (no `eval`) | nothing |
| `get_current_datetime` | Date and time in any timezone | nothing |
| `save_memory` / `forget_memory` | Long-term facts about you | nothing |
| `search_documents` | Semantic search over the attached PDF | nothing |

`GROQ_API_KEY`, `DATABASE_URL` and `TAVILY_API_KEY` are needed to start the app (web search is set up at startup). The weather and stock keys are optional: without them those two tools reply that the key is missing, and everything else keeps working.

## Requirements

- Python 3.12
- Node.js 18 or newer (only to build the frontend)
- A PostgreSQL database with the **pgvector** extension. [Neon](https://neon.tech) works on its free plan: create a project and copy the **direct** (not pooled) connection string. The app runs `CREATE EXTENSION IF NOT EXISTS vector` on startup. If your database does not allow that, run it once yourself.
- A [Groq API key](https://console.groq.com/)

## Setup

```bash
git clone https://github.com/PranavThaker/Agentic-Chatbot
cd Agentic-Chatbot

pip install -r requirements.txt
cp .env.example .env          # then fill in your keys and DATABASE_URL

cd frontend
npm install
cd ..
```

`.env` holds secrets and is gitignored. Never commit it. Tables are created automatically on first start. The first PDF upload downloads a small embedding model (about 90 MB), so it is slow once.

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `GROQ_API_KEY` | required | Model access |
| `DATABASE_URL` | required | PostgreSQL connection string |
| `TAVILY_API_KEY` | required | Web search |
| `OPENWEATHER_API_KEY`, `ALPHA_VANTAGE_API_KEY` | none | Weather and stock tools (optional) |
| `CHAT_RATE_LIMIT` / `CHAT_RATE_WINDOW` | 30 / 600 | Chat messages allowed per IP per window (seconds) |
| `UPLOAD_RATE_LIMIT` | 10 | PDF uploads per IP per hour |
| `DAILY_CHAT_CAP` | 2000 | Chat messages per day across all users |
| `RETENTION_DAYS` | 90 | Delete conversations and memories unused this long |
| `LLM_MODEL` | `openai/gpt-oss-120b` | Groq model to use (it must support tool calling) |
| `CONTEXT_TOKENS` | 2500 | Estimated tokens of chat history sent to the model. Lower it if you hit token-per-minute limits |
| `LLM_TIMEOUT` | 60 | Seconds to wait for the model |
| `LLM_MAX_RETRIES` | 2 | Retries on timeouts and transient errors |
| `DB_POOL_SIZE` | 10 | Database connections |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Allowed origins, needed only if the frontend is hosted separately |
| `TRUST_PROXY` | off | Set to `1` only behind a reverse proxy you control, so the real client IP is read from `X-Forwarded-For` |
| `LANGSMITH_TRACING`, `LANGSMITH_API_KEY` | off | Optional LangSmith tracing |

## Run

**Development**, with two terminals from the project root:

```bash
# terminal 1: API on http://127.0.0.1:8000
uvicorn api:app --reload

# terminal 2: UI on http://localhost:5173
cd frontend
npm run dev
```

Open http://localhost:5173. The Vite dev server forwards `/api` to the backend.

**Single process**, as you would deploy it:

```bash
cd frontend && npm run build && cd ..
uvicorn api:app
```

Open http://localhost:8000. FastAPI serves the built frontend itself.

## Docker

The `Dockerfile` builds the frontend, installs the backend, downloads the embedding model and runs the app as a non-root user on one worker.

```bash
docker build -t agentic-chatbot .
docker run --env-file .env -p 8000:8000 agentic-chatbot
```

Open http://localhost:8000. Secrets are passed at run time and are not part of the image. The database must be reachable from inside the container. The container listens on `$PORT` if the host sets it, otherwise on 8000.

## Deploying

Any host that runs a Docker container works. On a host such as Render, create a web service from this repository using the Dockerfile, then:

1. Add the environment variables from the table above as secrets. `DATABASE_URL`, `GROQ_API_KEY` and `TAVILY_API_KEY` are required.
2. Set `TRUST_PROXY=1`, so rate limits see each visitor's real IP.
3. Set the health check path to `/api/health`. It returns 200 when the database answers and 503 when it does not.

Run a single instance, because rate limits are kept in server memory. Free plans usually put an idle service to sleep, so the first request after a pause is slow.

## API

| Method and path | Purpose |
|---|---|
| `GET /api/health` | Health check. Queries the database |
| `GET /api/threads` | List conversations, most recent first |
| `GET /api/threads/{id}/messages` | Saved messages and the attached PDF's name |
| `DELETE /api/threads/{id}` | Delete a conversation and its PDF |
| `POST /api/threads/{id}/chat` | Send a message. The reply streams back as server-sent events: `start`, `token`, `tool_start`, `tool_end`, `error`, `done` |
| `POST /api/threads/{id}/document` | Attach a PDF (up to 10 MB). Replaces any PDF already attached |
| `DELETE /api/threads/{id}/document` | Detach it |
| `GET /api/memories`, `DELETE /api/memories/{id}` | View and delete remembered facts |

Routes under `/api/threads` and `/api/memories` need an `X-Client-Id` header (16 to 64 letters, digits, `-` or `_`). The React app sends it automatically. Another client's conversation returns 404. Chat and upload routes return 429 when a rate limit is hit.

Interactive docs are at http://127.0.0.1:8000/docs while the server runs.

## Project structure

| Path | Description |
|---|---|
| `api.py` | FastAPI app: routes, SSE streaming, error mapping, scheduled cleanup |
| `backend.py` | LangGraph agent, model setup, context trimming, PostgreSQL checkpointer |
| `agent_tools.py` | All tools, plus the memory and PDF storage behind them |
| `db.py` | PostgreSQL connection pool and table creation |
| `thread_store.py` | Conversation ownership, titles and ordering, retention cleanup |
| `ratelimit.py` | Per-IP and daily limits, daily token counter for logs |
| `frontend/` | React + TypeScript + Vite UI |
| `Dockerfile`, `.dockerignore` | Container build |
| `.env.example` | Template for `.env` |

## Limits and known limitations

- A PDF must have a text layer (scanned images are not read), be at most 10 MB, and produce at most 1,500 chunks. A conversation holds one PDF.
- Only the most recent part of a conversation (about 2,500 tokens) is sent to the model, and tool results (search pages, PDF passages) are shortened, to stay within Groq's free token-per-minute limit. Even so, each answer can take two or three model calls, so a few messages in quick succession can still hit the limit on the free plan.
- The client ID is an identifier, not a password. Anyone who obtains it sees that browser's data, and clearing site data or switching browser starts a fresh, empty account. The old data is removed by the retention cleanup.
- Rate limits live in server memory, so they reset on restart and apply per worker. Run a single worker.
- Free database plans have limited storage and, on Neon, sleep when idle, so the first request after a pause is a little slower.
- Conversation titles are the first 40 characters of the first message.

## License

MIT, see [LICENSE](LICENSE).
