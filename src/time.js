// Dates and opening hours in the clinic's own time zone.

export const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
export const HOUR = 3_600_000;
export const MINUTE = 60_000;

const capital = (word) => word[0].toUpperCase() + word.slice(1);

/** "09:00-18:00" -> { from: 540, to: 1080 } in minutes. "closed" -> null. */
export function parseRange(text) {
  if (String(text).trim().toLowerCase() === "closed") return null;
  const match = /^(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})$/.exec(String(text).trim());
  if (!match) throw new Error("not a time range");
  const [fromHour, fromMinute, toHour, toMinute] = match.slice(1).map(Number);
  const from = fromHour * 60 + fromMinute;
  const to = toHour * 60 + toMinute;
  if (fromMinute > 59 || toMinute > 59 || from >= to || to > 1440) throw new Error("not a time range");
  return { from, to };
}

/** The clinic's local weekday and minute of the day. */
export function localTime(at, timezone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, value]),
  );
  return {
    day: parts.weekday.toLowerCase(),
    minute: Number(parts.hour) * 60 + Number(parts.minute),
    text: `${parts.weekday} ${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute}`,
  };
}

export function isWithin(at, timezone, range) {
  const { minute } = localTime(at, timezone);
  return minute >= range.from && minute < range.to;
}

const clock = (minute) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

/** One line saying whether the clinic is open, and when it next opens if not. */
export function openStatus(at, timezone, hours) {
  const { day, minute } = localTime(at, timezone);
  const today = hours[day];
  if (today && minute >= today.from && minute < today.to) {
    return `The clinic is open now, until ${clock(today.to)} today.`;
  }
  if (today && minute < today.from) return `The clinic is closed now. It opens today at ${clock(today.from)}.`;
  for (let ahead = 1; ahead <= 7; ahead += 1) {
    const next = DAYS[(DAYS.indexOf(day) + ahead) % 7];
    if (hours[next]) {
      return `The clinic is closed now. It next opens ${ahead === 1 ? "tomorrow, " : "on "}${capital(next)}, at ${clock(hours[next].from)}.`;
    }
  }
  return "The clinic is closed now.";
}

export function describeHours(hours) {
  return [...DAYS.slice(1), DAYS[0]].map((day) => {
    const range = hours[day];
    if (!range) return `${capital(day)}: closed`;
    if (range.from === 0 && range.to === 1440) return `${capital(day)}: open all day`;
    return `${capital(day)}: ${clock(range.from)} to ${clock(range.to)}`;
  });
}

/**
 * When to send a message that is best sent at `target`, but only inside
 * `range` and between `earliest` and `latest`. Returns null if nothing fits.
 */
export function nearestAllowed({ target, earliest, latest, timezone, range }) {
  const step = 15 * MINUTE;
  for (let offset = 0; target + offset <= latest || target - offset >= earliest; offset += step) {
    if (target + offset <= latest && isWithin(target + offset, timezone, range)) return target + offset;
    if (target - offset >= earliest && isWithin(target - offset, timezone, range)) return target - offset;
  }
  return null;
}
