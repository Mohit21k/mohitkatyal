import os
import re
from pathlib import Path
from typing import List, Dict, Any, Optional

class Chunk:
    def __init__(
        self,
        text: str,
        source_path: str,
        chunk_index: int,
        start_line: int = 1,
        end_line: int = 1,
        file_type: str = "text",
        header_context: str = ""
    ):
        self.text = text
        self.source_path = source_path
        self.chunk_index = chunk_index
        self.start_line = start_line
        self.end_line = end_line
        self.file_type = file_type
        self.header_context = header_context
        self.id = f"{Path(source_path).name}#chunk-{chunk_index}"

    def to_metadata(self) -> Dict[str, Any]:
        return {
            "source_path": str(self.source_path),
            "file_name": Path(self.source_path).name,
            "chunk_index": self.chunk_index,
            "start_line": self.start_line,
            "end_line": self.end_line,
            "file_type": self.file_type,
            "header_context": self.header_context
        }


class SmartDocumentLoader:
    def __init__(self, chunk_size: int = 500, chunk_overlap: int = 100):
        self.chunk_size = chunk_size
        self.chunk_overlap = chunk_overlap

    def load_file(self, file_path: str) -> List[Chunk]:
        path = Path(file_path).resolve()
        if not path.exists():
            raise FileNotFoundError(f"File not found: {file_path}")

        ext = path.suffix.lower()
        content = path.read_text(encoding="utf-8", errors="replace")

        if ext in [".md", ".markdown"]:
            return self._chunk_markdown(content, str(path))
        elif ext in [".py", ".js", ".ts", ".json", ".html", ".css", ".sql", ".sh"]:
            return self._chunk_code(content, str(path), ext)
        else:
            return self._chunk_generic_text(content, str(path))

    def load_directory(self, dir_path: str, extensions: Optional[List[str]] = None) -> List[Chunk]:
        path = Path(dir_path).resolve()
        if not path.is_dir():
            raise NotADirectoryError(f"Directory not found: {dir_path}")

        valid_exts = extensions or [".md", ".markdown", ".py", ".js", ".ts", ".json", ".txt", ".html", ".css"]
        all_chunks = []

        for root, _, files in os.walk(path):
            for file in files:
                file_path = Path(root) / file
                if file_path.suffix.lower() in valid_exts and not file_path.name.startswith("."):
                    try:
                        chunks = self.load_file(str(file_path))
                        all_chunks.extend(chunks)
                    except Exception as e:
                        print(f"Error loading {file_path}: {e}")

        return all_chunks

    def _chunk_markdown(self, content: str, source_path: str) -> List[Chunk]:
        lines = content.splitlines()
        chunks: List[Chunk] = []
        current_chunk_lines: List[str] = []
        current_header = ""
        start_line = 1
        chunk_idx = 0

        for i, line in enumerate(lines, start=1):
            if line.startswith("#"):
                current_header = line.strip()

            current_chunk_lines.append(line)
            current_len = sum(len(l) for l in current_chunk_lines)

            if current_len >= self.chunk_size:
                chunk_text = "\n".join(current_chunk_lines)
                chunks.append(
                    Chunk(
                        text=chunk_text,
                        source_path=source_path,
                        chunk_index=chunk_idx,
                        start_line=start_line,
                        end_line=i,
                        file_type="markdown",
                        header_context=current_header
                    )
                )
                chunk_idx += 1
                # Preserve overlap lines
                overlap_count = max(1, self.chunk_overlap // 50)
                current_chunk_lines = current_chunk_lines[-overlap_count:]
                start_line = max(1, i - overlap_count + 1)

        if current_chunk_lines:
            chunk_text = "\n".join(current_chunk_lines)
            chunks.append(
                Chunk(
                    text=chunk_text,
                    source_path=source_path,
                    chunk_index=chunk_idx,
                    start_line=start_line,
                    end_line=len(lines),
                    file_type="markdown",
                    header_context=current_header
                )
            )

        return chunks

    def _chunk_code(self, content: str, source_path: str, ext: str) -> List[Chunk]:
        lines = content.splitlines()
        chunks: List[Chunk] = []
        current_lines: List[str] = []
        start_line = 1
        chunk_idx = 0

        for i, line in enumerate(lines, start=1):
            current_lines.append(line)
            current_len = sum(len(l) for l in current_lines)

            # Split on function/class boundaries or chunk length limit
            is_boundary = bool(re.match(r"^(def |class |function |export |import |const |let |var )", line))
            if (current_len >= self.chunk_size) or (is_boundary and current_len > self.chunk_size // 2):
                chunk_text = "\n".join(current_lines)
                chunks.append(
                    Chunk(
                        text=chunk_text,
                        source_path=source_path,
                        chunk_index=chunk_idx,
                        start_line=start_line,
                        end_line=i,
                        file_type=f"code-{ext.lstrip('.')}"
                    )
                )
                chunk_idx += 1
                overlap_count = max(1, self.chunk_overlap // 40)
                current_lines = current_lines[-overlap_count:]
                start_line = max(1, i - overlap_count + 1)

        if current_lines:
            chunk_text = "\n".join(current_lines)
            chunks.append(
                Chunk(
                    text=chunk_text,
                    source_path=source_path,
                    chunk_index=chunk_idx,
                    start_line=start_line,
                    end_line=len(lines),
                    file_type=f"code-{ext.lstrip('.')}"
                )
            )

        return chunks

    def _chunk_generic_text(self, content: str, source_path: str) -> List[Chunk]:
        lines = content.splitlines()
        chunks: List[Chunk] = []
        current_lines: List[str] = []
        start_line = 1
        chunk_idx = 0

        for i, line in enumerate(lines, start=1):
            current_lines.append(line)
            current_len = sum(len(l) for l in current_lines)

            if current_len >= self.chunk_size:
                chunk_text = "\n".join(current_lines)
                chunks.append(
                    Chunk(
                        text=chunk_text,
                        source_path=source_path,
                        chunk_index=chunk_idx,
                        start_line=start_line,
                        end_line=i,
                        file_type="text"
                    )
                )
                chunk_idx += 1
                overlap_count = max(1, self.chunk_overlap // 50)
                current_lines = current_lines[-overlap_count:]
                start_line = max(1, i - overlap_count + 1)

        if current_lines:
            chunk_text = "\n".join(current_lines)
            chunks.append(
                Chunk(
                    text=chunk_text,
                    source_path=source_path,
                    chunk_index=chunk_idx,
                    start_line=start_line,
                    end_line=len(lines),
                    file_type="text"
                )
            )

        return chunks
