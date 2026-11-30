import type { AutomationTriggerConfig } from "../../core/automations";

function parseCronField(expr: string, min: number, max: number): Set<number> {
  const out = new Set<number>();
  const trimmed = expr.trim();
  if (!trimmed) throw new Error("Empty cron field");

  for (const part of trimmed.split(",")) {
    const p = part.trim();
    if (!p) continue;
    const stepSplit = p.split("/");
    const step = stepSplit[1] ? Number(stepSplit[1]) : 1;
    if (!Number.isInteger(step) || step <= 0) {
      throw new Error(`Invalid cron step "${p}"`);
    }
    const rangePart = stepSplit[0];
    if (rangePart === "*") {
      for (let v = min; v <= max; v += step) out.add(v);
    } else if (rangePart.includes("-")) {
      const [startStr, endStr] = rangePart.split("-");
      const start = Number(startStr);
      const end = Number(endStr);
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < min ||
        end > max ||
        start > end
      ) {
        throw new Error(`Invalid cron range "${p}"`);
      }
      for (let v = start; v <= end; v += step) out.add(v);
    } else {
      const val = Number(rangePart);
      if (!Number.isInteger(val) || val < min || val > max) {
        throw new Error(`Invalid cron value "${p}"`);
      }
      out.add(val);
    }
  }
  if (out.size === 0) throw new Error(`Cron field "${expr}" matched no values`);
  return out;
}

export function validateCronExpression(cronExpression: string): boolean {
  const parts = cronExpression.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  try {
    parseCronField(parts[0], 0, 59);
    parseCronField(parts[1], 0, 23);
    parseCronField(parts[2], 1, 31);
    parseCronField(parts[3], 1, 12);
    parseCronField(parts[4], 0, 6);
    return true;
  } catch {
    return false;
  }
}

function getZonedDateParts(
  date: Date,
  timezone: string
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
} {
  let tz = timezone || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(date);
  } catch {
    tz = "UTC";
  }

  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    weekday: "short",
  });
  const parts = fmt.formatToParts(date);
  const lookup = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    year: Number(lookup("year")),
    month: Number(lookup("month")),
    day: Number(lookup("day")),
    hour: Number(lookup("hour")) % 24,
    minute: Number(lookup("minute")),
    weekday: weekdayMap[lookup("weekday")] ?? date.getUTCDay(),
  };
}

function computeNextCronTime(cronExpression: string, fromDate: Date, timezone: string): Date {
  const parts = cronExpression.trim().split(/\s+/);
  if (parts.length !== 5) {
    throw new Error(`Invalid 5-field cron expression: "${cronExpression}"`);
  }
  const minutes = parseCronField(parts[0], 0, 59);
  const hours = parseCronField(parts[1], 0, 23);
  const days = parseCronField(parts[2], 1, 31);
  const months = parseCronField(parts[3], 1, 12);
  const weekdays = parseCronField(parts[4], 0, 6);

  // Advance by 1 minute and search up to 60 days (bounded)
  const cursor = new Date(fromDate.getTime());
  cursor.setUTCSeconds(0, 0);
  cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);

  const maxIterations = 60 * 24 * 60;
  for (let i = 0; i < maxIterations; i++) {
    const zp = getZonedDateParts(cursor, timezone);
    if (
      minutes.has(zp.minute) &&
      hours.has(zp.hour) &&
      days.has(zp.day) &&
      months.has(zp.month) &&
      weekdays.has(zp.weekday)
    ) {
      return cursor;
    }
    cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);
  }
  throw new Error(`No matching cron timestamp found within 60 days for "${cronExpression}"`);
}

export function computeNextRunAt(
  trigger: AutomationTriggerConfig,
  referenceDate: Date = new Date()
): string | undefined {
  if (trigger.mode !== "schedule") {
    return undefined;
  }

  const freq = trigger.frequency ?? "daily";
  const tz = trigger.timezone || "UTC";

  if (freq === "once") {
    if (!trigger.runAtIso) return undefined;
    const target = new Date(trigger.runAtIso);
    if (Number.isNaN(target.getTime())) return undefined;
    return target.getTime() > referenceDate.getTime() ? target.toISOString() : undefined;
  }

  if (freq === "interval") {
    const intervalMin = Math.max(1, Math.min(43_200, trigger.intervalMinutes ?? 60));
    return new Date(referenceDate.getTime() + intervalMin * 60_000).toISOString();
  }

  if (freq === "cron") {
    const expr = trigger.cronExpression?.trim() || "0 9 * * *";
    return computeNextCronTime(expr, referenceDate, tz).toISOString();
  }

  const targetHour = Math.max(0, Math.min(23, trigger.hourUtc ?? 9));
  const targetMinute = Math.max(0, Math.min(59, trigger.minuteUtc ?? 0));

  if (freq === "daily") {
    const cron = `${targetMinute} ${targetHour} * * *`;
    return computeNextCronTime(cron, referenceDate, tz).toISOString();
  }

  if (freq === "weekly") {
    const dow = Math.max(0, Math.min(6, trigger.dayOfWeek ?? 1));
    const cron = `${targetMinute} ${targetHour} * * ${dow}`;
    return computeNextCronTime(cron, referenceDate, tz).toISOString();
  }

  if (freq === "monthly") {
    const dom = Math.max(1, Math.min(28, trigger.dayOfMonth ?? 1));
    const cron = `${targetMinute} ${targetHour} ${dom} * *`;
    return computeNextCronTime(cron, referenceDate, tz).toISOString();
  }

  return undefined;
}

export function buildScheduledOccurrenceKey(scheduledIso: string, version: number): string {
  return `sched_${scheduledIso}_v${version}`;
}

/**
 * Evaluates missed schedule occurrences cleanly according to missedRunPolicy & maxCatchUpRuns,
 * never firing an unbounded catch-up storm after worker downtime.
 */
export function evaluateDueOccurrences(params: {
  trigger: AutomationTriggerConfig;
  version: number;
  nextRunAt?: string;
  now?: Date;
}): {
  dueOccurrences: Array<{ occurrenceKey: string; scheduledFor: string }>;
  nextScheduledAfterNow?: string;
} {
  const now = params.now ?? new Date();
  if (params.trigger.mode !== "schedule" || !params.nextRunAt) {
    return { dueOccurrences: [], nextScheduledAfterNow: params.nextRunAt };
  }

  const scheduledDate = new Date(params.nextRunAt);
  if (Number.isNaN(scheduledDate.getTime()) || scheduledDate.getTime() > now.getTime()) {
    return { dueOccurrences: [], nextScheduledAfterNow: params.nextRunAt };
  }

  if (params.trigger.frequency === "once") {
    return {
      dueOccurrences: [
        {
          occurrenceKey: buildScheduledOccurrenceKey(params.nextRunAt, params.version),
          scheduledFor: params.nextRunAt,
        },
      ],
      nextScheduledAfterNow: undefined,
    };
  }

  // Always compute next future run relative to `now` so we never fire multiple catch-up storms
  const futureNext = computeNextRunAt(params.trigger, now);

  if (params.trigger.missedRunPolicy === "skip") {
    // Only execute if it just became due within a 15-minute tolerance window
    const lagMs = now.getTime() - scheduledDate.getTime();
    if (lagMs > 15 * 60_000) {
      return { dueOccurrences: [], nextScheduledAfterNow: futureNext };
    }
  }

  const maxCatch = Math.max(1, Math.min(1, params.trigger.maxCatchUpRuns || 1));
  const dueOccurrences = [
    {
      occurrenceKey: buildScheduledOccurrenceKey(params.nextRunAt, params.version),
      scheduledFor: params.nextRunAt,
    },
  ].slice(0, maxCatch);

  return {
    dueOccurrences,
    nextScheduledAfterNow: futureNext,
  };
}
