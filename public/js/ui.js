import { MOOD_BY_SCORE, stressDescriptor } from "./constants.js";

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatReadableDate(isoDate) {
  if (!isoDate) return "";
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: dt.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
  });
}

export function todayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function currentTimeHHMM() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

export function showToast(message, type = "info") {
  const container = document.getElementById("toastContainer");
  if (!container) return;
  const el = document.createElement("div");
  el.className = `toast${type === "error" ? " toast-error" : ""}`;
  el.textContent = message;
  container.appendChild(el);
  window.setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.2s ease";
    window.setTimeout(() => el.remove(), 220);
  }, 3200);
}

export function confirmDialog({ title = "Confirm action", message = "Are you sure?", confirmLabel = "Confirm" }) {
  return new Promise((resolve) => {
    const backdrop = document.getElementById("confirmModalBackdrop");
    const titleEl = document.getElementById("confirmTitle");
    const msgEl = document.getElementById("confirmMessage");
    const okBtn = document.getElementById("confirmOkBtn");
    const cancelBtn = document.getElementById("confirmCancelBtn");
    const closeBtn = document.getElementById("closeConfirmModal");

    titleEl.textContent = title;
    msgEl.textContent = message;
    okBtn.textContent = confirmLabel;
    backdrop.hidden = false;

    const cleanup = (result) => {
      backdrop.hidden = true;
      okBtn.removeEventListener("click", onOk);
      cancelBtn.removeEventListener("click", onCancel);
      closeBtn.removeEventListener("click", onCancel);
      backdrop.removeEventListener("click", onBackdrop);
      resolve(result);
    };

    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onBackdrop = (e) => {
      if (e.target === backdrop) cleanup(false);
    };

    okBtn.addEventListener("click", onOk);
    cancelBtn.addEventListener("click", onCancel);
    closeBtn.addEventListener("click", onCancel);
    backdrop.addEventListener("click", onBackdrop);
  });
}

export function renderEntryCard(entry) {
  const mood = MOOD_BY_SCORE[entry.mood_score] || MOOD_BY_SCORE[3];
  const stressClass = entry.stress_level <= 3 ? "stress-pill low" : "stress-pill";
  const sleepBadge =
    entry.sleep_hours !== null && entry.sleep_hours !== undefined
      ? `<span class="pill">Sleep ${escapeHtml(entry.sleep_hours)}h</span>`
      : "";
  const energyBadge = `<span class="pill">Energy ${escapeHtml(entry.energy_level)}/5</span>`;

  const triggerPills = (entry.triggers || [])
    .map((t) => `<span class="pill pill-trigger">${escapeHtml(t)}</span>`)
    .join("");
  const copingPills = (entry.coping_actions || [])
    .map((c) => `<span class="pill pill-coping">${escapeHtml(c)}</span>`)
    .join("");
  const customTags = (entry.tags || [])
    .map((tg) => `<span class="pill">#${escapeHtml(tg)}</span>`)
    .join("");

  return `
    <article class="entry-card" data-entry-id="${entry.id}">
      <div class="entry-top">
        <div class="entry-meta-left">
          <span class="mood-pill mood-${entry.mood_score}">${mood.icon} ${escapeHtml(mood.label)}</span>
          <span class="${stressClass}">Stress ${entry.stress_level}/10 · ${stressDescriptor(entry.stress_level)}</span>
          <span class="entry-date">${escapeHtml(formatReadableDate(entry.entry_date))} · ${escapeHtml(entry.entry_time)}</span>
        </div>
        <div class="entry-actions">
          <button type="button" class="icon-btn ${entry.is_favorite ? "fav-active" : ""}" data-action="favorite" data-id="${entry.id}" title="${entry.is_favorite ? "Remove favorite" : "Mark as favorite"}" aria-label="Toggle favorite">${entry.is_favorite ? "★" : "☆"}</button>
          <button type="button" class="icon-btn" data-action="edit" data-id="${entry.id}" title="Edit entry" aria-label="Edit entry">✎</button>
          <button type="button" class="icon-btn" data-action="delete" data-id="${entry.id}" title="Delete entry" aria-label="Delete entry">🗑</button>
        </div>
      </div>
      ${entry.title ? `<h3 class="entry-title">${escapeHtml(entry.title)}</h3>` : ""}
      ${entry.reflection ? `<p class="entry-reflection">${escapeHtml(entry.reflection)}</p>` : ""}
      ${entry.gratitude ? `<p class="entry-gratitude"><strong>Grateful for:</strong> ${escapeHtml(entry.gratitude)}</p>` : ""}
      <div class="tag-row">
        ${sleepBadge}${energyBadge}${triggerPills}${copingPills}${customTags}
      </div>
    </article>
  `;
}
