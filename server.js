const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { today, getSlots, bookSlot, getLastFeeding, addFeeding, DB_PATH } = require('./db');

const PORT = Number(process.env.PORT) || 3000;
const INDEX_HTML = path.join(__dirname, 'public', 'index.html');
const MAX_BODY = 10 * 1024;

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > MAX_BODY) {
        reject(new Error('too_large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('bad_json'));
      }
    });
    req.on('error', reject);
  });
}

async function handleBook(req, res, time) {
  let data;
  try {
    data = await readJson(req);
  } catch {
    return sendJson(res, 400, { error: 'Некорректный запрос.' });
  }

  const name = typeof data.name === 'string' ? data.name.trim() : '';
  if (!name) {
    return sendJson(res, 400, { error: 'Введите ФИО.' });
  }

  const result = bookSlot(today(), time, name);
  if (result.status === 'not_found') {
    return sendJson(res, 404, { error: 'Такого слота нет.' });
  }
  if (result.status === 'conflict') {
    return sendJson(res, 409, {
      error: `Слот ${time} уже занят: ${result.slot.booked_by}. Выберите другой слот.`,
      slot: result.slot,
    });
  }
  return sendJson(res, 200, { slot: result.slot });
}

async function handleFeeding(req, res) {
  let data;
  try {
    data = await readJson(req);
  } catch {
    return sendJson(res, 400, { error: 'Некорректный запрос.' });
  }

  const name = typeof data.name === 'string' ? data.name.trim() : '';
  if (!name) {
    return sendJson(res, 400, { error: 'Введите ФИО.' });
  }

  return sendJson(res, 200, { feeding: addFeeding(name) });
}

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'GET' && pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(INDEX_HTML).pipe(res);
    return;
  }

  if (req.method === 'GET' && pathname === '/api/slots') {
    const date = today();
    sendJson(res, 200, { date, slots: getSlots(date) });
    return;
  }

  const bookMatch = pathname.match(/^\/api\/slots\/(\d{2}:\d{2})\/book$/);
  if (req.method === 'POST' && bookMatch) {
    handleBook(req, res, bookMatch[1]).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: 'Ошибка сервера.' });
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/feeding') {
    sendJson(res, 200, { feeding: getLastFeeding() });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/feeding') {
    handleFeeding(req, res).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: 'Ошибка сервера.' });
    });
    return;
  }

  sendJson(res, 404, { error: 'Не найдено' });
});

server.listen(PORT, () => {
  console.log(`Сервер: http://localhost:${PORT}`);
  console.log(`SQLite: ${DB_PATH}`);
});
