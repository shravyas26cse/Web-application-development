export const MOODS = [
  { score: 1, label: "Awful", icon: "😞", color: "var(--mood-1)" },
  { score: 2, label: "Low", icon: "😔", color: "var(--mood-2)" },
  { score: 3, label: "Okay", icon: "😐", color: "var(--mood-3)" },
  { score: 4, label: "Good", icon: "🙂", color: "var(--mood-4)" },
  { score: 5, label: "Great", icon: "😊", color: "var(--mood-5)" },
];

export const MOOD_BY_SCORE = Object.fromEntries(MOODS.map((m) => [m.score, m]));

export const TRIGGERS = [
  "Work",
  "Deadlines",
  "Meetings",
  "Poor Sleep",
  "Screen Time",
  "Finances",
  "Relationships",
  "Health",
  "Commute",
  "Social",
  "Uncertainty",
  "Noise",
];

export const COPING_ACTIONS = [
  "Walk",
  "Deep Breathing",
  "Journaling",
  "Stretching",
  "Rest",
  "Music",
  "Reading",
  "Talked to Friend",
  "Nature",
  "Hydration",
  "Boundaries",
  "Exercise",
];

export const BREATHING_TECHNIQUES = {
  box: {
    id: "box",
    name: "Box Breathing",
    subtitle: "4-4-4-4 · Steady focus & reset",
    description: "Used to quickly quiet a racing mind and regain grounded clarity before meetings or exams.",
    phases: [
      { label: "Inhale", seconds: 4, scale: 1.08 },
      { label: "Hold", seconds: 4, scale: 1.08 },
      { label: "Exhale", seconds: 4, scale: 0.72 },
      { label: "Hold", seconds: 4, scale: 0.72 },
    ],
  },
  "4-7-8": {
    id: "4-7-8",
    name: "4-7-8 Calm",
    subtitle: "4-7-8 · Ease anxiety & sleep",
    description: "A longer exhale activates your parasympathetic nervous system, helping your body let go of tension.",
    phases: [
      { label: "Inhale", seconds: 4, scale: 1.08 },
      { label: "Hold", seconds: 7, scale: 1.08 },
      { label: "Exhale", seconds: 8, scale: 0.72 },
    ],
  },
  coherent: {
    id: "coherent",
    name: "Coherent Breath",
    subtitle: "5-5 · Gentle everyday balance",
    description: "Slow, balanced breaths around 6 cycles per minute to soothe everyday stress.",
    phases: [
      { label: "Inhale", seconds: 5, scale: 1.08 },
      { label: "Exhale", seconds: 5, scale: 0.72 },
    ],
  },
};

export const GROUNDING_STEPS = [
  { count: 5, sense: "See", text: "Notice five quiet objects around you right now." },
  { count: 4, sense: "Touch", text: "Feel four physical sensations (chair, floor, fabric, cool air)." },
  { count: 3, sense: "Hear", text: "Listen for three distinct sounds near or far." },
  { count: 2, sense: "Smell", text: "Notice two scents in the air around you." },
  { count: 1, sense: "Taste", text: "Take one slow breath and notice the taste or freshness in your mouth." },
];

export function stressDescriptor(level) {
  const n = Number(level);
  if (n <= 3) return "Calm";
  if (n <= 6) return "Moderate";
  if (n <= 8) return "High";
  return "Overwhelmed";
}
