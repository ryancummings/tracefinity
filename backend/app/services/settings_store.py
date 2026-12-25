from __future__ import annotations

import json
import logging
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.models.schemas import UserSettings
from app.services.durable_write import write_json_atomically
from app.services.store_errors import StoreClosedError

logger = logging.getLogger(__name__)


class SettingsStore:
    """One user's saved settings, shared by every browser they use."""

    def __init__(self, storage_path: Path):
        self.file_path = storage_path / "settings.json"
        self._settings = UserSettings()
        self._lock = threading.Lock()
        self._closed = False
        self._load()

    def _load(self):
        if not self.file_path.exists():
            return
        try:
            self._settings = UserSettings.model_validate(json.loads(self.file_path.read_text()))
        except OSError:
            logger.error(f"Failed to load {self.file_path}: permission denied")
            raise
        except Exception as e:
            stamp = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%f")
            corrupt_path = self.file_path.with_name(f"settings.corrupt-{stamp}.json")
            logger.error(f"Failed to load {self.file_path}: {e}; moving to {corrupt_path}")
            self.file_path.replace(corrupt_path)

    def close(self):
        """Block further writes and discard cached data after user deletion."""
        with self._lock:
            self._closed = True
            self._settings = UserSettings()

    def get(self) -> UserSettings:
        with self._lock:
            return self._settings.model_copy(deep=True)

    def update(self, changes: dict[str, Any], now: str) -> UserSettings:
        with self._lock:
            if self._closed:
                raise StoreClosedError(f"store closed, refusing write to {self.file_path}")
            updated = self._settings.model_copy(update={**changes, "updated_at": now}, deep=True)
            write_json_atomically(self.file_path, updated.model_dump(), ".settings_")
            self._settings = updated
            return updated.model_copy(deep=True)
