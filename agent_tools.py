"""
Tools for the agentic chatbot.

Everything here is self-contained: no other project is needed to run it.

  calculator            safe math evaluator (replaces eval)
  get_current_datetime  current date/time in any IANA timezone
  get_stock_price       Alpha Vantage quote, with timeout and error handling
  get_current_weather   OpenWeather current conditions for a city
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
import re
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
    Indian stocks use the ".BSE" suffix.
    """
    key = os.getenv("ALPHA_VANTAGE_API_KEY")
    if not key:
        return "Stock API key is missing."
    # Alpha Vantage has no NSE quotes, so look up the BSE listing instead
    symbol = re.sub(r"\.(NSE?|BO)$", ".BSE", symbol.strip().upper())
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
# 3b. Weather (OpenWeather: city name -> coordinates -> current conditions)
# --------------------------------------------------------------------------

@tool
def get_current_weather(location: str) -> str:
    """
    Get the current real-time weather for a given city or location.

    Args:
        location: City or location name, for example:
                  "London", "Mumbai", "Delhi", "New York"

    Returns:
        A formatted current weather report
    """

    OPENWEATHER_API_KEY = os.getenv("OPENWEATHER_API_KEY")

    if not OPENWEATHER_API_KEY:
        return "Weather API key is missing."

    try:
        # Step 1: Convert location name to latitude/longitude
        geo_url = "https://api.openweathermap.org/geo/1.0/direct"

        geo_params = {
            "q": location,
            "limit": 1,
            "appid": OPENWEATHER_API_KEY
        }

        geo_response = requests.get(
            geo_url,
            params=geo_params,
            timeout=10
        )

        geo_response.raise_for_status()
        geo_data = geo_response.json()

        if not geo_data:
            return f"Could not find the location: {location}"

        latitude = geo_data[0]["lat"]
        longitude = geo_data[0]["lon"]
        city_name = geo_data[0].get("name", location)
        country = geo_data[0].get("country", "")

        # Step 2: Get current weather using latitude/longitude
        weather_url = "https://api.openweathermap.org/data/2.5/weather"

        weather_params = {
            "lat": latitude,
            "lon": longitude,
            "appid": OPENWEATHER_API_KEY,
            "units": "metric"
        }

        weather_response = requests.get(
            weather_url,
            params=weather_params,
            timeout=10
        )

        weather_response.raise_for_status()
        weather_data = weather_response.json()

        # Step 3: Extract weather information
        temperature = weather_data["main"]["temp"]
        feels_like = weather_data["main"]["feels_like"]
        humidity = weather_data["main"]["humidity"]
        description = weather_data["weather"][0]["description"]
        wind_speed = weather_data["wind"]["speed"]

        return (
            f"Current weather in {city_name}, {country}:\n"
            f"Temperature: {temperature}°C\n"
            f"Feels like: {feels_like}°C\n"
            f"Conditions: {description.capitalize()}\n"
            f"Humidity: {humidity}%\n"
            f"Wind speed: {wind_speed} m/s"
        )

    except requests.exceptions.HTTPError as e:
        return f"Weather API error: {e}"

    except requests.exceptions.RequestException as e:
        return f"Network error while getting weather: {e}"

    except (KeyError, IndexError) as e:
        return f"Unexpected weather API response: {e}"

    except Exception as e:
        return f"An unexpected error occurred: {e}"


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
# 5. Document Q&A (one PDF per thread, stored in PostgreSQL with pgvector)
#    The PDF's text chunks and their embeddings live in the `document_chunks`
#    table, so an attached PDF survives restarts and redeploys.
#    Imports are inside functions so the app starts fast and the embedding
#    model only loads when someone actually uploads a PDF.
# --------------------------------------------------------------------------

EMBEDDING_MODEL = "sentence-transformers/all-MiniLM-L6-v2"   # 384 dimensions
MAX_CHUNKS = 1500   # per PDF, so one upload cannot fill the free database
_embedder = None


def _get_embedder():
    global _embedder
    if _embedder is None:
        # fastembed runs the model through ONNX, so PyTorch is not needed and
        # memory use stays small enough for a free host.
        from fastembed import TextEmbedding

        _embedder = TextEmbedding(model_name=EMBEDDING_MODEL)
    return _embedder


def _embed(texts: list[str]) -> list[str]:
    """Embeddings in pgvector's text form, e.g. '[0.1,0.2,...]'."""
    vectors = _get_embedder().embed(texts, batch_size=32)
    return ["[" + ",".join(f"{x:.6f}" for x in v.tolist()) + "]" for v in vectors]


def index_pdf(file_bytes: bytes, file_name: str, thread_id: str) -> int:
    """Read a PDF, split it into chunks, embed and store it for this thread
    (replacing any PDF already attached). Returns the number of chunks.
    Raises ValueError if no text can be read (for example a scanned PDF with
    no text layer) or the PDF is too long."""
    from langchain_text_splitters import RecursiveCharacterTextSplitter
    from pypdf import PdfReader

    splitter = RecursiveCharacterTextSplitter(chunk_size=1000, chunk_overlap=150)
    chunks: list[tuple[int, str]] = []   # (page number, text)
    for number, page in enumerate(PdfReader(io.BytesIO(file_bytes)).pages, start=1):
        text = page.extract_text() or ""
        if text.strip():
            chunks += [(number, piece) for piece in splitter.split_text(text)]
    if not chunks:
        raise ValueError("No readable text found in this PDF.")
    if len(chunks) > MAX_CHUNKS:
        raise ValueError("This PDF is too long to search. Try a shorter one.")

    # Embed first, so a failure here leaves the previous PDF untouched
    vectors = _embed([text for _, text in chunks])

    with pool.connection() as conn, conn.transaction():
        conn.execute("DELETE FROM documents WHERE thread_id = %s", (thread_id,))
        conn.execute(
            "INSERT INTO documents (thread_id, name, chunks) VALUES (%s, %s, %s)",
            (thread_id, file_name, len(chunks)),
        )
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO document_chunks (thread_id, page, content, embedding) "
                "VALUES (%s, %s, %s, %s::vector)",
                [(thread_id, page, text, vec) for (page, text), vec in zip(chunks, vectors)],
            )
    return len(chunks)


def has_document(thread_id: str) -> str | None:
    """File name of the PDF attached to this thread, or None."""
    with pool.connection() as conn:
        row = conn.execute(
            "SELECT name FROM documents WHERE thread_id = %s", (thread_id,)
        ).fetchone()
    return row["name"] if row else None


def delete_document(thread_id: str) -> None:
    """Detach the PDF (its chunks are deleted with it)."""
    with pool.connection() as conn:
        conn.execute("DELETE FROM documents WHERE thread_id = %s", (thread_id,))


@tool
def search_documents(query: str, config: RunnableConfig) -> str:
    """
    Search the PDF the user uploaded in this conversation. Use this for any
    question about the document's contents. Returns the most relevant
    passages with page numbers; cite the page numbers in your answer.
    """
    thread_id = (config or {}).get("configurable", {}).get("thread_id")
    if not thread_id or not has_document(thread_id):
        return "No document has been uploaded in this conversation."
    (query_vector,) = _embed([query])
    with pool.connection() as conn:
        rows = conn.execute(
            "SELECT page, content FROM document_chunks WHERE thread_id = %s "
            "ORDER BY embedding <=> %s::vector LIMIT 3",
            (thread_id, query_vector),
        ).fetchall()
    return "\n\n".join(f"[page {r['page']}] {r['content']}" for r in rows)
