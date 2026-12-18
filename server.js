const http = require('node:http');
const { DatabaseSync } = require('node:sqlite');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const db = new DatabaseSync(join(__dirname, process.env.TEST_DB || 'boris.sqlite'));
db.exec(`PRAGMA busy_timeout = 5000;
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
);`);

const times = ['09:00', '11:00', '13:00', '15:00', '17:00'];
const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' });
const slots = db.prepare('SELECT slot_time, booked_by FROM walk_slots WHERE walk_date = ? ORDER BY slot_time');
const seed = db.prepare('INSERT INTO walk_slots(walk_date, slot_time) VALUES (?, ?) ON CONFLICT DO NOTHING');
const book = db.prepare(`UPDATE walk_slots SET booked_by = ?, booked_at = ?
  WHERE walk_date = ? AND slot_time = ? AND booked_by IS NULL`);
const feed = db.prepare('INSERT INTO feedings(employee_name, fed_at) VALUES (?, ?)');
const latest = db.prepare('SELECT employee_name, fed_at FROM feedings ORDER BY id DESC LIMIT 1');

function schedule(date) {
  let rows = slots.all(date);
  if (rows.length < times.length) {
    for (const time of times) seed.run(date, time);
    rows = slots.all(date);
  }
  return { date, slots: rows, feeding: latest.get() || null };
}

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/boris.svg', ['boris.svg', 'image/svg+xml']]
]);

const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  function send(status, value) {
    res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'});
    res.end(JSON.stringify(value));
  }
  try {
    if (req.method === 'GET' && files.has(req.url)) {
      const [file, type] = files.get(req.url);
      res.setHeader('Content-Type', type + '; charset=utf-8');
      return res.end(readFileSync(join(__dirname, 'public', file)));
    }
    if (req.method === 'GET' && req.url === '/api/today') {
      return send(200, schedule(calendar.format(new Date())));
    }
    if (req.method !== 'POST' || !['/api/walk', '/api/feed'].includes(req.url)) {
      return send(404, {error: 'Страница не найдена'});
    }
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
      return send(415, {error: 'Ожидается JSON'});
    }
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 16384) return send(413, {error: 'Слишком длинная запись'});
    }
    let data;
    try { data = JSON.parse(body); }
    catch { return send(400, {error: 'Некорректный запрос'}); }
    const name = typeof data?.name === 'string' && data.name.trim().replace(/\s+/gu, ' ');
    if (!name) return send(400, {error: 'Введите ФИО'});
    const now = new Date();
    const date = calendar.format(now);
    if (req.url === '/api/feed') {
      feed.run(name, now.toISOString());
    } else {
      if (!times.includes(data.time)) return send(400, {error: 'Выберите время прогулки'});
      if (data.date !== date) return send(409, {...schedule(date), error: 'День сменился. Выберите время заново.'});
      if (!book.run(name, now.toISOString(), date, data.time).changes) {
        return send(409, {...schedule(date), error: 'Время ' + data.time + ' уже занято. Выберите другое.'});
      }
    }
    send(200, schedule(date));
  } catch (error) {
    console.error(error);
    send(500, {error: 'Ошибка сервера. Попробуйте ещё раз.'});
  }
});

const port = Number(process.env.PORT || 3000);
server.listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + port));
