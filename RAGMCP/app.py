import os
import sys
import json
from pathlib import Path
from fastapi import FastAPI, HTTPException, Body
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import Optional, List, Dict, Any

# Ensure project root is in sys.path
BASE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE_DIR))

from rag_engine.rag_service import RAGService
from mcp_server.server import mcp

app = FastAPI(
    title="Developer Knowledge Base RAG & MCP Server",
    description="Interactive Web Application & MCP Server for RAG learning.",
    version="1.0.0"
)

# Enable CORS for local testing
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Initialize RAG Service Singleton
rag_service = RAGService()

# Automatically ingest sample_data on startup if collection is empty
@app.on_event("startup")
def startup_event():
    stats = rag_service.vector_store.get_stats()
    if stats["total_chunks"] == 0:
        sample_path = BASE_DIR / "sample_data"
        if sample_path.exists():
            print(f"[Startup] Ingesting sample data from {sample_path}...")
            rag_service.ingest_path(str(sample_path))

# Pydantic Schemas
class IngestRequest(BaseModel):
    path: str = Field(..., description="File or directory path to ingest.")

class SearchRequest(BaseModel):
    query: str = Field(..., description="Search query string.")
    mode: str = Field("hybrid", description="Search mode: 'vector', 'bm25', or 'hybrid'")
    top_k: int = Field(5, description="Number of results to retrieve.")

class RAGQueryRequest(BaseModel):
    query: str = Field(..., description="Question to answer using RAG context.")
    top_k: int = Field(4, description="Number of retrieved chunks to include in context.")

class MCPToolInvokeRequest(BaseModel):
    tool_name: str
    arguments: Dict[str, Any] = {}

# ==============================================================================
# RAG API ENDPOINTS
# ==============================================================================

@app.get("/api/stats")
def get_stats():
    return rag_service.vector_store.get_stats()

@app.get("/api/documents")
def get_documents():
    return rag_service.vector_store.get_all_sources()

@app.post("/api/ingest")
def ingest_data(req: IngestRequest):
    try:
        res = rag_service.ingest_path(req.path)
        return res
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

@app.post("/api/search")
def search_kb(req: SearchRequest):
    if req.mode == "vector":
        return {"mode": "vector", "results": rag_service.vector_search(req.query, top_k=req.top_k)}
    elif req.mode == "bm25":
        return {"mode": "bm25", "results": rag_service.bm25_search(req.query, top_k=req.top_k)}
    else:  # hybrid
        return {"mode": "hybrid", "results": rag_service.hybrid_search(req.query, top_k=req.top_k)}

@app.post("/api/ask")
def ask_rag_pipeline(req: RAGQueryRequest):
    return rag_service.generate_answer(req.query, top_k=req.top_k)

# ==============================================================================
# MCP PROTOCOL INSPECTOR ENDPOINTS
# ==============================================================================

@app.get("/api/mcp/tools")
def list_mcp_tools():
    """Returns metadata of tools registered on the FastMCP server."""
    tools_data = [
        {"name": "ingest_knowledge_base", "description": "Ingests a local file or directory into vector store."},
        {"name": "semantic_search", "description": "Performs dense vector similarity search."},
        {"name": "hybrid_search", "description": "Performs RRF Vector + BM25 keyword search."},
        {"name": "ask_rag", "description": "Executes full RAG query pipeline with citations."},
        {"name": "list_indexed_documents", "description": "Lists all indexed document sources."}
    ]
    return tools_data

@app.get("/api/mcp/resources")
def list_mcp_resources():
    """Returns metadata of resources registered on the FastMCP server."""
    resources_data = [
        {"uri": "rag://stats", "name": "System Statistics", "description": "Real-time index metrics."},
        {"uri": "rag://sources", "name": "Indexed Sources", "description": "List of indexed files and chunk counts."}
    ]
    return resources_data

@app.get("/api/mcp/prompts")
def list_mcp_prompts():
    """Returns metadata of prompts registered on the FastMCP server."""
    prompts_data = [
        {"name": "explain_code_architecture", "description": "Template to explain code architecture using RAG context."}
    ]
    return prompts_data

@app.post("/api/mcp/invoke-tool")
def invoke_mcp_tool(req: MCPToolInvokeRequest):
    """Simulates MCP Tool execution for testing in the Web UI."""
    name = req.tool_name
    args = req.arguments

    if name == "ingest_knowledge_base":
        path = args.get("path", "")
        return json.loads(rag_service.ingest_path(path) if path else {"error": "Missing path"})
    elif name == "semantic_search":
        query = args.get("query", "")
        top_k = int(args.get("top_k", 5))
        return rag_service.vector_search(query, top_k=top_k)
    elif name == "hybrid_search":
        query = args.get("query", "")
        top_k = int(args.get("top_k", 5))
        return rag_service.hybrid_search(query, top_k=top_k)
    elif name == "ask_rag":
        query = args.get("query", "")
        top_k = int(args.get("top_k", 4))
        return rag_service.generate_answer(query, top_k=top_k)
    elif name == "list_indexed_documents":
        return rag_service.vector_store.get_all_sources()
    else:
        raise HTTPException(status_code=404, detail=f"MCP Tool '{name}' not found")

from fastapi.responses import FileResponse

# Serve root dashboard UI and static assets
static_dir = BASE_DIR / "web_ui" / "static"
if static_dir.exists():
    app.mount("/static", StaticFiles(directory=str(static_dir)), name="static")

    @app.get("/")
    def read_root():
        return FileResponse(static_dir / "index.html")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app:app", host="0.0.0.0", port=8000, reload=True)
