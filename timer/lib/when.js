// Works out which reminder is due, in the phone's own time zone.
const LATE = 180; // minutes: a missed ring still goes out up to 3 hours later

export function localTime(ms, tz) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(ms).map((x) => [x.type, x.value]),
  );
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, time: `${p.hour}:${p.minute}`, day: new Date(date + "T00:00:00Z").getUTCDay() };
}

const minutes = (t) => +t.slice(0, 2) * 60 + +t.slice(3);

// Returns the newest due slot, like "2026-12-24T11:00", or "".
export function dueSlot({ days, times, tz }, ms) {
  const now = localTime(ms + 90_000, tz); // a ring that starts a few seconds early still counts
  const before = localTime(ms + 90_000 - 86_400_000, tz);
  let best = "";
  for (const [d, wait] of [[now, 0], [before, 1440]]) {
    if (!days.includes(d.day)) continue;
    for (const t of times) {
      const late = minutes(now.time) + wait - minutes(t);
      const slot = `${d.date}T${t}`;
      if (late >= 0 && late <= LATE && slot > best) best = slot;
    }
  }
  return best;
}
