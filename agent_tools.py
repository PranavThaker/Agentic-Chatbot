"""
Tools for the agentic chatbot.

Everything here is self-contained: no other project is needed to run it.

  calculator            safe math evaluator (replaces eval)
  get_current_datetime  current date/time in any IANA timezone
  get_stock_price       Alpha Vantage quote, with timeout and error handling
  save_memory           store a durable fact about the user (long-term memory)
  forget_memory         delete a stored fact by id (each user only sees their own)
  search_documents      semantic search over the PDF uploaded in this thread

Helpers used by the app/backend (not exposed to the model):
  list_memories, memory_prompt, index_pdf, has_document
"""

import ast
import io
import math
import operator
import os
from datetime import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import requests
from langchain_core.runnables import RunnableConfig
from langchain_core.tools import tool

from db import pool



# --------------------------------------------------------------------------
# 1. Calculator (safe: parses the expression into a tree and only allows
#    whitelisted operations, so it can never run arbitrary code like eval can)
# --------------------------------------------------------------------------

_BIN_OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
}
_UNARY_OPS = {ast.UAdd: operator.pos, ast.USub: operator.neg}
_FUNCS = {
    "sqrt": math.sqrt, "sin": math.sin, "cos": math.cos, "tan": math.tan,
    "log": math.log, "log10": math.log10, "exp": math.exp,
    "abs": abs, "round": round, "min": min, "max": max, "factorial": math.factorial,
}
_CONSTS = {"pi": math.pi, "e": math.e}
_MAX_POWER = 1000  # stops things like 9**9**9 from freezing the app


def _eval_node(node):
    if isinstance(node, ast.Expression):
        return _eval_node(node.body)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return node.value
    if isinstance(node, ast.BinOp) and type(node.op) in _BIN_OPS:
        left, right = _eval_node(node.left), _eval_node(node.right)
        if isinstance(node.op, ast.Pow) and abs(right) > _MAX_POWER:
            raise ValueError("exponent too large")
        return _BIN_OPS[type(node.op)](left, right)
    if isinstance(node, ast.UnaryOp) and type(node.op) in _UNARY_OPS:
        return _UNARY_OPS[type(node.op)](_eval_node(node.operand))
    if isinstance(node, ast.Name) and node.id in _CONSTS:
        return _CONSTS[node.id]
    if (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id in _FUNCS
        and not node.keywords
    ):
        return _FUNCS[node.func.id](*[_eval_node(a) for a in node.args])
    raise ValueError("unsupported expression")


@tool
def calculator(expression: str) -> str:
    """
    Evaluate a math expression exactly. Use this for any arithmetic instead
    of doing it in your head.
    Supports + - * / // % **, parentheses, pi, e, and the functions
    sqrt, sin, cos, tan, log, log10, exp, abs, round, min, max, factorial.
    Examples: "2 + 2", "sqrt(16) * 3", "(1500 * 12) / 7"
    """
    try:
        tree = ast.parse(expression.strip(), mode="eval")
        return str(_eval_node(tree))
    except ZeroDivisionError:
        return "Calculation error: division by zero"
    except Exception as e:
        return f"Calculation error: {e}"


# --------------------------------------------------------------------------
# 2. Date and time (LLMs do not know today's date)
# --------------------------------------------------------------------------

@tool
def get_current_datetime(timezone: str = "Asia/Kolkata") -> str:
    """
    Get the current date, time and weekday. Use this whenever the answer
    depends on today's date or the current time.
    timezone: an IANA name such as "Asia/Kolkata", "UTC", "America/New_York".
    """
    try:
        now = datetime.now(ZoneInfo(timezone))
    except ZoneInfoNotFoundError:
        return f"Unknown timezone '{timezone}'. Use an IANA name like 'Asia/Kolkata'."
    return now.strftime(f"%A, %d %B %Y, %H:%M:%S ({timezone}, UTC%z)")


# --------------------------------------------------------------------------
# 3. Stock price (your tool, hardened: key in params, timeout, clean errors)
# --------------------------------------------------------------------------

@tool
def get_stock_price(symbol: str) -> str:
    """
    Fetch the latest stock quote for a ticker symbol, e.g. "AAPL" or "RELIANCE.BSE".
    """
    key = os.getenv("ALPHA_VANTAGE_API_KEY")
    if not key:
        return "Stock API key is missing."
    try:
        r = requests.get(
            "https://www.alphavantage.co/query",
            params={"function": "GLOBAL_QUOTE", "symbol": symbol, "apikey": key},
            timeout=10,
        )
        r.raise_for_status()
        data = r.json()
    except requests.exceptions.RequestException as e:
        return f"Network error while fetching stock price: {e}"

    quote = data.get("Global Quote") or {}
    if not quote:
        # Alpha Vantage returns a "Note"/"Information" message when rate limited
        msg = data.get("Note") or data.get("Information") or "no data for this symbol"
        return f"Could not get a quote for {symbol}: {msg}"
    return (
        f"{quote.get('01. symbol')}: price {quote.get('05. price')}, "
        f"change {quote.get('09. change')} ({quote.get('10. change percent')}), "
        f"latest trading day {quote.get('07. latest trading day')}"
    )


# --------------------------------------------------------------------------
# 4. Long-term memory (survives across threads and restarts)
#    Stored in PostgreSQL, one list per client_id (the browser's random ID),
#    so people never see each other's memories.
# --------------------------------------------------------------------------

MAX_MEMORIES = 100      # per client, so an anonymous user cannot fill the database
MAX_FACT_LENGTH = 300


def _client_id(config: RunnableConfig | None) -> str | None:
    return (config or {}).get("configurable", {}).get("client_id")


def list_memories(client_id: str, limit: int = 50) -> list[tuple[int, str]]:
    with pool.connection() as conn:
        rows = conn.execute(
            "SELECT id, fact FROM memories WHERE client_id = %s ORDER BY id DESC LIMIT %s",
            (client_id, limit),
        ).fetchall()
    return [(r["id"], r["fact"]) for r in rows]


def memory_prompt(client_id: str | None) -> str:
    """Text for the system message: tells the model what it already knows
    about this user and how to use the memory tools."""
    rows = list_memories(client_id) if client_id else []
    known = "\n".join(f"- [id {i}] {fact}" for i, fact in rows) or "- (nothing saved yet)"
    return (
        "You are a helpful assistant with tools.\n"
        "Use save_memory when the user shares a lasting fact or preference about "
        "themselves (name, location, goals, how they like answers). Do not save "
        "passwords, API keys, or one-off details. Use forget_memory if they ask "
        "you to forget something. Do not mention these tools unless relevant.\n\n"
        f"What you currently know about the user:\n{known}"
    )


def delete_memory(client_id: str, memory_id: int) -> bool:
    """Delete one of this client's memories. True if it existed."""
    with pool.connection() as conn:
        cur = conn.execute(
            "DELETE FROM memories WHERE id = %s AND client_id = %s",
            (memory_id, client_id),
        )
    return cur.rowcount > 0


@tool
def save_memory(fact: str, config: RunnableConfig) -> str:
    """
    Save a durable fact or preference about the user so it is remembered in
    future conversations. Write it as a short standalone sentence,
    e.g. "The user lives in Ahmedabad" or "The user prefers concise answers".
    """
    client_id = _client_id(config)
    fact = fact.strip()
    if not client_id:
        return "Memory is unavailable in this context."
    if not fact:
        return "Nothing to save."
    if len(fact) > MAX_FACT_LENGTH:
        return f"That is too long to save (limit {MAX_FACT_LENGTH} characters). Shorten it."
    with pool.connection() as conn:
        if conn.execute(
            "SELECT 1 FROM memories WHERE client_id = %s AND lower(fact) = lower(%s)",
            (client_id, fact),
        ).fetchone():
            return "Already saved."
        count = conn.execute(
            "SELECT count(*) AS n FROM memories WHERE client_id = %s", (client_id,)
        ).fetchone()["n"]
        if count >= MAX_MEMORIES:
            return "Memory is full. Ask the user which saved facts to forget first."
        conn.execute(
            "INSERT INTO memories (client_id, fact) VALUES (%s, %s)", (client_id, fact)
        )
    return f"Saved: {fact}"


@tool
def forget_memory(memory_id: int, config: RunnableConfig) -> str:
    """Delete a saved memory by its id (ids are listed in your instructions)."""
    client_id = _client_id(config)
    if not client_id:
        return "Memory is unavailable in this context."
    if delete_memory(client_id, memory_id):
        return "Forgotten."
    return f"No memory with id {memory_id}."


# --------------------------------------------------------------------------
# 5. Document Q&A (one PDF per thread, kept in memory with FAISS)
#    Imports are inside functions so the app starts fast and the embedding
#    model only loads when someone actually uploads a PDF.
# --------------------------------------------------------------------------

_STORES: dict = {}       # thread_id -> FAISS index
_DOC_NAMES: dict = {}    # thread_id -> file name
_embeddings = None


def _get_embeddings():
    global _embeddings
    if _embeddings is None:
        from langchain_huggingface import HuggingFaceEmbeddings

        _embeddings = HuggingFaceEmbeddings(
            model_name="sentence-transformers/all-MiniLM-L6-v2"
        )
    return _embeddings


def index_pdf(file_bytes: bytes, file_name: str, thread_id: str) -> int:
    """Read a PDF, split it into chunks, embed and store it for this thread.
    Returns the number of chunks. Raises ValueError if no text can be read
    (for example a scanned PDF with no text layer)."""
    from langchain_community.vectorstores import FAISS
    from langchain_core.documents import Document
    from langchain_text_splitters import RecursiveCharacterTextSplitter
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(file_bytes))
    pages = [
        Document(page_content=(p.extract_text() or ""), metadata={"page": i + 1})
        for i, p in enumerate(reader.pages)
    ]
    pages = [p for p in pages if p.page_content.strip()]
    if not pages:
        raise ValueError("No readable text found in this PDF.")

    chunks = RecursiveCharacterTextSplitter(
        chunk_size=1000, chunk_overlap=150
    ).split_documents(pages)

    _STORES[thread_id] = FAISS.from_documents(chunks, _get_embeddings())
    _DOC_NAMES[thread_id] = file_name
    return len(chunks)


def has_document(thread_id: str) -> str | None:
    return _DOC_NAMES.get(thread_id)


def delete_document(thread_id: str) -> None:
    _STORES.pop(thread_id, None)
    _DOC_NAMES.pop(thread_id, None)


@tool
def search_documents(query: str, config: RunnableConfig) -> str:
    """
    Search the PDF the user uploaded in this conversation. Use this for any
    question about the document's contents. Returns the most relevant
    passages with page numbers; cite the page numbers in your answer.
    """
    thread_id = (config or {}).get("configurable", {}).get("thread_id")
    store = _STORES.get(thread_id)
    if store is None:
        return "No document has been uploaded in this conversation."
    hits = store.similarity_search(query, k=4)
    return "\n\n".join(
        f"[page {d.metadata.get('page', '?')}] {d.page_content}" for d in hits
    )
