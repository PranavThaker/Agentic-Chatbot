"""Conversation ownership, titles and ordering for the sidebar.

LangGraph stores the messages. This table records who owns each conversation
(`client_id`, a random ID the browser generates), its title, and when it was
last used. A conversation is only listed once it has a title, which it gets
from its first message.
"""

from db import pool


def make_title(text: str, limit: int = 40) -> str:
    text = " ".join(text.split())  # collapse newlines and repeated spaces
    if not text:
        return "New chat"
    return text if len(text) <= limit else text[:limit].rstrip() + "..."


def claim_thread(thread_id: str, client_id: str) -> bool:
    """Make sure the thread exists and belongs to this client.
    Returns False if it belongs to somebody else."""
    with pool.connection() as conn:
        conn.execute(
            "INSERT INTO threads (thread_id, client_id) VALUES (%s, %s) "
            "ON CONFLICT (thread_id) DO NOTHING",
            (thread_id, client_id),
        )
        row = conn.execute(
            "SELECT client_id FROM threads WHERE thread_id = %s", (thread_id,)
        ).fetchone()
    return row is not None and row["client_id"] == client_id


def thread_owner(thread_id: str) -> str | None:
    with pool.connection() as conn:
        row = conn.execute(
            "SELECT client_id FROM threads WHERE thread_id = %s", (thread_id,)
        ).fetchone()
    return row["client_id"] if row else None


def set_title_if_new(thread_id: str, first_message: str) -> bool:
    """Title the thread from its first message. True if this call set it."""
    with pool.connection() as conn:
        cur = conn.execute(
            "UPDATE threads SET title = %s, updated_at = now() "
            "WHERE thread_id = %s AND title IS NULL",
            (make_title(first_message), thread_id),
        )
    return cur.rowcount == 1


def touch_thread(thread_id: str) -> None:
    with pool.connection() as conn:
        conn.execute(
            "UPDATE threads SET updated_at = now() WHERE thread_id = %s", (thread_id,)
        )


def list_threads(client_id: str) -> list[tuple[str, str]]:
    """(thread_id, title) for this client, most recently used first."""
    with pool.connection() as conn:
        rows = conn.execute(
            "SELECT thread_id, title FROM threads "
            "WHERE client_id = %s AND title IS NOT NULL "
            "ORDER BY updated_at DESC, thread_id",
            (client_id,),
        ).fetchall()
    return [(r["thread_id"], r["title"]) for r in rows]


def delete_thread_row(thread_id: str) -> None:
    with pool.connection() as conn:
        conn.execute("DELETE FROM threads WHERE thread_id = %s", (thread_id,))


def purge_inactive(days: int) -> tuple[list[str], int]:
    """Delete threads not used for `days` days, and the memories of clients
    with no recent activity. Returns (deleted thread ids, deleted memory count).
    Keeps the free database from filling up with abandoned browsers' data."""
    with pool.connection() as conn, conn.transaction():
        rows = conn.execute(
            "DELETE FROM threads WHERE updated_at < now() - make_interval(days => %s) "
            "RETURNING thread_id",
            (days,),
        ).fetchall()
        mem = conn.execute(
            "DELETE FROM memories WHERE created_at < now() - make_interval(days => %s) "
            "AND client_id NOT IN (SELECT client_id FROM threads)",
            (days,),
        )
    return [r["thread_id"] for r in rows], mem.rowcount
