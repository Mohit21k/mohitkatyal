# System Architecture Overview

This project implements a hybrid **RAG (Retrieval-Augmented Generation)** knowledge system integrated with **Model Context Protocol (MCP)**.

## Core Components

### 1. Ingestion & Smart Chunking
- Documents (Markdown, Python, JSON) are split into logical chunks.
- Code files use function/class boundary splitting to keep functions contiguous.
- Every chunk preserves line metadata (`start_line`, `end_line`) and source file paths.

### 2. Hybrid Retrieval (Vector + BM25)
- **Vector Search**: Uses `SentenceTransformers` (`all-MiniLM-L6-v2`) and `ChromaDB` for cosine similarity semantic matching.
- **Keyword Search**: Uses `Rank-BM25` for exact token matches (e.g. `verify_token`, `generate_token`).
- **Reciprocal Rank Fusion (RRF)**: Merges vector and BM25 search rankings using the formula:
  $$RRF\_Score(d) = \sum_{m \in M} \frac{1}{k + r_m(d)}$$
  where $k=60$ and $r_m(d)$ is document rank in system $m$.

### 3. Model Context Protocol (MCP) Interface
- Exposes tools: `ingest_knowledge_base`, `semantic_search`, `hybrid_search`, `ask_rag`.
- Exposes resources: `rag://stats`, `rag://sources`.
- Exposes prompts: `explain_code_architecture`.
