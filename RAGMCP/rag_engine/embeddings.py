from typing import List
from sentence_transformers import SentenceTransformer
from rag_engine.config import EMBEDDING_MODEL_NAME

class EmbeddingEngine:
    """
    Wrapper for generating dense vector embeddings using SentenceTransformers.
    Lazy loads model to ensure fast startup.
    """
    def __init__(self, model_name: str = EMBEDDING_MODEL_NAME):
        self.model_name = model_name
        self._model = None

    @property
    def model(self) -> SentenceTransformer:
        if self._model is None:
            print(f"[EmbeddingEngine] Loading model '{self.model_name}'...")
            self._model = SentenceTransformer(self.model_name)
        return self._model

    def embed_texts(self, texts: List[str]) -> List[List[float]]:
        if not texts:
            return []
        embeddings = self.model.encode(texts, show_progress_bar=False, convert_to_numpy=True)
        return embeddings.tolist()

    def embed_query(self, query: str) -> List[float]:
        embedding = self.model.encode(query, show_progress_bar=False, convert_to_numpy=True)
        return embedding.tolist()
