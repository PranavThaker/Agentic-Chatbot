"""PostgreSQL connection pool and the app's own tables.

DATABASE_URL looks like:
    postgresql://user:password@host/dbname?sslmode=require

Importing this module connects to the database and creates the tables
(`CREATE TABLE IF NOT EXISTS`, so it is safe to run every time). LangGraph
creates its own conversation tables separately, in backend.py.
"""

import os

from dotenv import load_dotenv
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

load_dotenv()

_url = os.getenv("DATABASE_URL")
if not _url:
    raise RuntimeError(
        "DATABASE_URL is missing. Add your PostgreSQL connection string to .env "
        "(see .env.example)."
    )

# One pool shared by the whole app. Rows come back as dicts, which LangGraph's
# PostgresSaver requires. `check` tests a connection before handing it out, so a
# database that went to sleep (Neon scales to zero when idle) reconnects cleanly.
pool = ConnectionPool(
    _url,
    min_size=1,
    max_size=int(os.getenv("DB_POOL_SIZE", "10")),
    max_idle=240,
    check=ConnectionPool.check_connection,
    kwargs={"autocommit": True, "prepare_threshold": 0, "row_factory": dict_row},
    open=False,
)
pool.open(wait=True, timeout=30)

_SCHEMA = [
    """CREATE TABLE IF NOT EXISTS threads (
           thread_id  TEXT PRIMARY KEY,
           client_id  TEXT NOT NULL,
           title      TEXT,
           updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )""",
    "CREATE INDEX IF NOT EXISTS threads_client_idx ON threads (client_id, updated_at DESC)",
    """CREATE TABLE IF NOT EXISTS memories (
           id         BIGSERIAL PRIMARY KEY,
           client_id  TEXT NOT NULL,
           fact       TEXT NOT NULL,
           created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )""",
    "CREATE INDEX IF NOT EXISTS memories_client_idx ON memories (client_id, id DESC)",
    # PDF search: one row per attached PDF, and its text chunks with their
    # embeddings (pgvector). 384 is the size of the all-MiniLM-L6-v2 embedding.
    # Deleting the document row removes its chunks too.
    "CREATE EXTENSION IF NOT EXISTS vector",
    """CREATE TABLE IF NOT EXISTS documents (
           thread_id  TEXT PRIMARY KEY,
           name       TEXT NOT NULL,
           chunks     INTEGER NOT NULL,
           created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )""",
    """CREATE TABLE IF NOT EXISTS document_chunks (
           id        BIGSERIAL PRIMARY KEY,
           thread_id TEXT NOT NULL REFERENCES documents (thread_id) ON DELETE CASCADE,
           page      INTEGER NOT NULL,
           content   TEXT NOT NULL,
           embedding vector(384) NOT NULL
       )""",
    "CREATE INDEX IF NOT EXISTS document_chunks_thread_idx ON document_chunks (thread_id)",
]


def init_schema() -> None:
    with pool.connection() as conn, conn.transaction():
        # two processes starting together (e.g. uvicorn --reload) must not race
        conn.execute("SELECT pg_advisory_xact_lock(7340211)")
        for statement in _SCHEMA:
            conn.execute(statement)


init_schema()
