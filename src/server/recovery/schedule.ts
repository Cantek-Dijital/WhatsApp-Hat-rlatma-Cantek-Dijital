import type { FlowSettingsData, FlowStep } from './settings';

type Quiet = { start: string; end: string } | null;

const formatters = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

type LocalParts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

function localParts(at: Date, timeZone: string): LocalParts {
  const out: Record<string, number> = {};
  for (const p of getFormatter(timeZone).formatToParts(at)) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return {
    year: out.year,
    month: out.month,
    day: out.day,
    hour: out.hour % 24,
    minute: out.minute,
    second: out.second,
  };
}

/** Offset (ms) of the zone from UTC at the given instant. */
function zoneOffsetMs(at: Date, timeZone: string): number {
  const p = localParts(at, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** Converts a wall-clock time in the zone to the UTC instant. */
function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  let result = guess - zoneOffsetMs(new Date(guess), timeZone);
  // Re-check once so DST transitions near the guess resolve correctly.
  result = guess - zoneOffsetMs(new Date(result), timeZone);
  return new Date(result);
}

function parseHm(value: string): number {
  const [h, m] = value.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Moves `at` to the end of the quiet window when it falls inside it.
 * Start is inclusive, end is exclusive. Windows may span midnight.
 */
export function shiftOutOfQuietHours(at: Date, quiet: Quiet, timeZone: string): Date {
  if (!quiet) return at;
  const start = parseHm(quiet.start);
  const end = parseHm(quiet.end);
  if (start === end) return at;

  const p = localParts(at, timeZone);
  const minutes = p.hour * 60 + p.minute;
  const inQuiet = start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
  if (!inQuiet) return at;

  // Window ends the next calendar day when we are in the evening part of a midnight-spanning window.
  const dayOffset = start > end && minutes >= start ? 1 : 0;
  const base = new Date(Date.UTC(p.year, p.month - 1, p.day + dayOffset));
  return zonedTimeToUtc(
    base.getUTCFullYear(),
    base.getUTCMonth() + 1,
    base.getUTCDate(),
    Math.floor(end / 60),
    end % 60,
    timeZone,
  );
}

export function computeStepSendAt(
  lastActivity: Date,
  step: FlowStep,
  quiet: FlowSettingsData['quietHours'],
  timeZone: string,
): Date {
  const raw = new Date(lastActivity.getTime() + step.delayMinutes * 60_000);
  return shiftOutOfQuietHours(raw, quiet, timeZone);
}
