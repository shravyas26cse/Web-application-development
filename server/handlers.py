"""HTTP request handler for the Mood & Stress Journal REST API and static SPA."""

from __future__ import annotations

import csv
import io
import json
import mimetypes
import re
from datetime import date
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from .analytics import compute_calendar_month, compute_summary
from .config import Config
from .db import DEFAULT_PROMPTS, Database
from .validation import (
    ValidationError,
    validate_breathing_payload,
    validate_date_str,
    validate_entry_payload,
    validate_settings_payload,
)

ENTRY_ID_RE = re.compile(r"^/api/entries/(\d+)$")
ENTRY_FAV_RE = re.compile(r"^/api/entries/(\d+)/favorite$")

CSV_HEADERS = [
    "id",
    "entry_date",
    "entry_time",
    "mood_score",
    "mood_label",
    "stress_level",
    "energy_level",
    "sleep_hours",
    "title",
    "reflection",
    "gratitude",
    "triggers",
    "coping_actions",
    "tags",
    "is_favorite",
    "created_at",
    "updated_at",
]


def _make_handler_class(config: Config, db: Database) -> type[BaseHTTPRequestHandler]:
    class JournalHandler(BaseHTTPRequestHandler):
        server_version = "StillnessJournal/1.0"

        def log_message(self, format: str, *args: Any) -> None:
            if config.debug:
                super().log_message(format, *args)

        def _add_security_headers(self) -> None:
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
            self.send_header(
                "Content-Security-Policy",
                "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self';",
            )
            origin = self.headers.get("Origin", "")
            if origin and origin in config.allowed_origins:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type")

        def _send_json(self, status: int, payload: Any) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self._add_security_headers()
            self.end_headers()
            self.wfile.write(body)

        def _send_error(self, status: int, message: str, fields: dict[str, str] | None = None) -> None:
            payload: dict[str, Any] = {"error": message}
            if fields:
                payload["fields"] = fields
            self._send_json(status, payload)

        def _read_json_body(self) -> Any:
            raw_len = self.headers.get("Content-Length")
            if raw_len is None:
                return {}
            try:
                length = int(raw_len)
            except ValueError as exc:
                raise ValidationError("Invalid Content-Length header.") from exc
            if length < 0:
                raise ValidationError("Invalid Content-Length header.")
            if length > config.max_body_bytes:
                raise ValidationError("Payload is too large (maximum 2 MB).")
            if length == 0:
                return {}
            raw = self.rfile.read(length)
            try:
                return json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                raise ValidationError("Request body must be valid JSON.") from exc

        def do_OPTIONS(self) -> None:  # noqa: N802
            self.send_response(HTTPStatus.NO_CONTENT)
            self._add_security_headers()
            self.end_headers()

        def do_GET(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            path = parsed.path
            qs = parse_qs(parsed.query)

            try:
                if path.startswith("/api/"):
                    self._handle_api_get(path, qs)
                else:
                    self._serve_static(path)
            except ValidationError as exc:
                self._send_error(HTTPStatus.BAD_REQUEST, exc.message, exc.fields)
            except Exception as exc:  # pragma: no cover - defensive fallback
                message = str(exc) if config.debug else "Internal server error."
                self._send_error(HTTPStatus.INTERNAL_SERVER_ERROR, message)

        def do_POST(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            path = parsed.path
            try:
                body = self._read_json_body()
                if path == "/api/entries":
                    data = validate_entry_payload(body, partial=False)
                    created = db.create_entry(data)
                    self._send_json(HTTPStatus.CREATED, created)
                elif path == "/api/breathing":
                    data = validate_breathing_payload(body)
                    session = db.record_breathing_session(data["technique"], data["duration_seconds"])
                    self._send_json(HTTPStatus.CREATED, session)
                elif path == "/api/import":
                    self._handle_import(body)
                elif path == "/api/seed-demo":
                    added = db.seed_sample_data(only_if_empty=False)
                    self._send_json(HTTPStatus.OK, {"added": added, "total_entries": db.count_entries()})
                else:
                    self._send_error(HTTPStatus.NOT_FOUND, "API endpoint not found.")
            except ValidationError as exc:
                self._send_error(HTTPStatus.BAD_REQUEST, exc.message, exc.fields)
            except Exception as exc:  # pragma: no cover
                message = str(exc) if config.debug else "Internal server error."
                self._send_error(HTTPStatus.INTERNAL_SERVER_ERROR, message)

        def do_PUT(self) -> None:  # noqa: N802
            self._handle_update()

        def do_PATCH(self) -> None:  # noqa: N802
            self._handle_update()

        def _handle_update(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            try:
                body = self._read_json_body()
                fav_match = ENTRY_FAV_RE.match(path)
                if fav_match:
                    entry_id = int(fav_match.group(1))
                    existing = db.get_entry(entry_id)
                    if not existing:
                        self._send_error(HTTPStatus.NOT_FOUND, "Entry not found.")
                        return
                    new_state = not existing["is_favorite"] if "is_favorite" not in body else bool(body["is_favorite"])
                    updated = db.update_entry(entry_id, {"is_favorite": int(new_state)})
                    self._send_json(HTTPStatus.OK, updated)
                    return

                match = ENTRY_ID_RE.match(path)
                if match:
                    entry_id = int(match.group(1))
                    updates = validate_entry_payload(body, partial=(self.command == "PATCH"))
                    updated = db.update_entry(entry_id, updates)
                    if not updated:
                        self._send_error(HTTPStatus.NOT_FOUND, "Entry not found.")
                        return
                    self._send_json(HTTPStatus.OK, updated)
                    return

                if path == "/api/settings":
                    updates = validate_settings_payload(body)
                    settings = db.update_settings(updates)
                    self._send_json(HTTPStatus.OK, settings)
                    return

                self._send_error(HTTPStatus.NOT_FOUND, "API endpoint not found.")
            except ValidationError as exc:
                self._send_error(HTTPStatus.BAD_REQUEST, exc.message, exc.fields)
            except Exception as exc:  # pragma: no cover
                message = str(exc) if config.debug else "Internal server error."
                self._send_error(HTTPStatus.INTERNAL_SERVER_ERROR, message)

        def do_DELETE(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            path = parsed.path
            try:
                match = ENTRY_ID_RE.match(path)
                if match:
                    entry_id = int(match.group(1))
                    if not db.delete_entry(entry_id):
                        self._send_error(HTTPStatus.NOT_FOUND, "Entry not found.")
                        return
                    self._send_json(HTTPStatus.OK, {"deleted": True, "id": entry_id})
                    return

                if path == "/api/entries":
                    deleted_count = db.clear_all_entries()
                    self._send_json(HTTPStatus.OK, {"deleted": deleted_count})
                    return

                self._send_error(HTTPStatus.NOT_FOUND, "API endpoint not found.")
            except Exception as exc:  # pragma: no cover
                message = str(exc) if config.debug else "Internal server error."
                self._send_error(HTTPStatus.INTERNAL_SERVER_ERROR, message)

        def _handle_api_get(self, path: str, qs: dict[str, list[str]]) -> None:
            def q(name: str, default: str = "") -> str:
                vals = qs.get(name)
                return vals[0] if vals else default

            if path == "/api/health":
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "status": "ok",
                        "app": config.app_name,
                        "entries": db.count_entries(),
                    },
                )
                return

            if path == "/api/prompts":
                self._send_json(HTTPStatus.OK, {"prompts": DEFAULT_PROMPTS})
                return

            if path == "/api/settings":
                self._send_json(HTTPStatus.OK, db.get_settings())
                return

            if path == "/api/breathing":
                limit_raw = q("limit", "50")
                try:
                    limit = int(limit_raw)
                except ValueError:
                    limit = 50
                self._send_json(HTTPStatus.OK, {"sessions": db.list_breathing_sessions(limit=limit)})
                return

            if path == "/api/summary":
                days_raw = q("days", "30")
                try:
                    days = int(days_raw)
                except ValueError as exc:
                    raise ValidationError("Parameter 'days' must be an integer.") from exc
                self._send_json(HTTPStatus.OK, compute_summary(db, days=days))
                return

            if path == "/api/calendar":
                today = date.today()
                try:
                    year = int(q("year", str(today.year)))
                    month = int(q("month", str(today.month)))
                except ValueError as exc:
                    raise ValidationError("Parameters 'year' and 'month' must be integers.") from exc
                if not (1970 <= year <= 2100) or not (1 <= month <= 12):
                    raise ValidationError("Invalid year or month range.")
                self._send_json(HTTPStatus.OK, compute_calendar_month(db, year, month))
                return

            if path == "/api/export":
                self._handle_export(q("format", "json").lower())
                return

            if path == "/api/entries":
                mood_val: int | None = None
                raw_mood = q("mood")
                if raw_mood:
                    try:
                        mood_val = int(raw_mood)
                        if not (1 <= mood_val <= 5):
                            raise ValueError
                    except ValueError as exc:
                        raise ValidationError("Mood filter must be between 1 and 5.") from exc

                start_date = q("start_date")
                end_date = q("end_date")
                if start_date:
                    start_date = validate_date_str(start_date, "start_date")
                if end_date:
                    end_date = validate_date_str(end_date, "end_date")

                limit_raw = q("limit", "200")
                try:
                    limit = int(limit_raw)
                except ValueError:
                    limit = 200

                entries = db.list_entries(
                    search=q("search"),
                    mood=mood_val,
                    stress_band=q("stress_band").lower(),
                    trigger=q("trigger"),
                    favorite_only=q("favorite").lower() in {"1", "true", "yes"},
                    start_date=start_date,
                    end_date=end_date,
                    sort=q("sort", "newest"),
                    limit=limit,
                )
                self._send_json(HTTPStatus.OK, {"entries": entries, "count": len(entries)})
                return

            match = ENTRY_ID_RE.match(path)
            if match:
                entry = db.get_entry(int(match.group(1)))
                if not entry:
                    self._send_error(HTTPStatus.NOT_FOUND, "Entry not found.")
                    return
                self._send_json(HTTPStatus.OK, entry)
                return

            self._send_error(HTTPStatus.NOT_FOUND, "API endpoint not found.")

        def _handle_export(self, fmt: str) -> None:
            entries = db.list_entries(limit=1000, sort="oldest")
            if fmt == "csv":
                buf = io.StringIO()
                writer = csv.DictWriter(buf, fieldnames=CSV_HEADERS)
                writer.writeheader()
                for entry in entries:
                    row = dict(entry)
                    row["triggers"] = "; ".join(entry["triggers"])
                    row["coping_actions"] = "; ".join(entry["coping_actions"])
                    row["tags"] = "; ".join(entry["tags"])
                    row["is_favorite"] = "true" if entry["is_favorite"] else "false"
                    writer.writerow(row)
                data = buf.getvalue().encode("utf-8")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/csv; charset=utf-8")
                self.send_header("Content-Disposition", 'attachment; filename="mood-stress-journal.csv"')
                self.send_header("Content-Length", str(len(data)))
                self._add_security_headers()
                self.end_headers()
                self.wfile.write(data)
                return

            if fmt == "json":
                payload = {
                    "app": config.app_name,
                    "exported_at": date.today().isoformat(),
                    "entry_count": len(entries),
                    "entries": entries,
                }
                data = json.dumps(payload, indent=2, ensure_ascii=False).encode("utf-8")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Disposition", 'attachment; filename="mood-stress-journal.json"')
                self.send_header("Content-Length", str(len(data)))
                self._add_security_headers()
                self.end_headers()
                self.wfile.write(data)
                return

            raise ValidationError("Export format must be 'json' or 'csv'.")

        def _handle_import(self, body: Any) -> None:
            if not isinstance(body, dict) or not isinstance(body.get("entries"), list):
                raise ValidationError("Backup file must contain an 'entries' array.")
            items = body["entries"]
            if len(items) > 1000:
                raise ValidationError("Cannot import more than 1000 entries at once.")

            imported = 0
            skipped = 0
            for raw in items:
                try:
                    clean = validate_entry_payload(raw, partial=False)
                    db.create_entry(clean)
                    imported += 1
                except ValidationError:
                    skipped += 1
            self._send_json(
                HTTPStatus.OK,
                {"imported": imported, "skipped": skipped, "total_entries": db.count_entries()},
            )

        def _serve_static(self, req_path: str) -> None:
            public_dir = config.public_dir
            clean_path = req_path.lstrip("/")
            if not clean_path:
                clean_path = "index.html"

            target = (public_dir / clean_path).resolve()
            # Prevent path traversal outside public/
            if not target.is_relative_to(public_dir):
                self._send_error(HTTPStatus.FORBIDDEN, "Access denied.")
                return

            if not target.is_file():
                # SPA fallback only for extensionless client routes
                if Path(clean_path).suffix == "":
                    target = public_dir / "index.html"
                else:
                    self._send_error(HTTPStatus.NOT_FOUND, "File not found.")
                    return

            content_type, _ = mimetypes.guess_type(str(target))
            if target.suffix == ".js":
                content_type = "application/javascript; charset=utf-8"
            elif target.suffix == ".css":
                content_type = "text/css; charset=utf-8"
            elif target.suffix == ".html":
                content_type = "text/html; charset=utf-8"
            elif not content_type:
                content_type = "application/octet-stream"

            data = target.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-cache" if target.suffix == ".html" else "public, max-age=300")
            self._add_security_headers()
            self.end_headers()
            self.wfile.write(data)

    return JournalHandler


def create_server(config: Config) -> tuple[Any, Database]:
    """Create a configured ThreadingHTTPServer and initialized Database."""
    from http.server import ThreadingHTTPServer

    db = Database(config.database_path)
    if config.seed_sample_data:
        db.seed_sample_data(only_if_empty=True)
    handler = _make_handler_class(config, db)
    httpd = ThreadingHTTPServer((config.host, config.port), handler)
    return httpd, db
