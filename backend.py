from langgraph.graph import StateGraph,START,END
from typing import TypedDict,Annotated
from langchain_core.messages import AIMessage,HumanMessage,BaseMessage,SystemMessage,trim_messages
from langchain_groq import ChatGroq
from dotenv import load_dotenv
from langgraph.checkpoint.postgres import PostgresSaver
from langgraph.graph.message import add_messages
from langgraph.prebuilt import ToolNode,tools_condition
from langchain_tavily import TavilySearch
from langchain_core.tools import tool
from langchain_core.runnables import RunnableConfig

import requests
import os

from db import pool
from agent_tools import (
    calculator,
    get_current_datetime,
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
llm = ChatGroq(model='openai/gpt-oss-120b')


# Tools

# Search Tool
search_tool = TavilySearch(
    max_results=5,
    topic='general',
    search_depth='advanced'
)

# Weather Tool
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
