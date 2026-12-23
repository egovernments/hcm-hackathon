"""Where the bytes of uploaded files are kept (the database only holds their details, Ch 0)."""

from app.adapters.storage.file_store import FileStore, LocalFileStore

__all__ = ["FileStore", "LocalFileStore"]
