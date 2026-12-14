import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';

dayjs.extend(utc);
dayjs.extend(timezone);

export const IST_TZ = 'Asia/Kolkata';

export function toUtcDate(dateInput: string | Date): Date {
  if (dateInput instanceof Date) {
    const str = dayjs.utc(dateInput).format('YYYY-MM-DD');
    return new Date(`${str}T00:00:00.000Z`);
  }
  const normalized = dayjs(dateInput).format('YYYY-MM-DD');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized) || normalized === 'Invalid Date') {
    throw new Error(`Invalid date: ${dateInput}`);
  }
  return new Date(`${normalized}T00:00:00.000Z`);
}

export function formatDateStr(dateInput: string | Date): string {
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
    return dateInput;
  }
  return dayjs.utc(dateInput).format('YYYY-MM-DD');
}

export function todayIstDateStr(): string {
  return dayjs().tz(IST_TZ).format('YYYY-MM-DD');
}

/**
 * Returns the most recent calendar date for which confirmed NSE/BSE EOD bhavcopy
 * could reasonably be published (Mon-Fri, using previous trading weekday before 18:00 IST).
 */
export function latestExpectedEodDateStr(): string {
  const nowIst = dayjs().tz(IST_TZ);
  let cursor = nowIst;
  const dow = cursor.day(); // 0=Sun, 6=Sat

  if (dow === 6) {
    cursor = cursor.subtract(1, 'day');
  } else if (dow === 0) {
    cursor = cursor.subtract(2, 'day');
  } else if (cursor.hour() < 18) {
    cursor = dow === 1 ? cursor.subtract(3, 'day') : cursor.subtract(1, 'day');
  }

  return cursor.format('YYYY-MM-DD');
}

export function isAfterIstToday(dateStr: string): boolean {
  return dateStr > todayIstDateStr();
}

export function addDaysStr(dateStr: string, days: number): string {
  return dayjs.utc(dateStr).add(days, 'day').format('YYYY-MM-DD');
}

export function subtractMonthsStr(dateStr: string, months: number): string {
  return dayjs.utc(dateStr).subtract(months, 'month').format('YYYY-MM-DD');
}

export function subtractYearsStr(dateStr: string, years: number): string {
  return dayjs.utc(dateStr).subtract(years, 'year').format('YYYY-MM-DD');
}
