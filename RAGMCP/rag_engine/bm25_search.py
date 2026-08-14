import re
from typing import List, Dict, Any
from rank_bm25 import BM25Okapi

class BM25SearchEngine:
    def __init__(self):
        self.bm25: Optional[BM25Okapi] = None
        self.documents: List[Dict[str, Any]] = []

    def tokenize(self, text: str) -> List[str]:
        # Split on non-alphanumeric characters while preserving code symbols
        tokens = re.findall(r"\w+", text.lower())
        return tokens

    def index_documents(self, documents: List[Dict[str, Any]]):
        """
        documents must be list of dicts with 'id', 'text', 'metadata'.
        """
        self.documents = documents
        if not documents:
            self.bm25 = None
            return

        corpus = [self.tokenize(doc["text"]) for doc in documents]
        self.bm25 = BM25Okapi(corpus)

    def search(self, query: str, top_k: int = 5) -> List[Dict[str, Any]]:
        if not self.bm25 or not self.documents:
            return []

        query_tokens = self.tokenize(query)
        if not query_tokens:
            return []

        scores = self.bm25.get_scores(query_tokens)
        top_indices = sorted(range(len(scores)), key=lambda i: scores[i], reverse=True)[:top_k]

        results = []
        for idx in top_indices:
            score = scores[idx]
            if score > 0:
                doc = self.documents[idx].copy()
                doc["bm25_score"] = round(float(score), 4)
                results.append(doc)

        return results
