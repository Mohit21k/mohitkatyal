import sys
import unittest
from pathlib import Path

# Add parent directory to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from rag_engine.document_loader import SmartDocumentLoader, Chunk
from rag_engine.reranker import RRFReranker
from rag_engine.rag_service import RAGService

class TestRAGEngine(unittest.TestCase):
    def setUp(self):
        self.loader = SmartDocumentLoader(chunk_size=200, chunk_overlap=40)
        self.reranker = RRFReranker()

    def test_document_loader_chunking(self):
        sample_path = Path(__file__).resolve().parent.parent / "sample_data" / "codebase" / "auth_service.py"
        chunks = self.loader.load_file(str(sample_path))
        self.assertGreater(len(chunks), 0)
        self.assertIsInstance(chunks[0], Chunk)
        self.assertEqual(chunks[0].source_path, str(sample_path))

    def test_rrf_reranker(self):
        vector_results = [
            {"id": "doc1", "text": "auth token verify"},
            {"id": "doc2", "text": "vector search engine"}
        ]
        bm25_results = [
            {"id": "doc2", "text": "vector search engine"},
            {"id": "doc1", "text": "auth token verify"}
        ]
        reranked = self.reranker.rerank(vector_results, bm25_results, top_k=2)
        self.assertEqual(len(reranked), 2)
        self.assertIn("rrf_score", reranked[0])

    def test_rag_service_end_to_end(self):
        service = RAGService()
        sample_dir = Path(__file__).resolve().parent.parent / "sample_data"
        ingest_res = service.ingest_path(str(sample_dir))
        self.assertEqual(ingest_res["status"], "success")
        self.assertGreater(ingest_res["chunks_ingested"], 0)

        # Test search
        search_res = service.hybrid_search("JWT token verification", top_k=2)
        self.assertGreater(len(search_res), 0)

        # Test RAG query synthesis
        qa_res = service.generate_answer("How is authentication verified?", top_k=2)
        self.assertIn("answer", qa_res)
        self.assertGreater(len(qa_res["citations"]), 0)

if __name__ == "__main__":
    unittest.main()
