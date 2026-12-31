// The archive time boxes: a date, and a 24-hour UTC time typed as four digits.
// (A browser's own date-and-time box shows AM and PM, which reads like local time.)

/** "0337", "337" or "03:37", with or without a Z -> "03:37"; null if not a time. */
export function zTime(text) {
  const m = /^([01]?\d|2[0-3]):?([0-5]\d)\s*z?$/i.exec(text.trim());
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}

/** What the two boxes show for a moment. */
export function zFields(time) {
  const iso = new Date(time).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

/** The moment meant by the two boxes; a blank date means today (UTC). */
export function zMoment(date, text, now = Date.now()) {
  const time = zTime(text);
  const t = time ? Date.parse(`${date || zFields(now).date}T${time}Z`) : NaN;
  return Number.isFinite(t) ? t : null;
}
