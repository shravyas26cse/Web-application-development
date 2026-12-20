"""Strict input validation and sanitization helpers."""

from __future__ import annotations

import re
from datetime import date, datetime
from typing import Any

MOOD_LABELS: dict[int, str] = {
    1: "Awful",
    2: "Low",
    3: "Okay",
    4: "Good",
    5: "Great",
}

VALID_TECHNIQUES = {"box", "4-7-8", "coherent"}
VALID_THEMES = {"light", "dark", "system"}

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TIME_RE = re.compile(r"^\d{2}:\d{2}$")
MAX_TITLE_LEN = 120
MAX_REFLECTION_LEN = 5000
MAX_GRATITUDE_LEN = 1000
MAX_LIST_ITEMS = 20
MAX_ITEM_LEN = 40


class ValidationError(Exception):
    """Raised when incoming request data fails validation."""

    def __init__(self, message: str, fields: dict[str, str] | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.fields = fields or {}


def _clean_text(value: Any, max_len: int) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        raise ValueError("must be text")
    text = value.replace("\r\n", "\n").replace("\r", "\n").strip()
    if len(text) > max_len:
        raise ValueError(f"must be at most {max_len} characters")
    return text


def _clean_string_list(value: Any, lowercase: bool = False) -> list[str]:
    if value is None or value == "":
        return []
    if not isinstance(value, list):
        raise ValueError("must be a list of items")
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in value:
        if not isinstance(raw, str):
            continue
        item = " ".join(raw.strip().split())
        if not item:
            continue
        if len(item) > MAX_ITEM_LEN:
            raise ValueError(f"each item must be at most {MAX_ITEM_LEN} characters")
        if lowercase:
            item = item.lower()
        key = item.lower()
        if key not in seen:
            seen.add(key)
            cleaned.append(item)
        if len(cleaned) >= MAX_LIST_ITEMS:
            break
    return cleaned


def _parse_int(value: Any, low: int, high: int, label: str) -> int:
    if isinstance(value, bool) or value is None or value == "":
        raise ValueError(f"{label} is required")
    try:
        num = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label} must be a whole number") from exc
    if num != float(value):
        raise ValueError(f"{label} must be a whole number")
    if not (low <= num <= high):
        raise ValueError(f"{label} must be between {low} and {high}")
    return num


def validate_date_str(value: str, field_name: str = "date") -> str:
    if not isinstance(value, str) or not DATE_RE.match(value.strip()):
        raise ValidationError(f"Invalid {field_name} format (expected YYYY-MM-DD).")
    clean = value.strip()
    try:
        date.fromisoformat(clean)
    except ValueError as exc:
        raise ValidationError(f"Invalid calendar date for {field_name}.") from exc
    return clean


def validate_entry_payload(payload: Any, *, partial: bool = False) -> dict[str, Any]:
    """Validate create/update payloads for journal entries."""
    if not isinstance(payload, dict):
        raise ValidationError("Request body must be a JSON object.")

    fields: dict[str, str] = {}
    cleaned: dict[str, Any] = {}

    if "entry_date" in payload or not partial:
        raw_date = payload.get("entry_date")
        if not raw_date and not partial:
            cleaned["entry_date"] = date.today().isoformat()
        else:
            try:
                if not isinstance(raw_date, str) or not DATE_RE.match(raw_date.strip()):
                    raise ValueError("Use YYYY-MM-DD format")
                date.fromisoformat(raw_date.strip())
                cleaned["entry_date"] = raw_date.strip()
            except ValueError:
                fields["entry_date"] = "Please provide a valid date (YYYY-MM-DD)."

    if "entry_time" in payload or not partial:
        raw_time = payload.get("entry_time")
        if not raw_time and not partial:
            cleaned["entry_time"] = datetime.now().strftime("%H:%M")
        elif raw_time is None or raw_time == "":
            cleaned["entry_time"] = datetime.now().strftime("%H:%M")
        else:
            if isinstance(raw_time, str) and TIME_RE.match(raw_time.strip()):
                hh, mm = map(int, raw_time.strip().split(":"))
                if 0 <= hh <= 23 and 0 <= mm <= 59:
                    cleaned["entry_time"] = raw_time.strip()
                else:
                    fields["entry_time"] = "Time must be a valid 24-hour time (HH:MM)."
            else:
                fields["entry_time"] = "Time must use HH:MM format."

    if "mood_score" in payload or not partial:
        try:
            score = _parse_int(payload.get("mood_score"), 1, 5, "Mood score")
            cleaned["mood_score"] = score
            cleaned["mood_label"] = MOOD_LABELS[score]
        except ValueError as exc:
            fields["mood_score"] = str(exc)

    if "stress_level" in payload or not partial:
        try:
            cleaned["stress_level"] = _parse_int(payload.get("stress_level"), 1, 10, "Stress level")
        except ValueError as exc:
            fields["stress_level"] = str(exc)

    if "energy_level" in payload or not partial:
        raw_energy = payload.get("energy_level", 3)
        try:
            cleaned["energy_level"] = _parse_int(raw_energy if raw_energy is not None else 3, 1, 5, "Energy level")
        except ValueError as exc:
            fields["energy_level"] = str(exc)

    if "sleep_hours" in payload or not partial:
        raw_sleep = payload.get("sleep_hours")
        if raw_sleep is None or raw_sleep == "":
            cleaned["sleep_hours"] = None
        elif isinstance(raw_sleep, bool):
            fields["sleep_hours"] = "Sleep hours must be a number between 0 and 24."
        else:
            try:
                hours = float(raw_sleep)
                if not (0.0 <= hours <= 24.0):
                    raise ValueError("Sleep hours must be between 0 and 24.")
                cleaned["sleep_hours"] = round(hours, 1)
            except (TypeError, ValueError):
                fields["sleep_hours"] = "Sleep hours must be a number between 0 and 24."

    if "title" in payload or not partial:
        try:
            title = _clean_text(payload.get("title", ""), MAX_TITLE_LEN)
            cleaned["title"] = title
        except ValueError as exc:
            fields["title"] = f"Title {exc}."

    if "reflection" in payload or not partial:
        try:
            reflection = _clean_text(payload.get("reflection", ""), MAX_REFLECTION_LEN)
            cleaned["reflection"] = reflection
        except ValueError as exc:
            fields["reflection"] = f"Reflection {exc}."

    if "gratitude" in payload or not partial:
        try:
            cleaned["gratitude"] = _clean_text(payload.get("gratitude", ""), MAX_GRATITUDE_LEN)
        except ValueError as exc:
            fields["gratitude"] = f"Gratitude {exc}."

    for list_field, lower in (("triggers", False), ("coping_actions", False), ("tags", True)):
        if list_field in payload or not partial:
            try:
                cleaned[list_field] = _clean_string_list(payload.get(list_field, []), lowercase=lower)
            except ValueError as exc:
                fields[list_field] = f"{list_field.replace('_', ' ').title()} {exc}."

    if "is_favorite" in payload or not partial:
        cleaned["is_favorite"] = 1 if bool(payload.get("is_favorite", False)) else 0

    if fields:
        raise ValidationError("Please review the highlighted fields and try again.", fields)

    if not partial and not cleaned.get("title") and not cleaned.get("reflection"):
        # Provide a gentle fallback title so quick check-ins stay effortless
        mood_label = cleaned.get("mood_label", "Daily")
        cleaned["title"] = f"{mood_label} check-in"

    return cleaned


def validate_breathing_payload(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValidationError("Request body must be a JSON object.")

    fields: dict[str, str] = {}
    technique = str(payload.get("technique", "")).strip().lower()
    if technique not in VALID_TECHNIQUES:
        fields["technique"] = "Technique must be one of: box, 4-7-8, coherent."

    try:
        duration = _parse_int(payload.get("duration_seconds"), 10, 3600, "Duration")
    except ValueError as exc:
        fields["duration_seconds"] = str(exc)
        duration = 0

    if fields:
        raise ValidationError("Invalid breathing session data.", fields)

    return {"technique": technique, "duration_seconds": duration}


def validate_settings_payload(payload: Any) -> dict[str, str]:
    if not isinstance(payload, dict):
        raise ValidationError("Request body must be a JSON object.")

    fields: dict[str, str] = {}
    updates: dict[str, str] = {}

    if "display_name" in payload:
        try:
            updates["display_name"] = _clean_text(payload.get("display_name", ""), 60)
        except ValueError as exc:
            fields["display_name"] = f"Display name {exc}."

    if "daily_goal" in payload:
        try:
            goal = _parse_int(payload.get("daily_goal"), 1, 10, "Daily goal")
            updates["daily_goal"] = str(goal)
        except ValueError as exc:
            fields["daily_goal"] = str(exc)

    if "theme" in payload:
        theme = str(payload.get("theme", "")).strip().lower()
        if theme not in VALID_THEMES:
            fields["theme"] = "Theme must be light, dark, or system."
        else:
            updates["theme"] = theme

    if "default_breathing" in payload:
        tech = str(payload.get("default_breathing", "")).strip().lower()
        if tech not in VALID_TECHNIQUES:
            fields["default_breathing"] = "Default breathing must be box, 4-7-8, or coherent."
        else:
            updates["default_breathing"] = tech

    if fields:
        raise ValidationError("Please fix the invalid settings.", fields)

    return updates
