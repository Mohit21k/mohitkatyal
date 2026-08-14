import chromadb
from chromadb.config import Settings
from pathlib import Path
from typing import List, Dict, Any, Optional
from rag_engine.config import CHROMA_PERSIST_DIR, COLLECTION_NAME
from rag_engine.document_loader import Chunk
from rag_engine.embeddings import EmbeddingEngine

class VectorStore:
    def __init__(self, persist_dir: Path = CHROMA_PERSIST_DIR, collection_name: str = COLLECTION_NAME):
        self.persist_dir = str(persist_dir)
        self.collection_name = collection_name
        self.client = chromadb.PersistentClient(path=self.persist_dir)
        self.embedding_engine = EmbeddingEngine()

        self.collection = self.client.get_or_create_collection(
            name=self.collection_name,
            metadata={"hnsw:space": "cosine"}
        )

    def add_chunks(self, chunks: List[Chunk]) -> int:
        if not chunks:
            return 0

        texts = [chunk.text for chunk in chunks]
        ids = [chunk.id for chunk in chunks]
        metadatas = [chunk.to_metadata() for chunk in chunks]
        embeddings = self.embedding_engine.embed_texts(texts)

        self.collection.upsert(
            ids=ids,
            embeddings=embeddings,
            documents=texts,
            metadatas=metadatas
        )
        return len(chunks)

    def similarity_search(self, query: str, top_k: int = 5, filter_metadata: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
        query_embedding = self.embedding_engine.embed_query(query)

        results = self.collection.query(
            query_embeddings=[query_embedding],
            n_results=top_k,
            where=filter_metadata if filter_metadata else None,
            include=["documents", "metadatas", "distances"]
        )

        formatted_results = []
        if results and results["ids"] and len(results["ids"][0]) > 0:
            for i in range(len(results["ids"][0])):
                doc_id = results["ids"][0][i]
                doc_text = results["documents"][0][i]
                metadata = results["metadatas"][0][i]
                distance = results["distances"][0][i]
                similarity_score = round(1.0 - float(distance), 4)

                formatted_results.append({
                    "id": doc_id,
                    "text": doc_text,
                    "metadata": metadata,
                    "similarity_score": similarity_score
                })

        return formatted_results

    def delete_by_source(self, source_path: str) -> int:
        results = self.collection.get(
            where={"source_path": source_path},
            include=["metadatas"]
        )
        if results and results["ids"]:
            ids_to_delete = results["ids"]
            self.collection.delete(ids=ids_to_delete)
            return len(ids_to_delete)
        return 0

    def get_all_sources(self) -> List[Dict[str, Any]]:
        results = self.collection.get(include=["metadatas"])
        if not results or not results["metadatas"]:
            return []

        sources_map = {}
        for meta in results["metadatas"]:
            path = meta.get("source_path")
            if path:
                if path not in sources_map:
                    sources_map[path] = {
                        "source_path": path,
                        "file_name": meta.get("file_name", Path(path).name),
                        "file_type": meta.get("file_type", "unknown"),
                        "chunk_count": 0
                    }
                sources_map[path]["chunk_count"] += 1

        return list(sources_map.values())

    def get_stats(self) -> Dict[str, Any]:
        count = self.collection.count()
        sources = self.get_all_sources()
        return {
            "total_chunks": count,
            "total_documents": len(sources),
            "collection_name": self.collection_name,
            "persist_directory": self.persist_dir,
            "embedding_model": self.embedding_engine.model_name
        }
