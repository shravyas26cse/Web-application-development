"""SQLite database setup, repositories, and optional sample seed data."""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

from .validation import MOOD_LABELS

DEFAULT_SETTINGS: dict[str, str] = {
    "display_name": "",
    "daily_goal": "1",
    "theme": "system",
    "default_breathing": "box",
}

DEFAULT_PROMPTS: list[dict[str, str]] = [
    {"category": "Stress Reframe", "text": "What is taking up the most mental space today, and what is one small part of it within your control?"},
    {"category": "Gratitude", "text": "Name three ordinary moments from today that quietly made your day easier or brighter."},
    {"category": "Body Check-In", "text": "Where are you noticing tension in your body right now? What might help you soften it for five minutes?"},
    {"category": "Boundaries", "text": "Did you say yes to something today that drained you? How would you like to protect your energy tomorrow?"},
    {"category": "Energy", "text": "What gave you energy today, and what slowly pulled energy away?"},
    {"category": "Self-Compassion", "text": "If a close friend were carrying the exact day you just had, what kind sentence would you offer them?"},
    {"category": "Clarity", "text": "What is one unfinished thought or worry you can set down on paper until tomorrow morning?"},
    {"category": "Small Wins", "text": "Even if today felt messy, what is one thing you showed up for that deserves a quiet nod?"},
]


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Database:
    """Thin SQLite wrapper managing schema, CRUD, and backups."""

    def __init__(self, path: Path) -> None:
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.init_schema()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.path, timeout=10.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def init_schema(self) -> None:
        with self.connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS entries (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    entry_date TEXT NOT NULL,
                    entry_time TEXT NOT NULL DEFAULT '12:00',
                    mood_score INTEGER NOT NULL CHECK(mood_score BETWEEN 1 AND 5),
                    mood_label TEXT NOT NULL,
                    stress_level INTEGER NOT NULL CHECK(stress_level BETWEEN 1 AND 10),
                    energy_level INTEGER NOT NULL DEFAULT 3 CHECK(energy_level BETWEEN 1 AND 5),
                    sleep_hours REAL CHECK(sleep_hours IS NULL OR (sleep_hours >= 0 AND sleep_hours <= 24)),
                    title TEXT NOT NULL DEFAULT '',
                    reflection TEXT NOT NULL DEFAULT '',
                    gratitude TEXT NOT NULL DEFAULT '',
                    triggers TEXT NOT NULL DEFAULT '[]',
                    coping_actions TEXT NOT NULL DEFAULT '[]',
                    tags TEXT NOT NULL DEFAULT '[]',
                    is_favorite INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_entries_date ON entries(entry_date DESC, entry_time DESC);
                CREATE INDEX IF NOT EXISTS idx_entries_mood ON entries(mood_score);
                CREATE INDEX IF NOT EXISTS idx_entries_stress ON entries(stress_level);

                CREATE TABLE IF NOT EXISTS breathing_sessions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    technique TEXT NOT NULL,
                    duration_seconds INTEGER NOT NULL CHECK(duration_seconds > 0),
                    completed_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_breathing_completed ON breathing_sessions(completed_at DESC);

                CREATE TABLE IF NOT EXISTS user_settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                """
            )
            for key, value in DEFAULT_SETTINGS.items():
                conn.execute(
                    "INSERT OR IGNORE INTO user_settings (key, value) VALUES (?, ?)",
                    (key, value),
                )

    @staticmethod
    def _row_to_entry(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "entry_date": row["entry_date"],
            "entry_time": row["entry_time"],
            "mood_score": row["mood_score"],
            "mood_label": row["mood_label"] or MOOD_LABELS.get(row["mood_score"], "Okay"),
            "stress_level": row["stress_level"],
            "energy_level": row["energy_level"],
            "sleep_hours": row["sleep_hours"],
            "title": row["title"],
            "reflection": row["reflection"],
            "gratitude": row["gratitude"],
            "triggers": json.loads(row["triggers"] or "[]"),
            "coping_actions": json.loads(row["coping_actions"] or "[]"),
            "tags": json.loads(row["tags"] or "[]"),
            "is_favorite": bool(row["is_favorite"]),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def count_entries(self) -> int:
        with self.connect() as conn:
            row = conn.execute("SELECT COUNT(*) AS cnt FROM entries").fetchone()
            return int(row["cnt"]) if row else 0

    def list_entries(
        self,
        *,
        search: str = "",
        mood: int | None = None,
        stress_band: str = "",
        trigger: str = "",
        favorite_only: bool = False,
        start_date: str = "",
        end_date: str = "",
        sort: str = "newest",
        limit: int = 200,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []

        if search:
            like = f"%{search.strip()}%"
            clauses.append(
                "(title LIKE ? OR reflection LIKE ? OR gratitude LIKE ? OR tags LIKE ? OR triggers LIKE ? OR coping_actions LIKE ?)"
            )
            params.extend([like, like, like, like, like, like])

        if mood is not None:
            clauses.append("mood_score = ?")
            params.append(mood)

        if stress_band == "low":
            clauses.append("stress_level BETWEEN 1 AND 3")
        elif stress_band == "moderate":
            clauses.append("stress_level BETWEEN 4 AND 6")
        elif stress_band == "high":
            clauses.append("stress_level BETWEEN 7 AND 10")

        if trigger:
            clauses.append("LOWER(triggers) LIKE ?")
            params.append(f'%"{trigger.strip().lower()}"%')

        if favorite_only:
            clauses.append("is_favorite = 1")

        if start_date:
            clauses.append("entry_date >= ?")
            params.append(start_date)

        if end_date:
            clauses.append("entry_date <= ?")
            params.append(end_date)

        order_map = {
            "newest": "entry_date DESC, entry_time DESC, id DESC",
            "oldest": "entry_date ASC, entry_time ASC, id ASC",
            "highest_stress": "stress_level DESC, entry_date DESC, id DESC",
            "lowest_stress": "stress_level ASC, entry_date DESC, id DESC",
            "best_mood": "mood_score DESC, entry_date DESC, id DESC",
            "lowest_mood": "mood_score ASC, entry_date DESC, id DESC",
        }
        order_sql = order_map.get(sort, order_map["newest"])
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        safe_limit = max(1, min(int(limit), 1000))
        params.append(safe_limit)

        query = f"SELECT * FROM entries {where_sql} ORDER BY {order_sql} LIMIT ?"
        with self.connect() as conn:
            rows = conn.execute(query, params).fetchall()
            return [self._row_to_entry(r) for r in rows]

    def get_entry(self, entry_id: int) -> dict[str, Any] | None:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM entries WHERE id = ?", (entry_id,)).fetchone()
            return self._row_to_entry(row) if row else None

    def create_entry(self, data: dict[str, Any]) -> dict[str, Any]:
        now = utc_now_iso()
        with self.connect() as conn:
            cursor = conn.execute(
                """
                INSERT INTO entries (
                    entry_date, entry_time, mood_score, mood_label,
                    stress_level, energy_level, sleep_hours,
                    title, reflection, gratitude,
                    triggers, coping_actions, tags,
                    is_favorite, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    data["entry_date"],
                    data["entry_time"],
                    data["mood_score"],
                    data["mood_label"],
                    data["stress_level"],
                    data["energy_level"],
                    data["sleep_hours"],
                    data["title"],
                    data["reflection"],
                    data["gratitude"],
                    json.dumps(data["triggers"]),
                    json.dumps(data["coping_actions"]),
                    json.dumps(data["tags"]),
                    int(bool(data["is_favorite"])),
                    now,
                    now,
                ),
            )
            new_id = int(cursor.lastrowid)
        entry = self.get_entry(new_id)
        assert entry is not None
        return entry

    def update_entry(self, entry_id: int, updates: dict[str, Any]) -> dict[str, Any] | None:
        if not updates:
            return self.get_entry(entry_id)

        allowed = {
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
        }
        set_parts: list[str] = []
        params: list[Any] = []
        for key, value in updates.items():
            if key not in allowed:
                continue
            if key in {"triggers", "coping_actions", "tags"}:
                value = json.dumps(value)
            elif key == "is_favorite":
                value = int(bool(value))
            set_parts.append(f"{key} = ?")
            params.append(value)

        if not set_parts:
            return self.get_entry(entry_id)

        set_parts.append("updated_at = ?")
        params.append(utc_now_iso())
        params.append(entry_id)

        with self.connect() as conn:
            cursor = conn.execute(
                f"UPDATE entries SET {', '.join(set_parts)} WHERE id = ?",
                params,
            )
            if cursor.rowcount == 0:
                return None
        return self.get_entry(entry_id)

    def delete_entry(self, entry_id: int) -> bool:
        with self.connect() as conn:
            cursor = conn.execute("DELETE FROM entries WHERE id = ?", (entry_id,))
            return cursor.rowcount > 0

    def clear_all_entries(self) -> int:
        with self.connect() as conn:
            cursor = conn.execute("DELETE FROM entries")
            return cursor.rowcount

    def record_breathing_session(self, technique: str, duration_seconds: int) -> dict[str, Any]:
        completed_at = utc_now_iso()
        with self.connect() as conn:
            cursor = conn.execute(
                "INSERT INTO breathing_sessions (technique, duration_seconds, completed_at) VALUES (?, ?, ?)",
                (technique, duration_seconds, completed_at),
            )
            session_id = int(cursor.lastrowid)
        return {
            "id": session_id,
            "technique": technique,
            "duration_seconds": duration_seconds,
            "completed_at": completed_at,
        }

    def list_breathing_sessions(self, limit: int = 100) -> list[dict[str, Any]]:
        safe_limit = max(1, min(int(limit), 500))
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM breathing_sessions ORDER BY completed_at DESC, id DESC LIMIT ?",
                (safe_limit,),
            ).fetchall()
            return [dict(r) for r in rows]

    def get_settings(self) -> dict[str, str]:
        with self.connect() as conn:
            rows = conn.execute("SELECT key, value FROM user_settings").fetchall()
        merged = dict(DEFAULT_SETTINGS)
        for row in rows:
            merged[row["key"]] = row["value"]
        return merged

    def update_settings(self, updates: dict[str, str]) -> dict[str, str]:
        with self.connect() as conn:
            for key, value in updates.items():
                conn.execute(
                    """
                    INSERT INTO user_settings (key, value) VALUES (?, ?)
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value
                    """,
                    (key, value),
                )
        return self.get_settings()

    def seed_sample_data(self, *, only_if_empty: bool = True) -> int:
        """Populate realistic demo entries spanning the past 24 days."""
        if only_if_empty and self.count_entries() > 0:
            return 0

        today = date.today()
        templates = [
            (0, "20:15", 4, 3, 4, 7.5, "Calm reset after a busy stretch", "Finished the sprint cleanly and took an unhurried evening walk. My shoulders finally dropped away from my ears.", "Sunlight on the park trees and a hot mug of ginger tea.", ["Work"], ["Walk", "Deep Breathing"], ["evening", "calm"], True),
            (1, "18:40", 3, 6, 3, 6.2, "Back-to-back meetings drained focus", "Had six video calls without real breaks. Stepping outside for ten minutes helped stop the spiral before dinner.", "A kind check-in message from Maya.", ["Work", "Meetings", "Screen Time"], ["Walk", "Hydration"], ["workday"], False),
            (2, "21:10", 2, 8, 2, 5.5, "Deadline pressure caught up", "Slept poorly and woke up already behind in my head. Box breathing before the afternoon review kept me steady.", "My desk plant has a new leaf.", ["Deadlines", "Poor Sleep"], ["Deep Breathing", "Journaling"], ["stressful"], False),
            (3, "19:30", 4, 4, 4, 7.8, "Focused morning, lighter afternoon", "Protecting the first two hours for deep work made the whole day feel manageable instead of frantic.", "Slow breakfast without checking email.", ["Work"], ["Boundaries", "Walk"], ["focus"], True),
            (5, "11:20", 5, 2, 5, 8.5, "Slow weekend morning", "Slept in, stretched in the living room, and read thirty pages of a novel. Felt genuinely unhurried.", "Quiet Saturday rain and fresh coffee.", [], ["Reading", "Stretching", "Rest"], ["weekend", "recharge"], True),
            (6, "20:00", 4, 3, 4, 7.6, "Dinner with family", "Lots of laughter around the table. Reminded me not to treat every evening like an extension of work.", "Warm soup and easy conversation.", ["Social"], ["Talked to Friend", "Rest"], ["family"], False),
            (8, "21:45", 2, 7, 2, 5.8, "Overthinking upcoming presentation", "Kept replaying worst-case questions in my mind. Writing out the actual talking points lowered the fog a bit.", "Supportive teammate who offered a dry run.", ["Deadlines", "Work", "Finances"], ["Journaling", "Music"], ["presentation"], False),
            (9, "19:05", 3, 5, 3, 6.8, "Steady middle-of-the-week pace", "Not high energy, not low—just steady. A short walk at lunch broke up the screen fatigue.", "Getting through my inbox by 5 pm.", ["Screen Time", "Meetings"], ["Walk", "Hydration"], ["midweek"], False),
            (11, "22:00", 4, 3, 4, 7.4, "Evening stretch unlocked calm", "Tried a 5-minute coherent breathing session before bed and noticed how fast my heart rate settled.", "Clean sheets and cool night air.", [], ["Deep Breathing", "Stretching"], ["sleep"], False),
            (13, "16:30", 5, 2, 5, 8.2, "Trail walk cleared my head", "Left my phone on airplane mode for two hours and hiked the ridge loop. Best clarity I have felt all month.", "Crisp breeze and wide sky.", [], ["Walk", "Nature", "Boundaries"], ["weekend", "outdoors"], True),
            (15, "20:30", 3, 6, 3, 6.0, "Crowded commute and noisy day", "Small irritations stacked up fast today. Cooking slowly with music on gave me a soft landing.", "Fresh basil and a good playlist.", ["Commute", "Poor Sleep"], ["Music", "Rest"], ["reset"], False),
            (17, "21:15", 2, 8, 2, 5.2, "Late-night scrolling ruined sleep", "Stayed up past midnight scrolling news and paid for it all morning. Putting the charger outside the bedroom tonight.", "An honest reset without judging myself too hard.", ["Poor Sleep", "Screen Time", "Health"], ["Boundaries", "Deep Breathing"], ["habits"], False),
            (19, "18:55", 4, 4, 4, 7.2, "Productive pair session", "Collaborating directly instead of messaging back and forth saved hours and felt energizing.", "Solving a tricky bug together.", ["Work"], ["Talked to Friend", "Walk"], ["teamwork"], False),
            (22, "10:40", 4, 3, 4, 8.0, "Gentle Sunday planning", "Sketched out just three priorities for the week so Monday feels structured instead of overwhelming.", "Pancakes and morning light.", [], ["Journaling", "Rest", "Stretching"], ["planning"], True),
        ]

        created = 0
        for item in templates:
            days_ago, entry_time, mood_score, stress_level, energy_level, sleep_hours, title, reflection, gratitude, triggers, coping, tags, is_fav = item
            entry_date = (today - timedelta(days=days_ago)).isoformat()
            self.create_entry(
                {
                    "entry_date": entry_date,
                    "entry_time": entry_time,
                    "mood_score": mood_score,
                    "mood_label": MOOD_LABELS[mood_score],
                    "stress_level": stress_level,
                    "energy_level": energy_level,
                    "sleep_hours": sleep_hours,
                    "title": title,
                    "reflection": reflection,
                    "gratitude": gratitude,
                    "triggers": triggers,
                    "coping_actions": coping,
                    "tags": tags,
                    "is_favorite": is_fav,
                }
            )
            created += 1

        # Add a few guided breathing logs if empty
        with self.connect() as conn:
            cnt_row = conn.execute("SELECT COUNT(*) AS cnt FROM breathing_sessions").fetchone()
            if cnt_row and int(cnt_row["cnt"]) == 0:
                now = datetime.now(timezone.utc)
                demo_sessions = [
                    ("box", 192, (now - timedelta(days=1)).isoformat(timespec="seconds")),
                    ("4-7-8", 228, (now - timedelta(days=2)).isoformat(timespec="seconds")),
                    ("coherent", 300, (now - timedelta(days=5)).isoformat(timespec="seconds")),
                ]
                conn.executemany(
                    "INSERT INTO breathing_sessions (technique, duration_seconds, completed_at) VALUES (?, ?, ?)",
                    demo_sessions,
                )

        return created
