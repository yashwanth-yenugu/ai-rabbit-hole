// IST calendar module (architecture candidate 6, 30 Dec 2026):
// every Asia/Kolkata offset, schedule and formatting rule lives
// here and nowhere else. India has no DST, so a fixed +05:30
// offset is exact. Two UTC/IST slips motivated this: the preview
// route dated runs by UTC day, and the trial archive key used the
// UTC date — both wrong for the first 5.5 hours of an IST day.
export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
export const IST_OFFSET_LABEL = "+05:30";

// Scheduled attempts in IST. cloudflare.config.ts holds the UTC
// cron expressions (20 3, 20 4, 50 4, 0 7 UTC); keep in sync.
export const SCHEDULE_IST = ["08:50", "09:50", "10:20", "12:30"] as const;
export const SCHEDULE_DESCRIPTION =
  "daily 08:50, 09:50, 10:20 and 12:30 IST";

// IST calendar day (YYYY-MM-DD) containing `now`.
export function istToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

// Strict YYYY-MM-DD naming a real calendar day (2026-02-30 is not
// one). Archive permalinks accept nothing else.
export function isValidIsoDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(iso + "T12:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

export function displayDate(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric",
  }).format(new Date(iso + "T12:00:00" + IST_OFFSET_LABEL));
}

// IST Monday of the week containing `date`, as YYYY-MM-DD. The
// trial rotates on Mondays (IST), so staleness is week-based: a
// demo regenerated late last week must not reset the clock and
// keep last week's tool for another week (28 Dec 2026 bug).
export function istWeekStart(date: Date): string {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const dow = ist.getUTCDay(); // 0 Sun .. 6 Sat, in IST wall time
  const monday = new Date(ist.getTime() - ((dow + 6) % 7) * 24 * 60 * 60 * 1000);
  return monday.toISOString().slice(0, 10);
}

// Midnight IST at the start of an ISO day, as an offset timestamp
// (feed entry time for drops predating stored generation times).
export const istDayStart = (iso: string): string =>
  `${iso}T00:00:00${IST_OFFSET_LABEL}`;

// The next scheduled attempt strictly after `now`.
export function nextScheduledRun(now: Date): Date {
  const istNow = new Date(now.getTime() + IST_OFFSET_MS);
  for (let day = 0; day < 2; day++) {
    for (const time of SCHEDULE_IST) {
      const [h, m] = time.split(":").map(Number);
      const candidateIst = Date.UTC(
        istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate() + day, h, m,
      );
      const candidate = new Date(candidateIst - IST_OFFSET_MS);
      if (candidate.getTime() > now.getTime()) return candidate;
    }
  }
  throw new Error("unreachable: no scheduled run in two days");
}

const istFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

// "27 Dec 2026, 10:20 IST" — every public run time is IST, labelled.
export function formatIst(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return Number.isNaN(d.getTime()) ? "unknown time" : `${istFormat.format(d)} IST`;
}
