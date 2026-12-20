"""End-to-end API, validation, analytics, and security tests (in-process)."""

from __future__ import annotations

import io
import json
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

from server.analytics import compute_streaks
from server.config import Config
from server.db import Database
from server.handlers import _make_handler_class


class _FakeSocket:
    def __init__(self, raw_request: bytes) -> None:
        self._rfile = io.BytesIO(raw_request)
        self._wfile = io.BytesIO()

    def makefile(self, mode: str, *args, **kwargs):
        if "r" in mode:
            return self._rfile
        return self._wfile

    def sendall(self, data: bytes) -> None:
        self._wfile.write(data)

    def close(self) -> None:
        pass


class _FakeServer:
    pass


class TestMoodStressJournalAPI(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        db_path = Path(self.tmpdir.name) / "test.db"
        self.config = Config(
            app_name="Stillness Test",
            host="127.0.0.1",
            port=0,
            debug=False,
            database_path=db_path,
            seed_sample_data=False,
            allowed_origins=(),
            public_dir=(Path(__file__).resolve().parent.parent / "public").resolve(),
        )
        self.db = Database(db_path)
        self.handler_cls = _make_handler_class(self.config, self.db)

    def tearDown(self) -> None:
        self.tmpdir.cleanup()

    def _req(self, method: str, path: str, body: dict | None = None) -> tuple[int, dict | str, dict[str, str]]:
        payload_bytes = b""
        header_lines = [
            f"{method} {path} HTTP/1.1",
            "Host: 127.0.0.1",
            "Connection: close",
        ]
        if body is not None:
            payload_bytes = json.dumps(body).encode("utf-8")
            header_lines.append("Content-Type: application/json")
            header_lines.append(f"Content-Length: {len(payload_bytes)}")
        raw_req = ("\r\n".join(header_lines) + "\r\n\r\n").encode("utf-8") + payload_bytes

        sock = _FakeSocket(raw_req)
        self.handler_cls(sock, ("127.0.0.1", 54321), _FakeServer())
        raw_resp = sock._wfile.getvalue()

        head, _, resp_body = raw_resp.partition(b"\r\n\r\n")
        head_lines = head.decode("latin-1").split("\r\n")
        status_code = int(head_lines[0].split(" ")[1])
        headers: dict[str, str] = {}
        for line in head_lines[1:]:
            if ":" in line:
                k, v = line.split(":", 1)
                headers[k.strip()] = v.strip()

        text = resp_body.decode("utf-8")
        ctype = headers.get("Content-Type", "")
        parsed: dict | str = json.loads(text) if "application/json" in ctype else text
        return status_code, parsed, headers

    def test_health_and_static_serving(self) -> None:
        status, data, headers = self._req("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(data["status"], "ok")
        self.assertEqual(headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(headers.get("X-Frame-Options"), "DENY")
        self.assertIn("default-src 'self'", headers.get("Content-Security-Policy", ""))

        html_status, html_body, _ = self._req("GET", "/")
        self.assertEqual(html_status, 200)
        self.assertIn("Stillness", html_body)

        css_status, css_body, css_headers = self._req("GET", "/styles.css")
        self.assertEqual(css_status, 200)
        self.assertIn("text/css", css_headers.get("Content-Type", ""))
        self.assertIn("--accent", css_body)

        js_status, js_body, js_headers = self._req("GET", "/js/app.js")
        self.assertEqual(js_status, 200)
        self.assertIn("javascript", js_headers.get("Content-Type", ""))
        self.assertIn("renderOverview", js_body)

    def test_static_path_traversal_blocked(self) -> None:
        status, _, _ = self._req("GET", "/../server/config.py")
        self.assertIn(status, (403, 404))

    def test_crud_and_filtering_flow(self) -> None:
        today = date.today().isoformat()
        payload = {
            "entry_date": today,
            "entry_time": "19:30",
            "mood_score": 4,
            "stress_level": 3,
            "energy_level": 4,
            "sleep_hours": 7.5,
            "title": "Evening walk cleared tension",
            "reflection": "Took twenty quiet minutes under the trees.",
            "gratitude": "Cool breeze",
            "triggers": ["Work"],
            "coping_actions": ["Walk", "Deep Breathing"],
            "tags": ["Evening", "Calm"],
            "is_favorite": True,
        }
        status, created, _ = self._req("POST", "/api/entries", payload)
        self.assertEqual(status, 201)
        entry_id = created["id"]
        self.assertEqual(created["mood_label"], "Good")
        self.assertEqual(created["tags"], ["evening", "calm"])
        self.assertTrue(created["is_favorite"])

        # List with search & trigger filter
        s2, listed, _ = self._req("GET", "/api/entries?search=trees&trigger=Work&favorite=true")
        self.assertEqual(s2, 200)
        self.assertEqual(listed["count"], 1)

        # Partial PATCH
        s3, updated, _ = self._req("PATCH", f"/api/entries/{entry_id}", {"stress_level": 2, "mood_score": 5})
        self.assertEqual(s3, 200)
        self.assertEqual(updated["stress_level"], 2)
        self.assertEqual(updated["mood_label"], "Great")

        # Toggle favorite
        s4, toggled, _ = self._req("PATCH", f"/api/entries/{entry_id}/favorite", {})
        self.assertEqual(s4, 200)
        self.assertFalse(toggled["is_favorite"])

        # Fetch single entry
        s_get, fetched, _ = self._req("GET", f"/api/entries/{entry_id}")
        self.assertEqual(s_get, 200)
        self.assertEqual(fetched["id"], entry_id)

        # Delete
        s5, deleted, _ = self._req("DELETE", f"/api/entries/{entry_id}")
        self.assertEqual(s5, 200)
        self.assertTrue(deleted["deleted"])

        s6, missing, _ = self._req("GET", f"/api/entries/{entry_id}")
        self.assertEqual(s6, 404)
        self.assertIn("error", missing)

    def test_validation_rejects_bad_inputs(self) -> None:
        status, err, _ = self._req(
            "POST",
            "/api/entries",
            {
                "entry_date": "2026-99-99",
                "mood_score": 9,
                "stress_level": 15,
                "sleep_hours": 30,
            },
        )
        self.assertEqual(status, 400)
        self.assertIn("fields", err)
        self.assertIn("entry_date", err["fields"])
        self.assertIn("mood_score", err["fields"])
        self.assertIn("stress_level", err["fields"])
        self.assertIn("sleep_hours", err["fields"])

    def test_analytics_breathing_calendar_export_import(self) -> None:
        # Seed demo data via API
        s_seed, seed_res, _ = self._req("POST", "/api/seed-demo", {})
        self.assertEqual(s_seed, 200)
        self.assertGreater(seed_res["added"], 5)

        # Log breathing session
        s_br, br_res, _ = self._req("POST", "/api/breathing", {"technique": "box", "duration_seconds": 120})
        self.assertEqual(s_br, 201)
        self.assertEqual(br_res["technique"], "box")

        # Summary
        s_sum, summary, _ = self._req("GET", "/api/summary?days=30")
        self.assertEqual(s_sum, 200)
        self.assertGreater(summary["kpis"]["total_entries"], 5)
        self.assertEqual(len(summary["trend"]), 30)
        self.assertTrue(summary["top_triggers"])
        self.assertTrue(summary["insights"])

        # Calendar
        today = date.today()
        s_cal, cal, _ = self._req("GET", f"/api/calendar?year={today.year}&month={today.month}")
        self.assertEqual(s_cal, 200)
        self.assertIn("days", cal)

        # Export CSV and JSON
        s_csv, csv_text, csv_headers = self._req("GET", "/api/export?format=csv")
        self.assertEqual(s_csv, 200)
        self.assertIn("mood_score", csv_text)
        self.assertIn("attachment", csv_headers.get("Content-Disposition", ""))

        s_json, exported, _ = self._req("GET", "/api/export?format=json")
        self.assertEqual(s_json, 200)
        self.assertGreater(len(exported["entries"]), 5)

        # Clear and re-import JSON backup
        s_clr, _, _ = self._req("DELETE", "/api/entries")
        self.assertEqual(s_clr, 200)
        s_imp, imp_res, _ = self._req("POST", "/api/import", {"entries": exported["entries"][:3]})
        self.assertEqual(s_imp, 200)
        self.assertEqual(imp_res["imported"], 3)

    def test_settings_update_and_validation(self) -> None:
        s1, updated, _ = self._req(
            "PATCH",
            "/api/settings",
            {"display_name": "Shravya", "theme": "dark", "daily_goal": 2},
        )
        self.assertEqual(s1, 200)
        self.assertEqual(updated["display_name"], "Shravya")
        self.assertEqual(updated["theme"], "dark")

        s2, bad, _ = self._req("PATCH", "/api/settings", {"theme": "neon"})
        self.assertEqual(s2, 400)
        self.assertIn("fields", bad)

    def test_streak_calculation(self) -> None:
        today = date(2026, 12, 20)
        dates = {
            today.isoformat(),
            (today - timedelta(days=1)).isoformat(),
            (today - timedelta(days=2)).isoformat(),
            (today - timedelta(days=6)).isoformat(),
            (today - timedelta(days=7)).isoformat(),
            (today - timedelta(days=8)).isoformat(),
            (today - timedelta(days=9)).isoformat(),
        }
        current, longest = compute_streaks(dates, today=today)
        self.assertEqual(current, 3)
        self.assertEqual(longest, 4)


if __name__ == "__main__":
    unittest.main()
