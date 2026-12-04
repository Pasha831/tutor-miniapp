import { LESSON_PRICES, calendarDate, canCancel, clock, minutes, moscowTime, removalAction, shiftDay, weekday } from './public/js/schedule-dates.js';

const dayLabel = new Intl.DateTimeFormat('ru', { timeZone: 'UTC', day: 'numeric', month: 'long' });
const invalid = (error) => ({ status: 400, error });
const unavailable = { status: 404, error: 'Занятие не найдено' };
const past = { status: 409, error: 'Это занятие уже началось или прошло' };
const key = (id, occurrence) => `${id}/${occurrence}`;
const isStart = (value) => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5][05]$/.test(value);

function overlaps(a, b) {
  const start = minutes(a.start);
  const otherStart = minutes(b.start);
  return start < otherStart + b.duration && otherStart < start + a.duration;
}

function conflictError(lesson) {
  const date = dayLabel.format(calendarDate(lesson.date));
  return { status: 409, error: `Это время занято: ${date}, ${lesson.student_name}, ${lesson.start}–${clock(minutes(lesson.start) + lesson.duration)}.` };
}

export function createScheduleStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schedule_lessons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      start TEXT NOT NULL,
      duration INTEGER NOT NULL,
      note TEXT NOT NULL,
      weekly INTEGER NOT NULL CHECK (weekly IN (0, 1))
    );
    CREATE INDEX IF NOT EXISTS idx_schedule_student ON schedule_lessons(student_id);
    CREATE TABLE IF NOT EXISTS schedule_exceptions (
      lesson_id INTEGER NOT NULL REFERENCES schedule_lessons(id) ON DELETE CASCADE,
      occurrence TEXT NOT NULL,
      date TEXT,
      start TEXT,
      duration INTEGER,
      note TEXT,
      PRIMARY KEY (lesson_id, occurrence)
    );
  `);
  for (const table of ['schedule_lessons', 'schedule_exceptions']) {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some(({ name }) => name === 'price')) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN price INTEGER CHECK (price IN (${LESSON_PRICES.join(',')}))`);
    }
  }
  const rules = db.prepare(`
    SELECT l.*, s.name AS student_name FROM schedule_lessons l
    JOIN students s ON s.id = l.student_id WHERE s.tutor_id = ?
  `);
  const exceptions = db.prepare(`
    SELECT e.*, l.student_id, s.name AS student_name FROM schedule_exceptions e
    JOIN schedule_lessons l ON l.id = e.lesson_id JOIN students s ON s.id = l.student_id
    WHERE s.tutor_id = ?
  `);
  const student = db.prepare('SELECT id FROM students WHERE tutor_id = ? AND id = ?');
  const insert = db.prepare('INSERT INTO schedule_lessons (student_id,date,start,duration,note,weekly,price) VALUES (?,?,?,?,?,?,?)');
  const change = db.prepare('UPDATE schedule_lessons SET date=?, start=?, duration=?, note=?, price=? WHERE id=?');
  const remove = db.prepare('DELETE FROM schedule_lessons WHERE id=?');
  const override = db.prepare(`
    INSERT INTO schedule_exceptions (lesson_id,occurrence,date,start,duration,note,price) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(lesson_id, occurrence) DO UPDATE SET date=excluded.date, start=excluded.start,
      duration=excluded.duration, note=excluded.note, price=excluded.price
  `);

  function read(tutorId) {
    return {
      rules: rules.all(tutorId),
      exceptions: new Map(exceptions.all(tutorId).map((item) => [key(item.lesson_id, item.occurrence), item])),
    };
  }

  function occurrence(schedule, rule, date) {
    if (date < rule.date || (rule.weekly ? weekday(date) !== weekday(rule.date) : date !== rule.date)) return;
    const amended = schedule.exceptions.get(key(rule.id, date));
    if (amended && !amended.date) return;
    const { start, duration, note, price } = amended || rule;
    return {
      id: rule.id, occurrence: date, date: amended?.date || date, start, duration, note, price,
      weekly: Boolean(rule.weekly), student_id: rule.student_id, student_name: rule.student_name,
    };
  }

  function onDate(schedule, date) {
    const regular = schedule.rules.map((rule) => occurrence(schedule, rule, date)).filter((item) => item?.date === date);
    for (const amended of schedule.exceptions.values()) {
      if (amended.date !== date || amended.occurrence === date) continue;
      const rule = schedule.rules.find((item) => item.id === amended.lesson_id);
      const item = occurrence(schedule, rule, amended.occurrence);
      if (item) regular.push(item);
    }
    return regular.sort((a, b) => a.start.localeCompare(b.start));
  }

  function findConflict(schedule, item, weekly, ignoredKey) {
    const dates = new Set([item.date]);
    if (weekly) {
      // После первого обычного совпадения двух недельных слотов картина повторяется.
      // Разовые занятия и переносы проверяются на их фактические даты.
      for (const rule of schedule.rules) {
        if (weekday(rule.date) !== weekday(item.date)) continue;
        if (!rule.weekly) { if (rule.date >= item.date) dates.add(rule.date); continue; }
        const start = rule.date > item.date ? rule.date : item.date;
        let date = start;
        while (schedule.exceptions.has(key(rule.id, date))) date = shiftDay(date, 7);
        dates.add(date);
      }
      for (const amended of schedule.exceptions.values()) {
        if (amended.date && amended.date >= item.date && weekday(amended.date) === weekday(item.date)) dates.add(amended.date);
      }
    }
    for (const date of [...dates].sort()) {
      const conflict = onDate(schedule, date).find((other) => key(other.id, other.occurrence) !== ignoredKey && overlaps(item, other));
      if (conflict) return conflict;
    }
  }

  function upcoming(tutorId, studentId) {
    const now = moscowTime();
    const schedule = read(tutorId);
    const candidates = [];
    const add = (item) => {
      if (item && (item.date > now.date || (item.date === now.date && item.start >= now.start))) {
        candidates.push(item);
        return true;
      }
      return false;
    };
    for (const rule of schedule.rules) {
      if (studentId && rule.student_id !== studentId) continue;
      if (!rule.weekly) {
        add(occurrence(schedule, rule, rule.date));
        continue;
      }
      const first = rule.date > now.date ? rule.date : now.date;
      let date = shiftDay(first, (weekday(rule.date) - weekday(first) + 7) % 7);
      for (let found = 0; found < 3 && /^\d{4}-\d{2}-\d{2}$/.test(date); date = shiftDay(date, 7)) {
        if (!schedule.exceptions.has(key(rule.id, date)) && add(occurrence(schedule, rule, date))) found += 1;
      }
    }
    const rulesById = new Map(schedule.rules.map((rule) => [rule.id, rule]));
    for (const amended of schedule.exceptions.values()) {
      if (!amended.date || (studentId && amended.student_id !== studentId)) continue;
      add(occurrence(schedule, rulesById.get(amended.lesson_id), amended.occurrence));
    }
    const counts = new Map();
    return candidates.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start)).filter((item) => {
      const count = counts.get(item.student_id) || 0;
      if (count === 3) return false;
      counts.set(item.student_id, count + 1);
      return true;
    });
  }

  function transaction(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    upcoming,
    week(tutorId, start) {
      const schedule = read(tutorId);
      return Array.from({ length: 7 }, (_, index) => onDate(schedule, shiftDay(start, index))).flat();
    },
    create(tutorId, item, weeklySlots) {
      return transaction(() => {
        if (!student.get(tutorId, item.student_id)) return invalid('Выберите ученика из журнала');
        const schedule = read(tutorId);
        const items = [item, ...(weeklySlots || []).map(({ day, start }) => ({
          ...item, date: shiftDay(item.date, (day - weekday(item.date) + 7) % 7), start,
        }))];
        for (const planned of items) {
          const conflict = findConflict(schedule, planned, Boolean(weeklySlots));
          if (conflict) return conflictError(conflict);
        }
        for (const planned of items) {
          insert.run(item.student_id, planned.date, planned.start, item.duration, item.note, Number(Boolean(weeklySlots)), item.price ?? null);
        }
        return { status: 201 };
      });
    },
    update(tutorId, id, date, edits) {
      return transaction(() => {
        const schedule = read(tutorId);
        const rule = schedule.rules.find((item) => item.id === id);
        const current = rule && occurrence(schedule, rule, date);
        if (!current) return unavailable;
        if (!canCancel(current)) return past;
        const conflict = findConflict(schedule, edits, false, key(id, date));
        if (conflict) return conflictError(conflict);
        const price = edits.price === undefined ? current.price : edits.price;
        if (rule.weekly) override.run(id, date, edits.date, edits.start, edits.duration, edits.note, price);
        else change.run(edits.date, edits.start, edits.duration, edits.note, price, id);
        return { status: 204 };
      });
    },
    cancel(tutorId, id, date) {
      return transaction(() => {
        const schedule = read(tutorId);
        const rule = schedule.rules.find((item) => item.id === id);
        const current = rule && occurrence(schedule, rule, date);
        if (!current) return unavailable;
        if (!removalAction(current)) return past;
        if (rule.weekly) override.run(id, date, null, null, null, null, null);
        else remove.run(id);
        return { status: 204 };
      });
    },
  };
}

export function registerScheduleRoutes(tutor, store, validDate) {
  function fields(body) {
    const { date, start, duration, note = '', price } = body || {};
    if (!validDate(date) || !isStart(start) || ![30, 45, 60, 90].includes(duration) ||
        minutes(start) + duration > 1440 || typeof note !== 'string' || note.length > 160) return;
    return { date, start, duration, note: note.trim(), price };
  }

  function validPrice(price) {
    return price === undefined || price === null || LESSON_PRICES.includes(price);
  }

  function send(res, result) {
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.status(result.status).end();
  }

  tutor.get('/schedule', (req, res) => {
    const { week } = req.query;
    if (!validDate(week) || weekday(week) !== 0 || !validDate(shiftDay(week, 6))) {
      return send(res, invalid('Укажите понедельник нужной недели'));
    }
    return res.set('Cache-Control', 'private, no-store').json(store.week(req.tutorId, week));
  });

  tutor.get('/schedule/upcoming', (req, res) => {
    const { student_id } = req.query;
    const id = Number(student_id);
    if (student_id !== undefined && (typeof student_id !== 'string' || !Number.isSafeInteger(id) || id < 1)) {
      return send(res, invalid('Укажите ученика из журнала'));
    }
    return res.set('Cache-Control', 'private, no-store').json(store.upcoming(req.tutorId, id));
  });

  tutor.post('/schedule', (req, res) => {
    if (!validPrice(req.body?.price)) return send(res, invalid('Выберите стоимость из списка'));
    const item = fields(req.body);
    const { student_id, repeat } = req.body || {};
    if (!item || !Number.isSafeInteger(student_id) || student_id < 1) {
      return send(res, invalid('Проверьте ученика, дату, время и длительность'));
    }
    if (repeat !== undefined) {
      const seen = new Set([weekday(item.date)]);
      if (!Array.isArray(repeat) || repeat.length > 6) return send(res, invalid('Проверьте дни повторения'));
      for (const slot of repeat) {
        if (!slot || !Number.isInteger(slot.day) || slot.day < 0 || slot.day > 6 || seen.has(slot.day) ||
            !isStart(slot.start) || minutes(slot.start) + item.duration > 1440 ||
            !validDate(shiftDay(item.date, (slot.day - weekday(item.date) + 7) % 7))) {
          return send(res, invalid('Проверьте дни и время повторения'));
        }
        seen.add(slot.day);
      }
    }
    return send(res, store.create(req.tutorId, { ...item, student_id }, repeat));
  });

  function lessonTarget(req, res, next) {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1 || !validDate(req.params.occurrence)) return send(res, unavailable);
    req.scheduleId = id;
    next();
  }

  tutor.patch('/schedule/:id/:occurrence', lessonTarget, (req, res) => {
    if (!validPrice(req.body?.price)) return send(res, invalid('Выберите стоимость из списка'));
    const item = fields(req.body);
    if (!item) return send(res, invalid('Проверьте дату, время и длительность'));
    return send(res, store.update(req.tutorId, req.scheduleId, req.params.occurrence, item));
  });

  tutor.delete('/schedule/:id/:occurrence', lessonTarget, (req, res) => {
    return send(res, store.cancel(req.tutorId, req.scheduleId, req.params.occurrence));
  });
}
