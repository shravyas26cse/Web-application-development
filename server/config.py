"""Environment configuration loader with safe stdlib .env parsing."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent


def _parse_bool(value: str | None, default: bool = False) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _load_dotenv(env_path: Path) -> None:
    """Load simple KEY=VALUE lines from .env without overriding existing env vars."""
    if not env_path.is_file():
        return
    try:
        content = env_path.read_text(encoding="utf-8")
    except OSError:
        return

    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if not key:
            continue
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {'"', "'"}:
            value = value[1:-1]
        os.environ.setdefault(key, value)


@dataclass(frozen=True)
class Config:
    app_name: str
    host: str
    port: int
    debug: bool
    database_path: Path
    seed_sample_data: bool
    allowed_origins: tuple[str, ...]
    public_dir: Path
    max_body_bytes: int = 2 * 1024 * 1024  # 2 MB


def load_config(env_file: Path | None = None) -> Config:
    """Build runtime Config from .env file and process environment variables."""
    _load_dotenv(env_file or (ROOT_DIR / ".env"))

    raw_db = os.environ.get("DATABASE_PATH", "data/journal.db").strip() or "data/journal.db"
    db_path = Path(raw_db)
    if not db_path.is_absolute():
        db_path = (ROOT_DIR / db_path).resolve()

    raw_port = os.environ.get("PORT", "8000").strip()
    try:
        port = int(raw_port)
        if not (1 <= port <= 65535):
            raise ValueError("port out of range")
    except ValueError:
        port = 8000

    raw_origins = os.environ.get("ALLOWED_ORIGINS", "")
    origins = tuple(o.strip() for o in raw_origins.split(",") if o.strip())

    return Config(
        app_name=os.environ.get("APP_NAME", "Stillness - Mood & Stress Journal").strip()
        or "Stillness - Mood & Stress Journal",
        host=os.environ.get("HOST", "127.0.0.1").strip() or "127.0.0.1",
        port=port,
        debug=_parse_bool(os.environ.get("DEBUG"), False),
        database_path=db_path,
        seed_sample_data=_parse_bool(os.environ.get("SEED_SAMPLE_DATA"), True),
        allowed_origins=origins,
        public_dir=(ROOT_DIR / "public").resolve(),
    )
