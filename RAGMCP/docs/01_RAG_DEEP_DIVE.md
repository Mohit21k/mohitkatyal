# Retrieval-Augmented Generation (RAG) Deep Dive Guide

Welcome! This guide explains how **RAG (Retrieval-Augmented Generation)** works step-by-step using the code in this repository as your learning playground.

---

## 1. What is RAG and Why Do We Need It?

Large Language Models (LLMs) have two major limitations:
1. **Knowledge Cutoff & Private Data**: LLMs do not know about your local private codebase, company docs, or real-time database.
2. **Context Window & Hallucinations**: Passing entire multi-megabyte repositories into LLM prompts exceeds context limits and causes hallucinations.

**RAG solves this** by dynamically retrieving *only the relevant snippets* from a vector database and injecting them into the prompt as grounded facts before generating the response.

---

## 2. The 5 Stages of the RAG Architecture

```
[ Raw Documents ]
        |
        v
 1. Smart Chunking   ==> Split text into code/header-aware blocks
        |
        v
 2. Embeddings       ==> Convert text blocks to dense vector numbers
        |
        v
 3. Vector DB Store  ==> Store vectors + line metadata in ChromaDB
        |
        v
 4. Hybrid Retrieval ==> Query with Dense Vector Search + BM25 Keyword Search
        |
        v
 5. RRF & Reranking  ==> Combine rankings with Reciprocal Rank Fusion
        |
        v
 6. LLM Synthesis    ==> Generate grounded answer with line citations
```

### Stage 1: Smart Chunking (`rag_engine/document_loader.py`)
- Standard character splitters cut functions or headers in half.
- Our `SmartDocumentLoader` checks for Markdown headers (`#`) and code boundaries (`def`, `class`, `export`).
- Preserves `start_line`, `end_line`, and `source_path` metadata for citation tracking.

### Stage 2 & 3: Embeddings & Vector Store (`rag_engine/embeddings.py` & `vector_store.py`)
- Embeddings transform words into mathematical vectors:
  $$E(\text{"auth token"}) = [0.024, -0.119, 0.482, \dots]$$
- We use `sentence-transformers/all-MiniLM-L6-v2` (384 dimensions) and store them in persistent `ChromaDB`.

### Stage 4 & 5: Hybrid Search & RRF Reranking (`rag_engine/bm25_search.py` & `reranker.py`)
- **Vector Search** catches conceptual matches ("login security").
- **BM25 Search** catches exact code symbols (`verify_token()`).
- **Reciprocal Rank Fusion (RRF)** combines both using:
  $$RRF\_Score(d) = \frac{1}{60 + rank_{vector}(d)} + \frac{1}{60 + rank_{bm25}(d)}$$

---

## 3. Hands-On Verification
You can test this live in the **Hybrid Search Inspector** tab of the Web UI (`http://localhost:8000`) or by calling the python RAG service directly:

```python
from rag_engine.rag_service import RAGService

service = RAGService()
service.ingest_path("sample_data")
results = service.hybrid_search("how is JWT verified?", top_k=3)

for doc in results:
    print(doc["metadata"]["file_name"], doc["rrf_score"])
```
