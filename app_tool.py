from agentic_chatbot_tool_backend import chatbot,get_all_threads
from agent_tools import index_pdf,has_document
from langchain_core.messages import HumanMessage,AIMessage,AIMessageChunk
import uuid
import streamlit as st




def generate_thread_id():
    return str(uuid.uuid4())

def add_thread(thread_id):
    if thread_id not in st.session_state['chat_threads']:
        st.session_state['chat_threads'].append(thread_id)
        
def reset_chat():
    st.session_state['thread_id']=generate_thread_id()
    st.session_state['message_history']=[]
    add_thread(st.session_state['thread_id'])
    
def load_conversation(thread_id):
    
    state = chatbot.get_state(
        config={
            "configurable":{
                "thread_id":thread_id
            }
        }
    )
    
    return state.values.get('messages',[])
    

st.title('Agentic chatbot with langgraph')

# Creating a list for storing all conversations thread IDs
if 'chat_threads' not in st.session_state:
    st.session_state['chat_threads']=get_all_threads()

# Create message history when the app runs for the first time
if 'message_history' not in st.session_state:
    st.session_state['message_history']=[]
    
# Creating a thread ID when the app runs for the first time 
if 'thread_id' not in st.session_state:
    st.session_state['thread_id'] = generate_thread_id()
    add_thread(st.session_state['thread_id'])


    
st.sidebar.title("My Conversations")

if st.sidebar.button("New Chat"):
    
    reset_chat()
    st.rerun()


# Display all the old conversations 

for thread_id in st.session_state['chat_threads'][::-1]:
    
    # Create one sidebar button for every conversation
    if st.sidebar.button(
        str(thread_id),
        key = thread_id
    ):
        st.session_state['thread_id'] = thread_id
        
        messages = load_conversation(thread_id)
        
        temp_messages = []
        
        for message in messages:
            
            if isinstance(message,HumanMessage):
                role="user"
            
            elif isinstance(message,AIMessage):
                if not message.content:
                    continue  # tool-call turn, nothing to show
                role="assistant"
            
            else:
                continue
            
            temp_messages.append({
                "role":role,
                "content":message.content
            })
            
        st.session_state['message_history'] = temp_messages
        
        st.rerun()

# PDF upload: the document is attached to the current thread
st.sidebar.divider()
uploaded = st.sidebar.file_uploader(
    "Chat with a PDF", type="pdf", key=f"pdf_{st.session_state['thread_id']}"
)
if uploaded is not None:
    key = f"{st.session_state['thread_id']}:{uploaded.name}:{uploaded.size}"
    if st.session_state.get('indexed_key') != key:
        with st.sidebar.status("Reading PDF..."):
            try:
                n = index_pdf(uploaded.getvalue(), uploaded.name, st.session_state['thread_id'])
                st.session_state['indexed_key'] = key
                st.sidebar.success(f"Indexed {n} chunks. Ask about it.")
            except ValueError as e:
                st.sidebar.error(str(e))
doc_name = has_document(st.session_state['thread_id'])
if doc_name:
    st.sidebar.caption(f"Document in this chat: {doc_name}")

for message in st.session_state['message_history']:
    with st.chat_message(message['role']):
        st.markdown(message['content'])



user_input = st.chat_input("Type Here")

if user_input:
    st.session_state['message_history'].append({'role':'user','content':user_input})
    with st.chat_message('user'):
        st.markdown(user_input)
        
    config = {
            "configurable":{
                "thread_id":st.session_state['thread_id']
            },
            "metadata":{
                "thread_id":st.session_state['thread_id']
            },
        "run_name":"chat_trace"
        }

    with st.chat_message("assistant"):
        tool_box = st.container()

        def stream_reply():
            for chunk, metadata in chatbot.stream(
                {"messages": [HumanMessage(content=user_input)]},
                config=config,
                stream_mode="messages"
            ):
                if not isinstance(chunk, AIMessageChunk):
                    continue  # skip tool results
                for call in chunk.tool_call_chunks:
                    if call.get("name"):  # the name arrives once per call
                        tool_box.caption(f"Using tool: `{call['name']}`")
                if chunk.content:
                    yield chunk.content

        ai_message = st.write_stream(stream_reply())

    st.session_state['message_history'].append({
        'role': 'assistant',
        'content': ai_message
    })