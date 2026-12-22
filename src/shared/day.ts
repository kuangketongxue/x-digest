// 日期分桶：全部按 Asia/Shanghai（UTC+8）切“一天”
const OFFSET_MS = 8 * 60 * 60 * 1000;

/** Date -> Asia/Shanghai 的 YYYY-MM-DD */
export function dayKey(input: Date = new Date()): string {
  return new Date(input.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}

/** 某天的 [start, end) 的 Unix 毫秒区间（北京时间 00:00 起） */
export function dayRange(day: string): { start: number; end: number } {
  const [y, m, d] = day.split("-").map(Number);
  const start = Date.UTC(y, m - 1, d) - OFFSET_MS;
  return { start, end: start + 24 * 60 * 60 * 1000 };
}

export function shiftDay(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = Date.UTC(y, m - 1, d) + delta * 24 * 60 * 60 * 1000;
  return new Date(t).toISOString().slice(0, 10);
}

export function todayKey(now: Date = new Date()): string {
  return dayKey(now);
}

export function yesterdayKey(now: Date = new Date()): string {
  return shiftDay(dayKey(now), -1);
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

/** 北京时间下的星期与 HH:MM */
export function dayLabel(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return WEEKDAYS[dt.getUTCDay()];
}

export function timeLabel(iso: string): string {
  const dt = new Date(new Date(iso).getTime() + OFFSET_MS);
  return `${String(dt.getUTCHours()).padStart(2, "0")}:${String(dt.getUTCMinutes()).padStart(2, "0")}`;
}
