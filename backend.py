from langgraph.graph import StateGraph,START,END
from typing import TypedDict,Annotated
from langchain_core.messages import AIMessage,HumanMessage,BaseMessage,SystemMessage,trim_messages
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
    model='openai/gpt-oss-120b',
    timeout=float(os.getenv("LLM_TIMEOUT", "60")),
    max_retries=int(os.getenv("LLM_MAX_RETRIES", "2")),
)


# Tools

# Search Tool
search_tool = TavilySearch(
    max_results=5,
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

# Maximum number of recent messages sent to the model on each turn
MAX_CONTEXT_MESSAGES = 40

# State 
class ChatState(TypedDict):
    messages:Annotated[list[BaseMessage],add_messages]

# Node 1
def chat_node(state:ChatState, config:RunnableConfig):
    """LLM node that may answer or request a tool call"""
    # The system message is rebuilt every turn (so new memories show up) and
    # is not stored in the checkpoint.
    # Only the most recent messages are sent to the model, so long chats keep
    # working instead of exceeding the context / rate limits. The window always
    # starts on a user message, which keeps tool calls paired with their results.
    history = trim_messages(
        state['messages'],
        strategy="last",
        token_counter=len,          # count messages, not tokens
        max_tokens=MAX_CONTEXT_MESSAGES,
        start_on="human",
        include_system=False,
    ) or state['messages']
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
