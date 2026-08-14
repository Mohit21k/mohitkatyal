import os
from pathlib import Path
from dotenv import load_dotenv

# Base Paths
BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env", override=True)
DATA_DIR = BASE_DIR / "data"
CHROMA_PERSIST_DIR = DATA_DIR / "chroma_db"
SAMPLE_DATA_DIR = BASE_DIR / "sample_data"

# Ensure directories exist
DATA_DIR.mkdir(parents=True, exist_ok=True)
CHROMA_PERSIST_DIR.mkdir(parents=True, exist_ok=True)

# Vector Store Settings
COLLECTION_NAME = "developer_kb"
EMBEDDING_MODEL_NAME = "all-MiniLM-L6-v2"  # Fast, lightweight SentenceTransformer model

# Chunking Parameters
DEFAULT_CHUNK_SIZE = 500       # Approximate characters per chunk
DEFAULT_CHUNK_OVERLAP = 100    # Overlap between consecutive chunks

# Search & RAG Settings
DEFAULT_TOP_K = 4              # Number of top results to retrieve
RRF_K_CONSTANT = 60            # Reciprocal Rank Fusion constant parameter

# API Keys (Optional - zero-key mode if omitted)
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")
