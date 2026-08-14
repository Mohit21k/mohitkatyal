# Model Context Protocol (MCP) Deep Dive Guide

Welcome! This guide explains how **Model Context Protocol (MCP)** standardizes context delivery to AI models.

---

## 1. What is MCP?

Developed as an open standard, **Model Context Protocol (MCP)** acts as a universal adapter between AI Applications (MCP Clients like Claude Desktop, Cursor, Antigravity) and Data Systems (MCP Servers like our Developer Knowledge Base).

Before MCP, every developer wrote custom plugin formats for different LLM interfaces. MCP standardizes this with three primitives:

```
+------------------+                    +--------------------+
|    MCP Client    |  <-- Stdio / SSE -> |     MCP Server     |
| (Claude / IDE)   |                    | (Python FastMCP)   |
+------------------+                    +--------------------+
                                               |
                               +---------------+---------------+
                               |               |               |
                               v               v               v
                           [ TOOLS ]      [ RESOURCES ]   [ PROMPTS ]
```

---

## 2. The 3 MCP Primitives Explained

### 1. Tools (Executable Functions)
Tools are functions an AI model can decide to invoke to take action or fetch dynamic data.
In `mcp_server/server.py`:
```python
@mcp.tool()
def ask_rag(query: str, top_k: int = 4) -> str:
    """Executes full RAG query pipeline with citations."""
    return service.generate_answer(query, top_k=top_k)
```

### 2. Resources (Read-Only Context URIs)
Resources are structured contextual data endpoints (like file attachments or dynamic metrics) identified by custom URIs (`rag://stats`, `rag://sources`).
```python
@mcp.resource("rag://stats")
def get_kb_stats() -> str:
    return json.dumps(service.vector_store.get_stats())
```

### 3. Prompts (Pre-packaged Prompt Templates)
Prompts are reusable prompt engineering patterns exposed to users or clients.
```python
@mcp.prompt()
def explain_code_architecture(topic: str) -> str:
    return f"Please explain the architecture of {topic}..."
```

---

## 3. How to Connect This MCP Server to Claude Desktop / Antigravity / Cursor

Add the following to your MCP client configuration (e.g. `claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "developer-rag-kb": {
      "command": "/Users/mohitkatyal/RAGMCP/venv/bin/python3",
      "args": [
        "/Users/mohitkatyal/RAGMCP/mcp_server/server.py"
      ]
    }
  }
}
```

Once connected, your AI assistant can directly invoke `ask_rag`, search vector embeddings, and inspect system stats in real time!
