const moscowFormat = new Intl.DateTimeFormat('en', {
  timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export const calendarDate = (date) => new Date(date + 'T12:00:00Z');

export function shiftDay(date, days) {
  const next = calendarDate(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

export const weekday = (date) => (calendarDate(date).getUTCDay() + 6) % 7;
export const monday = (date) => shiftDay(date, -weekday(date));
export const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
export const clock = (minutes) => [Math.floor(minutes / 60), minutes % 60].map((n) => String(n).padStart(2, '0')).join(':');
export const LESSON_PRICES = [700, 900, 1000, 1100, 1200];

export function moscowTime(timestamp = Date.now()) {
  const { year, month, day, hour, minute } = Object.fromEntries(
    moscowFormat.formatToParts(timestamp).map(({ type, value }) => [type, value]),
  );
  return { date: `${year}-${month}-${day}`, start: `${hour}:${minute}` };
}

export function canCancel(lesson, now = moscowTime()) {
  return Boolean(lesson && (lesson.date > now.date || (lesson.date === now.date && lesson.start > now.start)));
}

export function hasEnded(lesson, now = moscowTime()) {
  return Boolean(lesson && (lesson.date < now.date ||
    (lesson.date === now.date && minutes(lesson.start) + lesson.duration <= minutes(now.start))));
}

export function removalAction(lesson, now = moscowTime()) {
  if (canCancel(lesson, now)) return 'Отменить';
  return hasEnded(lesson, now) ? 'Удалить' : '';
}
