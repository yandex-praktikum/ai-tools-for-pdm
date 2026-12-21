"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

const SLOT_TIMES = ["09:00", "11:00", "13:00", "15:00", "17:00"];
const MAX_BODY_BYTES = 16 * 1024;
const INDEX_PATH = path.join(__dirname, "index.html");
const STORAGE_DIR = "/data";
const DATABASE_PATH = fs.existsSync(STORAGE_DIR)
  ? path.join(STORAGE_DIR, "boris.sqlite")
  : path.join(__dirname, "boris.sqlite");
const db = new Database(DATABASE_PATH);
db.exec(`CREATE TABLE IF NOT EXISTS walk_slots (id INTEGER PRIMARY KEY AUTOINCREMENT, walk_date TEXT NOT NULL, slot_time TEXT NOT NULL, booked_by TEXT, booked_at TEXT, UNIQUE (walk_date, slot_time), CHECK ((booked_by IS NULL AND booked_at IS NULL) OR (booked_by IS NOT NULL AND booked_at IS NOT NULL))); CREATE TABLE IF NOT EXISTS feedings (id INTEGER PRIMARY KEY AUTOINCREMENT, employee_name TEXT NOT NULL, fed_at TEXT NOT NULL);`);
const ensureSlots = db.prepare("INSERT INTO walk_slots (walk_date, slot_time) VALUES (?, ?) ON CONFLICT (walk_date, slot_time) DO NOTHING");
const getSlots = db.prepare("SELECT slot_time AS id, slot_time AS time, booked_by AS employeeName FROM walk_slots WHERE walk_date = ? ORDER BY slot_time");
const getSlot = db.prepare("SELECT slot_time AS id, slot_time AS time, booked_by AS employeeName FROM walk_slots WHERE walk_date = ? AND slot_time = ?");
const bookSlot = db.prepare("UPDATE walk_slots SET booked_by = ?, booked_at = ? WHERE walk_date = ? AND slot_time = ? AND booked_by IS NULL");
const latestFeeding = db.prepare("SELECT employee_name AS employeeName, fed_at AS fedAt FROM feedings ORDER BY id DESC LIMIT 1");
const insertFeeding = db.prepare("INSERT INTO feedings (employee_name, fed_at) VALUES (?, ?)");
let selectedSlot = null;

function today() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  return `${parts.find(part => part.type === "year").value}-${parts.find(part => part.type === "month").value}-${parts.find(part => part.type === "day").value}`;
}

function initializeToday() {
  const date = today();
  for (const time of SLOT_TIMES) ensureSlots.run(date, time);
  return date;
}

function sendJson(response, statusCode, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store"
  });
  response.end(body);
}

function sendText(response, statusCode, message) {
  response.writeHead(statusCode, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": Buffer.byteLength(message),
    "Cache-Control": "no-store"
  });
  response.end(message);
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    let byteCount = 0;
    let settled = false;

    request.setEncoding("utf8");
    request.on("data", chunk => {
      if (settled) return;
      byteCount += Buffer.byteLength(chunk, "utf8");
      if (byteCount > MAX_BODY_BYTES) {
        settled = true;
        reject(Object.assign(new Error("Тело запроса слишком большое."), { statusCode: 413 }));
        request.resume();
        return;
      }
      body += chunk;
    });
    request.on("end", () => {
      if (settled) return;
      settled = true;
      if (!body.trim()) {
        resolve({});
        return;
      }
      try {
        const data = JSON.parse(body);
        if (!data || typeof data !== "object" || Array.isArray(data)) {
          throw new Error("Ожидается JSON-объект.");
        }
        resolve(data);
      } catch {
        reject(Object.assign(new Error("Некорректный JSON."), { statusCode: 400 }));
      }
    });
    request.on("error", error => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

function publicSlot(slot) {
  return {
    id: slot.id,
    time: slot.time,
    isBooked: Boolean(slot.employeeName),
    employeeName: slot.employeeName
  };
}

async function handleRequest(request, response) {
  const url = new URL(request.url || "/", "http://localhost");
  const pathname = url.pathname;

  if (request.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
    fs.readFile(INDEX_PATH, (error, contents) => {
      if (error) {
        sendText(response, 500, "Не удалось прочитать index.html.");
        return;
      }
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Length": contents.length,
        "Cache-Control": "no-store"
      });
      response.end(contents);
    });
    return;
  }

  if (request.method === "GET" && pathname === "/api/menu") {
    const date = initializeToday();
    sendJson(response, 200, {
      ok: true,
      selectedSlot,
      date,
      slots: getSlots.all(date).map(publicSlot),
      feeding: latestFeeding.get() || null
    });
    return;
  }

  if (request.method === "POST" && pathname === "/api/feeding") {
    let data;
    try { data = await readJsonBody(request); }
    catch (error) { sendJson(response, error.statusCode || 400, { ok: false, message: error.message }); return; }
    const employeeName = String(data.fullName ?? "").trim().replace(/\s+/g, " ");
    if (!employeeName || employeeName.length > 100) {
      sendJson(response, 400, { ok: false, message: "Введите синтетическое ФИО длиной до 100 символов." });
      return;
    }
    const fedAt = new Date().toISOString();
    insertFeeding.run(employeeName, fedAt);
    sendJson(response, 201, { ok: true, feeding: { employeeName, fedAt }, message: "Отметка о кормлении сохранена." });
    return;
  }

  if (request.method === "GET" && pathname === "/api/status") {
    sendJson(response, 200, { ok: true, time: new Date().toISOString() });
    return;
  }

  if (request.method === "POST" && pathname === "/api/selection") {
    let data;
    try {
      data = await readJsonBody(request);
    } catch (error) {
      sendJson(response, error.statusCode || 400, { ok: false, message: error.message });
      return;
    }

    const date = initializeToday();
    const slot = getSlot.get(date, data.slotId);
    if (!slot) {
      sendJson(response, 400, { ok: false, message: "Неизвестный слот прогулки." });
      return;
    }

    const employeeName = String(data.fullName ?? "").trim().replace(/\s+/g, " ");
    if (!employeeName || employeeName.length > 100) {
      sendJson(response, 400, { ok: false, message: "Введите ФИО длиной до 100 символов." });
      return;
    }
    if (bookSlot.run(employeeName, new Date().toISOString(), date, slot.id).changes === 0) {
      sendJson(response, 409, { ok: false, message: "Этот слот уже занят. Выберите другое время." });
      return;
    }
    const bookedSlot = getSlot.get(date, slot.id);
    selectedSlot = slot.id;
    sendJson(response, 201, {
      ok: true,
      selectedSlot,
      slot: publicSlot(bookedSlot),
      message: `Готово! Вы записаны на ${slot.time}.`
    });
    return;
  }

  sendJson(response, 404, { ok: false, message: "Маршрут не найден." });
}

const configuredPort = process.env.PORT ? Number(process.env.PORT) : 3000;
if (!Number.isInteger(configuredPort) || configuredPort < 0 || configuredPort > 65535) {
  throw new Error("PORT должен быть целым числом от 0 до 65535.");
}

const server = http.createServer((request, response) => {
  handleRequest(request, response).catch(() => {
    if (!response.headersSent) {
      sendJson(response, 500, { ok: false, message: "Внутренняя ошибка сервера." });
    } else {
      response.destroy();
    }
  });
});

server.on("error", error => {
  console.error(`Server listen failed: ${error.code || "unknown error"}`);
  process.exitCode = 1;
});

server.listen(configuredPort, "0.0.0.0", () => {
  const address = server.address();
  const port = address && typeof address === "object" ? address.port : configuredPort;
  console.log(`Server listening on 0.0.0.0:${port}`);
});
