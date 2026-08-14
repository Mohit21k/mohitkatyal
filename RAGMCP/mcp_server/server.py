"""
Model Context Protocol (MCP) Server for Developer Knowledge Base RAG.
Exposes Tools, Resources, and Prompts to standard MCP clients (Claude Desktop, IDEs, Web UI).
"""
import sys
import json
from pathlib import Path

# Add project root to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from mcp.server.mcpserver import MCPServer
from rag_engine.rag_service import RAGService

# Initialize MCPServer instance
mcp = MCPServer("Developer RAG Knowledge Base")

# Lazy-loaded RAG Service singleton
_rag_service = None

def get_rag_service() -> RAGService:
    global _rag_service
    if _rag_service is None:
        _rag_service = RAGService()
    return _rag_service

# ==============================================================================
# MCP TOOLS (Executable Actions)
# ==============================================================================

@mcp.tool()
def ingest_knowledge_base(path: str) -> str:
    """
    Ingests a local file or directory into the RAG vector store.
    
    Args:
        path: Absolute or relative file/folder path to ingest.
    """
    try:
        service = get_rag_service()
        result = service.ingest_path(path)
        return json.dumps(result, indent=2)
    except Exception as e:
        return json.dumps({"status": "error", "message": str(e)})

@mcp.tool()
def semantic_search(query: str, top_k: int = 5) -> str:
    """
    Performs dense vector semantic search against indexed knowledge base.
    
    Args:
        query: Conceptual search query text.
        top_k: Number of top results to return (default 5).
    """
    try:
        service = get_rag_service()
        results = service.vector_search(query, top_k=top_k)
        return json.dumps(results, indent=2)
    except Exception as e:
        return json.dumps({"status": "error", "message": str(e)})

@mcp.tool()
def hybrid_search(query: str, top_k: int = 5) -> str:
    """
    Performs Hybrid Search combining Vector Similarity + BM25 Keyword Search via RRF.
    
    Args:
        query: Search query text.
        top_k: Number of top reranked results to return.
    """
    try:
        service = get_rag_service()
        results = service.hybrid_search(query, top_k=top_k)
        return json.dumps(results, indent=2)
    except Exception as e:
        return json.dumps({"status": "error", "message": str(e)})

@mcp.tool()
def ask_rag(query: str, top_k: int = 4) -> str:
    """
    Full RAG Pipeline: Retrieves relevant context & generates grounded answer with citations.
    
    Args:
        query: Question to ask about the codebase or documentation.
        top_k: Number of context chunks to retrieve.
    """
    try:
        service = get_rag_service()
        answer_data = service.generate_answer(query, top_k=top_k)
        return json.dumps(answer_data, indent=2)
    except Exception as e:
        return json.dumps({"status": "error", "message": str(e)})

@mcp.tool()
def list_indexed_documents() -> str:
    """
    Lists all documents currently indexed in the vector database.
    """
    try:
        service = get_rag_service()
        sources = service.vector_store.get_all_sources()
        return json.dumps(sources, indent=2)
    except Exception as e:
        return json.dumps({"status": "error", "message": str(e)})

# ==============================================================================
# MCP RESOURCES (Read-only Context Data URIs)
# ==============================================================================

@mcp.resource("rag://stats")
def get_kb_stats() -> str:
    """
    Real-time statistics of the indexed knowledge base.
    """
    try:
        service = get_rag_service()
        stats = service.vector_store.get_stats()
        return json.dumps(stats, indent=2)
    except Exception as e:
        return json.dumps({"status": "error", "message": str(e)})

@mcp.resource("rag://sources")
def get_kb_sources() -> str:
    """
    Summary list of indexed source file paths and chunk counts.
    """
    try:
        service = get_rag_service()
        sources = service.vector_store.get_all_sources()
        return json.dumps(sources, indent=2)
    except Exception as e:
        return json.dumps({"status": "error", "message": str(e)})

# ==============================================================================
# MCP PROMPTS (Pre-defined Prompt Templates)
# ==============================================================================

@mcp.prompt()
def explain_code_architecture(topic: str) -> str:
    """
    Standardized prompt template to request architectural explanation from RAG context.
    """
    return f"""Please explain the architecture and key components related to '{topic}' based on the indexed codebase.

Use the `ask_rag` tool to retrieve context for '{topic}', and include source citations (files and line numbers) in your response."""

if __name__ == "__main__":
    print("[MCP Server] Starting stdio server...", file=sys.stderr)
    mcp.run()
