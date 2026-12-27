// Optional realistic 30-day sample dataset for previewing charts & patterns.
// Every record is marked `isSample: true` so it can be cleared in one tap.

const DAY_MS = 24 * 60 * 60 * 1000;

function seededRand(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const HOUR_SLOTS = [
  { hour: 7, min: 30, trigger: 'Waking up', weight: 0.72 },
  { hour: 8, min: 35, trigger: 'Coffee', weight: 0.90 },
  { hour: 10, min: 45, trigger: 'Work break', weight: 0.58 },
  { hour: 13, min: 15, trigger: 'After meal', weight: 0.85 },
  { hour: 15, min: 40, trigger: 'Stress', weight: 0.68 },
  { hour: 17, min: 25, trigger: 'Driving', weight: 0.52 },
  { hour: 19, min: 50, trigger: 'After meal', weight: 0.78 },
  { hour: 21, min: 30, trigger: 'Boredom', weight: 0.62 },
  { hour: 22, min: 55, trigger: 'Social', weight: 0.34 },
];

const NOTES = {
  Coffee: ['With morning coffee', 'First cup of the day', ''],
  Stress: ['Busy afternoon deadline', 'Tight meeting', 'Deep breaths helped', ''],
  'After meal': ['Right after lunch', 'After dinner', ''],
  'Work break': ['Stepped outside for 5 min', ''],
  Boredom: ['Scrolling on phone', 'Watching TV', ''],
  Social: ['Friends outside', 'Weekend hangout', ''],
  Driving: ['Stuck in traffic', ''],
  'Waking up': ['Before breakfast', ''],
};

export function generateSampleEvents(now = Date.now()) {
  const rand = seededRand(4219);
  const events = [];
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const todayStart = today.getTime();

  for (let d = 29; d >= 0; d--) {
    const dayStart = todayStart - d * DAY_MS;
    const isWeekend = new Date(dayStart).getDay() === 0 || new Date(dayStart).getDay() === 6;
    // Gradual healthy downward trend from 30 days ago to today
    const progress = (29 - d) / 29; // 0 -> 1
    const smokeProbScale = 0.82 - progress * 0.45; // drops over time
    const cravingScale = 1.0 - progress * 0.25;

    for (const slot of HOUR_SLOTS) {
      const jitterMin = Math.round((rand() - 0.5) * 44);
      const ts = dayStart + slot.hour * 3600000 + (slot.min + jitterMin) * 60000;
      if (ts > now - 5 * 60000) continue; // never create future events

      const weekendBoost = isWeekend && (slot.trigger === 'Social' || slot.trigger === 'Boredom') ? 0.22 : 0;
      const pCrave = Math.min(0.95, slot.weight * cravingScale + weekendBoost);

      if (rand() < pCrave) {
        const trigger = slot.trigger;
        const notesArr = NOTES[trigger] || [''];
        const intensity = Math.max(1, Math.min(5, Math.round(2.4 + (1 - progress) * 1.3 + (rand() - 0.5) * 2)));
        events.push({
          type: 'craving',
          timestamp: ts,
          intensity,
          trigger,
          note: notesArr[Math.floor(rand() * notesArr.length)],
          isSample: true,
        });

        // Some cravings turn into smoking events 3–8 minutes later
        if (rand() < smokeProbScale) {
          const smokeTs = ts + (3 + Math.floor(rand() * 6)) * 60000;
          if (smokeTs <= now - 60000) {
            events.push({
              type: 'smoke',
              timestamp: smokeTs,
              intensity: null,
              trigger,
              note: '',
              isSample: true,
            });
          }
        }
      } else if (rand() < smokeProbScale * 0.22) {
        // Occasional unlogged-craving smoke
        events.push({
          type: 'smoke',
          timestamp: ts,
          intensity: null,
          trigger: slot.trigger,
          note: '',
          isSample: true,
        });
      }
    }
  }

  return events;
}
