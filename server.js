const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const page = readFileSync(join(__dirname, 'index.html'));
const db = new DatabaseSync(join(__dirname, 'boris.sqlite'));
db.exec(`
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS walk_slots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    walk_date TEXT NOT NULL,
    slot_time TEXT NOT NULL,
    booked_by TEXT,
    booked_at TEXT,
    UNIQUE (walk_date, slot_time),
    CHECK (
      (booked_by IS NULL AND booked_at IS NULL)
      OR (booked_by IS NOT NULL AND booked_at IS NOT NULL)
    )
  );
  CREATE TABLE IF NOT EXISTS feedings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_name TEXT NOT NULL,
    fed_at TEXT NOT NULL
  );
`);

const officeDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' });
const ensureSlots = db.prepare(`
  INSERT INTO walk_slots (walk_date, slot_time)
  VALUES (?, '09:00'), (?, '11:00'), (?, '13:00'), (?, '15:00'), (?, '17:00')
  ON CONFLICT (walk_date, slot_time) DO NOTHING
`);
const listSlots = db.prepare(`
  SELECT slot_time, booked_by FROM walk_slots WHERE walk_date = ? ORDER BY slot_time
`);
const bookSlot = db.prepare(`
  UPDATE walk_slots SET booked_by = ?, booked_at = ?
  WHERE walk_date = ? AND slot_time = ? AND booked_by IS NULL
`);

const latestFeeding = db.prepare('SELECT employee_name, fed_at FROM feedings ORDER BY id DESC LIMIT 1');
const addFeeding = db.prepare(`
  INSERT INTO feedings (employee_name, fed_at) VALUES (?, ?) RETURNING employee_name, fed_at
`);

function schedule(date) {
  let slots = listSlots.all(date);
  if (slots.length !== 5) {
    ensureSlots.run(date, date, date, date, date);
    slots = listSlots.all(date);
  }
  return { date, slots };
}

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

const server = createServer(async (request, response) => {
  try {
    const path = request.url.split('?')[0];
    if (request.method === 'GET' && (path === '/' || path === '/index.html')) {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return response.end(page);
    }
    if (request.method === 'GET' && path === '/api/slots') {
      return json(response, 200, schedule(officeDate.format(new Date())));
    }
    if (request.method === 'GET' && path === '/api/feedings') {
      return json(response, 200, latestFeeding.get() ?? null);
    }
    if (request.method !== 'POST' || !['/api/slots', '/api/feedings'].includes(path)) {
      return json(response, 404, { message: 'Страница не найдена' });
    }

    let body = '';
    request.setEncoding('utf8');
    for await (const chunk of request) {
      body += chunk;
      if (body.length > 65536) return json(response, 413, { message: 'Слишком длинная запись' });
    }
    let payload;
    try {
      payload = JSON.parse(body);
    } catch {
      return json(response, 400, { message: 'Не удалось прочитать запись' });
    }
    const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
    if (!name) return json(response, 400, { message: 'Введите корректные данные ФИО' });

    const now = new Date();
    if (path === '/api/feedings') {
      return json(response, 201, addFeeding.get(name, now.toISOString()));
    }
    const date = officeDate.format(now);
    const current = schedule(date);
    if (payload.date !== date) {
      return json(response, 409, { ...current, message: 'Дата изменилась\nВыберите слот на сегодня' });
    }
    if (!current.slots.some(slot => slot.slot_time === payload.time)) {
      return json(response, 400, { message: 'Выберите доступный слот' });
    }
    const { changes } = bookSlot.run(name, now.toISOString(), date, payload.time);
    const updated = schedule(date);
    if (!changes) {
      const message = updated.slots.some(slot => slot.booked_by === null)
        ? 'К сожалению слот был занят\nВыберите другой свободный слот'
        : 'К сожалению слот был занят';
      return json(response, 409, { ...updated, message });
    }
    json(response, 201, updated);
  } catch (error) {
    console.error(error.message);
    json(response, 500, { message: 'Не удалось получить данные\nОбновите страницу' });
  }
});

server.listen(Number(process.env.PORT ?? 3000), '127.0.0.1', () => {
  console.log(`http://127.0.0.1:${server.address().port}`);
});
