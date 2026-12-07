const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const dataDirectory = path.join(__dirname, 'data');
const databasePath = path.join(dataDirectory, 'boris.sqlite');
const slotTimes = ['09:00', '11:00', '13:00', '15:00', '17:00'];

function getMoscowDate() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Europe/Moscow',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function initializeDatabase() {
  fs.mkdirSync(dataDirectory, { recursive: true });
  const database = openDatabase();

  database.exec(`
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

  const insertSlot = database.prepare(`
    INSERT OR IGNORE INTO walk_slots (walk_date, slot_time)
    VALUES (?, ?)
  `);
  const currentDate = getMoscowDate();

  for (const slotTime of slotTimes) {
    insertSlot.run(currentDate, slotTime);
  }

  database.close();
  return { databasePath, currentDate, slotTimes };
}

function openDatabase() {
  fs.mkdirSync(dataDirectory, { recursive: true });
  const database = new DatabaseSync(databasePath);
  database.exec(`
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
  return database;
}

function ensureSlots(database, walkDate) {
  const insertSlot = database.prepare(`
    INSERT OR IGNORE INTO walk_slots (walk_date, slot_time)
    VALUES (?, ?)
  `);
  for (const slotTime of slotTimes) {
    insertSlot.run(walkDate, slotTime);
  }
}

function getState(walkDate) {
  const database = openDatabase();
  ensureSlots(database, walkDate);
  const slots = database.prepare(`
    SELECT id, walk_date AS walkDate, slot_time AS slotTime,
           booked_by AS bookedBy, booked_at AS bookedAt
    FROM walk_slots
    WHERE walk_date = ?
    ORDER BY slot_time
  `).all(walkDate);
  const feeding = database.prepare(`
    SELECT employee_name AS employeeName, fed_at AS fedAt
    FROM feedings
    ORDER BY id DESC
    LIMIT 1
  `).get() || null;
  database.close();
  return { slots, feeding };
}

function bookSlot(walkDate, slotTime, employeeName) {
  const database = openDatabase();
  ensureSlots(database, walkDate);
  const bookedAt = new Date().toISOString();
  const result = database.prepare(`
    UPDATE walk_slots
    SET booked_by = ?, booked_at = ?
    WHERE walk_date = ?
      AND slot_time = ?
      AND booked_by IS NULL
      AND booked_at IS NULL
  `).run(employeeName, bookedAt, walkDate, slotTime);
  const slot = database.prepare(`
    SELECT id, walk_date AS walkDate, slot_time AS slotTime,
           booked_by AS bookedBy, booked_at AS bookedAt
    FROM walk_slots
    WHERE walk_date = ? AND slot_time = ?
  `).get(walkDate, slotTime);
  database.close();
  return { booked: result.changes === 1, slot };
}

function addFeeding(employeeName) {
  const database = openDatabase();
  const fedAt = new Date().toISOString();
  database.prepare(`
    INSERT INTO feedings (employee_name, fed_at)
    VALUES (?, ?)
  `).run(employeeName, fedAt);
  const feeding = database.prepare(`
    SELECT employee_name AS employeeName, fed_at AS fedAt
    FROM feedings
    ORDER BY id DESC
    LIMIT 1
  `).get();
  database.close();
  return feeding;
}

if (require.main === module) {
  const result = initializeDatabase();
  console.log(`SQLite database initialized: ${result.databasePath}`);
  console.log(`Prepared ${result.slotTimes.length} walk slots for ${result.currentDate}`);
}

module.exports = {
  addFeeding,
  bookSlot,
  databasePath,
  getMoscowDate,
  getState,
  initializeDatabase,
  slotTimes,
};
