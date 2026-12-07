const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {
  addFeeding,
  bookSlot,
  getMoscowDate,
  getState,
  initializeDatabase,
  slotTimes,
} = require('./database');

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '0.0.0.0';
const publicDirectory = path.join(__dirname, 'public');

initializeDatabase();

const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function renderIndex(file) {
  const now = new Date();
  const dateLabel = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/Moscow',
  }).format(now);
  const dateIso = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Europe/Moscow',
  }).format(now);

  return file
    .replaceAll('{{CURRENT_DATE}}', dateLabel)
    .replaceAll('{{CURRENT_DATE_ISO}}', dateIso);
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

function isValidDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isToday(value) {
  return value === getMoscowDate();
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > 10_000) {
        reject(new Error('Request body is too large'));
        request.destroy();
      }
    });
    request.on('end', () => {
      try {
        resolve(JSON.parse(body || '{}'));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    request.on('error', reject);
  });
}

async function handleApi(request, response, url) {
  if (request.method === 'GET' && url.pathname === '/api/state') {
    const walkDate = url.searchParams.get('date') || getMoscowDate();
    if (!isValidDate(walkDate) || !isToday(walkDate)) {
      sendJson(response, 400, { message: 'Прогулки доступны только на текущую дату.' });
      return true;
    }
    sendJson(response, 200, { date: walkDate, ...getState(walkDate) });
    return true;
  }

  if (request.method === 'POST' && url.pathname === '/api/book') {
    try {
      const body = await readJson(request);
      const walkDate = String(body.date || '');
      const slotTime = String(body.slotTime || '');
      const employeeName = String(body.employeeName || '').trim();
      if (!isValidDate(walkDate) || !isToday(walkDate) || !slotTimes.includes(slotTime) || !employeeName) {
        if (isValidDate(walkDate) && !isToday(walkDate)) {
          sendJson(response, 400, { message: 'Запись доступна только на текущую дату.' });
          return true;
        }
        sendJson(response, 400, { message: 'Укажите дату, слот и непустое ФИО.' });
        return true;
      }
      const result = bookSlot(walkDate, slotTime, employeeName);
      if (!result.booked) {
        sendJson(response, 409, {
          message: `Слот уже занят: ${result.slot.bookedBy}.`,
          slot: result.slot,
        });
        return true;
      }
      sendJson(response, 201, { slot: result.slot });
    } catch (error) {
      sendJson(response, 400, { message: error.message });
    }
    return true;
  }

  if (request.method === 'POST' && url.pathname === '/api/feed') {
    try {
      const body = await readJson(request);
      const employeeName = String(body.employeeName || '').trim();
      if (!employeeName) {
        sendJson(response, 400, { message: 'Введите ФИО сотрудника.' });
        return true;
      }
      sendJson(response, 201, { feeding: addFeeding(employeeName) });
    } catch (error) {
      sendJson(response, 400, { message: error.message });
    }
    return true;
  }

  return false;
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  handleApi(request, response, url).then((handled) => {
    if (handled) return;

    const requestPath = url.pathname;
  const pagePath = requestPath === '/' ? '/index.html' : requestPath;
  const filePath = path.normalize(path.join(publicDirectory, pagePath));

  if (!filePath.startsWith(publicDirectory)) {
    response.writeHead(404);
    response.end('Not found');
    return;
  }

    fs.readFile(filePath, (error, file) => {
    if (error) {
      response.writeHead(error.code === 'ENOENT' ? 404 : 500);
      response.end(error.code === 'ENOENT' ? 'Not found' : 'Server error');
      return;
    }

    const extension = path.extname(filePath);
    response.writeHead(200, {
      'Content-Type': contentTypes[extension] || 'application/octet-stream',
    });
    response.end(extension === '.html' ? renderIndex(file.toString()) : file);
    });
  }).catch((error) => {
    if (!response.headersSent) sendJson(response, 500, { message: error.message });
  });
});

server.listen(port, host, () => {
  console.log(`Boris walks app is running at http://${host}:${port}`);
});
