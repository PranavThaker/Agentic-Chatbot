from langgraph.graph import StateGraph,START,END
from typing import TypedDict,Annotated
from langchain_core.messages import AIMessage,HumanMessage,BaseMessage,SystemMessage,ToolMessage,trim_messages
from langchain_core.messages.utils import count_tokens_approximately
from langchain_groq import ChatGroq
from dotenv import load_dotenv
from langgraph.checkpoint.postgres import PostgresSaver
from langgraph.graph.message import add_messages
from langgraph.prebuilt import ToolNode,tools_condition
from langchain_tavily import TavilySearch
from langchain_core.runnables import RunnableConfig

import os

from db import pool
from agent_tools import (
    calculator,
    get_current_datetime,
    get_current_weather,
    get_stock_price,
    save_memory,
    forget_memory,
    search_documents,
    memory_prompt,
)

load_dotenv()

# Fail early with a clear message instead of a cryptic error on the first request
if not os.getenv("GROQ_API_KEY"):
    raise RuntimeError(
        "GROQ_API_KEY is missing. Copy .env.example to .env and add your key."
    )

# LLM
# A timeout and a few retries, so a slow or hung provider fails with a clear
# error instead of leaving the chat stream open forever. Override in .env.
llm = ChatGroq(
    model=os.getenv("LLM_MODEL", "openai/gpt-oss-120b"),
    timeout=float(os.getenv("LLM_TIMEOUT", "60")),
    max_retries=int(os.getenv("LLM_MAX_RETRIES", "2")),
)


# Tools

# Search Tool
search_tool = TavilySearch(
    max_results=3,
    topic='general',
    search_depth='advanced'
)

# Binding Tools
tools = [
    get_current_weather,
    search_tool,
    get_stock_price,
    calculator,
    get_current_datetime,
    save_memory,
    forget_memory,
    search_documents,
]
llm_with_tool = llm.bind_tools(tools)

# The free Groq plan allows only a few thousand tokens per minute, and every step
# of the agent loop resends the whole conversation. So keep what is sent small:
# - only as many recent messages as fit in a token budget
# - tool results (search pages, PDF passages) cut to a size cap, and cut much
#   shorter once the turn that used them is over
# Besides this history, every request also carries the system prompt and the
# tool definitions (about 2,000 tokens), and the model's own reply.
CONTEXT_TOKENS = int(os.getenv("CONTEXT_TOKENS", "2500"))   # estimated, 4 characters = 1 token
MAX_TOOL_CHARS = 3200        # a tool result used in the current turn
OLD_TOOL_CHARS = 200         # the same result in later turns


def _shrink_tool_results(messages: list[BaseMessage]) -> list[BaseMessage]:
    """Copy of the messages with long tool results shortened (the saved
    conversation is not changed, only what is sent to the model)."""
    last_human = max(
        (i for i, m in enumerate(messages) if isinstance(m, HumanMessage)), default=-1
    )
    out = []
    for i, m in enumerate(messages):
        if isinstance(m, ToolMessage):
            limit = OLD_TOOL_CHARS if i < last_human else MAX_TOOL_CHARS
            text = m.content if isinstance(m.content, str) else str(m.content)
            if len(text) > limit:
                m = m.model_copy(update={"content": text[:limit] + " ...[shortened]"})
        out.append(m)
    return out


# State
class ChatState(TypedDict):
    messages:Annotated[list[BaseMessage],add_messages]

# Node 1
def chat_node(state:ChatState, config:RunnableConfig):
    """LLM node that may answer or request a tool call"""
    # The system message is rebuilt every turn (so new memories show up) and
    # is not stored in the checkpoint.
    # Only the most recent messages that fit the token budget are sent, so long
    # chats keep working instead of exceeding the model's rate limit. The window
    # always starts on a user message, which keeps tool calls paired with their
    # results. If even the latest message and its tool results do not fit, send
    # just the current turn rather than the whole conversation.
    shrunk = _shrink_tool_results(state['messages'])
    history = trim_messages(
        shrunk,
        strategy="last",
        token_counter=count_tokens_approximately,
        max_tokens=CONTEXT_TOKENS,
        start_on="human",
        include_system=False,
    )
    if not history:
        last_human = max(
            (i for i, m in enumerate(shrunk) if isinstance(m, HumanMessage)), default=0
        )
        history = shrunk[last_human:]
    messages = [SystemMessage(content=memory_prompt(config.get('configurable', {}).get('client_id')))] + history
    response = llm_with_tool.invoke(messages)
    return {'messages':[response]}

# Node 2
tool_node=ToolNode(tools) 

# Checkpointer
# Conversations are stored in PostgreSQL. setup() creates LangGraph's tables the
# first time and does nothing afterwards.
checkpoint = PostgresSaver(pool)
checkpoint.setup()

# Graph
graph = StateGraph(ChatState)

# Nodes
graph.add_node("chat_node",chat_node)
graph.add_node('tools',tool_node)

# Edges
graph.add_edge(START,'chat_node')
graph.add_conditional_edges('chat_node',tools_condition)
graph.add_edge('tools','chat_node')

chatbot = graph.compile(checkpointer=checkpoint)


def delete_thread(thread_id: str) -> None:
    """Remove a conversation's saved messages."""
    checkpoint.delete_thread(thread_id)
