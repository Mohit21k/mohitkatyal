import os
import requests
from pathlib import Path
from typing import List, Dict, Any, Optional
from rag_engine.config import DEFAULT_TOP_K, GEMINI_API_KEY, OPENAI_API_KEY
from rag_engine.document_loader import SmartDocumentLoader
from rag_engine.vector_store import VectorStore
from rag_engine.bm25_search import BM25SearchEngine
from rag_engine.reranker import RRFReranker

class RAGService:
    def __init__(self):
        self.loader = SmartDocumentLoader()
        self.vector_store = VectorStore()
        self.bm25_engine = BM25SearchEngine()
        self.reranker = RRFReranker()
        self._refresh_bm25_index()

    def _refresh_bm25_index(self):
        """Build/Refresh BM25 in-memory index from ChromaDB store."""
        all_docs = self.vector_store.collection.get(include=["documents", "metadatas"])
        if all_docs and all_docs["ids"]:
            docs_list = []
            for i in range(len(all_docs["ids"])):
                docs_list.append({
                    "id": all_docs["ids"][0] if isinstance(all_docs["ids"][0], list) else all_docs["ids"][i],
                    "text": all_docs["documents"][i],
                    "metadata": all_docs["metadatas"][i]
                })
            self.bm25_engine.index_documents(docs_list)

    def ingest_path(self, path_str: str) -> Dict[str, Any]:
        path = Path(path_str).resolve()
        if not path.exists():
            raise FileNotFoundError(f"Path does not exist: {path_str}")

        if path.is_file():
            chunks = self.loader.load_file(str(path))
        else:
            chunks = self.loader.load_directory(str(path))

        count = self.vector_store.add_chunks(chunks)
        self._refresh_bm25_index()

        return {
            "path": str(path),
            "chunks_ingested": count,
            "status": "success"
        }

    def vector_search(self, query: str, top_k: int = DEFAULT_TOP_K) -> List[Dict[str, Any]]:
        return self.vector_store.similarity_search(query, top_k=top_k)

    def bm25_search(self, query: str, top_k: int = DEFAULT_TOP_K) -> List[Dict[str, Any]]:
        return self.bm25_engine.search(query, top_k=top_k)

    def hybrid_search(self, query: str, top_k: int = DEFAULT_TOP_K) -> List[Dict[str, Any]]:
        v_results = self.vector_search(query, top_k=top_k * 2)
        b_results = self.bm25_search(query, top_k=top_k * 2)
        return self.reranker.rerank(v_results, b_results, top_k=top_k)

    def generate_answer(self, query: str, top_k: int = DEFAULT_TOP_K) -> Dict[str, Any]:
        retrieved_chunks = self.hybrid_search(query, top_k=top_k)

        if not retrieved_chunks:
            return {
                "query": query,
                "answer": "No relevant context found in the indexed knowledge base. Please ingest documents first.",
                "citations": [],
                "retrieved_chunks": []
            }

        # Build Context Block with line citations
        context_blocks = []
        citations = []
        for i, chunk in enumerate(retrieved_chunks, start=1):
            meta = chunk["metadata"]
            file_name = meta.get("file_name", "document")
            start_line = meta.get("start_line", 1)
            end_line = meta.get("end_line", 1)
            source_path = meta.get("source_path", "")

            citation_str = f"[{i}] {file_name} (Lines {start_line}-{end_line})"
            citations.append({
                "citation_id": i,
                "file_name": file_name,
                "source_path": source_path,
                "start_line": start_line,
                "end_line": end_line,
                "rrf_score": chunk.get("rrf_score")
            })

            context_blocks.append(
                f"--- SOURCE {citation_str} ---\n{chunk['text']}\n"
            )

        context_str = "\n".join(context_blocks)

        # Attempt to synthesize answer via Gemini or OpenAI if API keys exist
        answer = self._synthesize_with_llm(query, context_str, citations)

        return {
            "query": query,
            "answer": answer,
            "citations": citations,
            "retrieved_chunks": retrieved_chunks
        }

    def _synthesize_with_llm(self, query: str, context: str, citations: List[Dict[str, Any]]) -> str:
        prompt = (
            f"You are an expert Developer Assistant grounded strictly in the provided Context.\n"
            f"Answer the user query accurately using ONLY the information in the context below.\n"
            f"Include citation numbers like [1], [2] when referring to information from sources.\n\n"
            f"CONTEXT:\n{context}\n\n"
            f"USER QUERY: {query}\n\n"
            f"ANSWER:"
        )

        from dotenv import load_dotenv
        from rag_engine.config import BASE_DIR
        load_dotenv(BASE_DIR / ".env", override=True)

        gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
        openai_key = os.getenv("OPENAI_API_KEY", "").strip()

        # Try Gemini API if key is present
        if gemini_key:
            try:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key={gemini_key}"
                payload = {"contents": [{"parts": [{"text": prompt}]}]}
                res = requests.post(url, json=payload, timeout=12)
                if res.status_code == 200:
                    data = res.json()
                    return data["candidates"][0]["content"]["parts"][0]["text"]
                else:
                    print(f"[LLM Warning] Gemini returned HTTP {res.status_code}: {res.text}")
            except Exception as e:
                print(f"[LLM Error] Gemini call failed: {e}")

        # Try OpenAI API if key is present
        if openai_key:
            try:
                url = "https://api.openai.com/v1/chat/completions"
                headers = {"Authorization": f"Bearer {openai_key}", "Content-Type": "application/json"}
                payload = {
                    "model": "gpt-4o-mini",
                    "messages": [{"role": "user", "content": prompt}],
                    "temperature": 0.2
                }
                res = requests.post(url, headers=headers, json=payload, timeout=12)
                if res.status_code == 200:
                    data = res.json()
                    return data["choices"][0]["message"]["content"]
                else:
                    print(f"[LLM Warning] OpenAI returned HTTP {res.status_code}: {res.text}")
            except Exception as e:
                print(f"[LLM Error] OpenAI call failed: {e}")

        # Structured Offline / Local Synthesizer Fallback
        citation_summary = "\n".join(
            [f"- **[{c['citation_id']}] {c['file_name']}** (Lines {c['start_line']}-{c['end_line']})" for c in citations]
        )

        first_chunk_preview = citations[0] if citations else None
        top_source_name = first_chunk_preview['file_name'] if first_chunk_preview else "indexed files"

        return (
            f"### Grounded Response for: *\"{query}\"*\n\n"
            f"Based on the indexed developer knowledge base, relevant information was retrieved from **{top_source_name}**.\n\n"
            f"#### Key Findings:\n"
            f"- **Context Retrieved**: Successfully matched {len(citations)} relevant chunk(s) using Hybrid RRF (Vector Semantic + BM25 Keyword) search.\n"
            f"- **Source Locations**:\n{citation_summary}\n\n"
            f"> *Note: Running in offline zero-key mode. For dynamic LLM answer generation, set your `GEMINI_API_KEY` or `OPENAI_API_KEY` in environment variables.*"
        )
