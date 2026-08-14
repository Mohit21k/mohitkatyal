from typing import List, Dict, Any
from rag_engine.config import RRF_K_CONSTANT

class RRFReranker:
    """
    Reciprocal Rank Fusion (RRF) combines search results from multiple retrieval algorithms
    (e.g., Vector Semantic Search + BM25 Keyword Search) into a single unified ranked list.
    """
    def __init__(self, k_constant: int = RRF_K_CONSTANT):
        self.k_constant = k_constant

    def rerank(
        self,
        vector_results: List[Dict[str, Any]],
        bm25_results: List[Dict[str, Any]],
        top_k: int = 5
    ) -> List[Dict[str, Any]]:
        scores: Dict[str, float] = {}
        docs_map: Dict[str, Dict[str, Any]] = {}
        vector_ranks: Dict[str, int] = {}
        bm25_ranks: Dict[str, int] = {}

        # Process Vector Results
        for rank, doc in enumerate(vector_results, start=1):
            doc_id = doc["id"]
            docs_map[doc_id] = doc
            vector_ranks[doc_id] = rank
            rrf_score = 1.0 / (self.k_constant + rank)
            scores[doc_id] = scores.get(doc_id, 0.0) + rrf_score

        # Process BM25 Results
        for rank, doc in enumerate(bm25_results, start=1):
            doc_id = doc["id"]
            if doc_id not in docs_map:
                docs_map[doc_id] = doc
            bm25_ranks[doc_id] = rank
            rrf_score = 1.0 / (self.k_constant + rank)
            scores[doc_id] = scores.get(doc_id, 0.0) + rrf_score

        # Sort documents by accumulated RRF score
        sorted_ids = sorted(scores.keys(), key=lambda doc_id: scores[doc_id], reverse=True)[:top_k]

        final_results = []
        for doc_id in sorted_ids:
            doc = docs_map[doc_id].copy()
            doc["rrf_score"] = round(scores[doc_id], 6)
            doc["vector_rank"] = vector_ranks.get(doc_id, None)
            doc["bm25_rank"] = bm25_ranks.get(doc_id, None)
            final_results.append(doc)

        return final_results
