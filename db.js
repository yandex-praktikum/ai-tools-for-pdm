const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = path.join(__dirname, 'data.sqlite');
const SLOT_TIMES = ['09:00', '11:00', '13:00', '15:00', '17:00'];

const db = new DatabaseSync(DB_PATH);

db.exec(`
CREATE TABLE IF NOT EXISTS walk_slots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  walk_date TEXT NOT NULL,
  slot_time TEXT NOT NULL,
  booked_by TEXT,
  booked_at TEXT,
  UNIQUE (walk_date, slot_time),
  CHECK (
    (booked_by IS NULL AND booked_at IS NULL)
    OR
    (booked_by IS NOT NULL AND booked_at IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS feedings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_name TEXT NOT NULL,
  fed_at TEXT NOT NULL
);
`);

// Текущая дата по локальному времени сервера в формате YYYY-MM-DD.
function today() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const insertSlot = db.prepare(
  'INSERT OR IGNORE INTO walk_slots (walk_date, slot_time) VALUES (?, ?)'
);
const selectSlots = db.prepare(
  'SELECT slot_time, booked_by, booked_at FROM walk_slots WHERE walk_date = ? ORDER BY slot_time'
);

// Создаёт пять слотов на дату, если их ещё нет (UNIQUE не даёт дублей).
function ensureSlots(date) {
  for (const time of SLOT_TIMES) insertSlot.run(date, time);
}

function getSlots(date) {
  ensureSlots(date);
  return selectSlots.all(date);
}

const selectSlot = db.prepare(
  'SELECT slot_time, booked_by, booked_at FROM walk_slots WHERE walk_date = ? AND slot_time = ?'
);

// Атомарная запись: одна операция UPDATE меняет строку, только если слот ещё свободен
// (booked_by IS NULL). Отдельного «прочитать, потом записать» нет, поэтому два
// одновременных запроса не могут оба занять слот, а первое ФИО не перезаписывается.
const bookFreeSlot = db.prepare(`
  UPDATE walk_slots
     SET booked_by = ?, booked_at = ?
   WHERE walk_date = ? AND slot_time = ? AND booked_by IS NULL
`);

// Возвращает { status: 'ok' | 'conflict' | 'not_found', slot }.
function bookSlot(date, time, name) {
  if (!SLOT_TIMES.includes(time)) return { status: 'not_found' };
  ensureSlots(date);
  const result = bookFreeSlot.run(name, new Date().toISOString(), date, time);
  const slot = selectSlot.get(date, time);
  // changes === 0: слот уже был занят к моменту запроса — конфликт, запись не изменена.
  return { status: result.changes === 1 ? 'ok' : 'conflict', slot };
}

const selectLastFeeding = db.prepare(
  'SELECT employee_name, fed_at FROM feedings ORDER BY fed_at DESC, id DESC LIMIT 1'
);
const insertFeeding = db.prepare(
  'INSERT INTO feedings (employee_name, fed_at) VALUES (?, ?)'
);

// Последнее кормление или null, если отметок ещё не было.
function getLastFeeding() {
  return selectLastFeeding.get() ?? null;
}

function addFeeding(name) {
  insertFeeding.run(name, new Date().toISOString());
  return getLastFeeding();
}

module.exports = { today, getSlots, bookSlot, getLastFeeding, addFeeding, DB_PATH };
