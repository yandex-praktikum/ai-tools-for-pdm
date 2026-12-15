"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const SLOT_TIMES = ["09:00", "11:00", "13:00", "15:00", "17:00"];
const MAX_BODY_BYTES = 16 * 1024;
const INDEX_PATH = path.join(__dirname, "index.html");
const slots = SLOT_TIMES.map(time => ({ id: time, time, employeeName: null }));
let selectedSlot = null;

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

function getSlot(slotId) {
  return slots.find(slot => slot.id === slotId);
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
    sendJson(response, 200, {
      ok: true,
      selectedSlot,
      slots: slots.map(publicSlot)
    });
    return;
  }

  if (request.method === "GET" && pathname === "/api/status") {
    sendJson(response, 200, { ok: true, time: new Date().toISOString() });
    return;
  }

  if (request.method === "POST" && (pathname === "/api/selection" || pathname === "/api/reset")) {
    let data;
    try {
      data = await readJsonBody(request);
    } catch (error) {
      sendJson(response, error.statusCode || 400, { ok: false, message: error.message });
      return;
    }

    const slot = getSlot(data.slotId);
    if (!slot) {
      sendJson(response, 400, { ok: false, message: "Неизвестный слот прогулки." });
      return;
    }

    if (pathname === "/api/selection") {
      const employeeName = String(data.fullName ?? "").trim().replace(/\s+/g, " ");
      if (!employeeName || employeeName.length > 100) {
        sendJson(response, 400, { ok: false, message: "Введите ФИО длиной до 100 символов." });
        return;
      }
      if (slot.employeeName) {
        sendJson(response, 409, { ok: false, message: "Этот слот уже занят. Выберите другое время." });
        return;
      }
      slot.employeeName = employeeName;
      selectedSlot = slot.id;
      sendJson(response, 201, {
        ok: true,
        selectedSlot,
        slot: publicSlot(slot),
        message: `Готово! Вы записаны на ${slot.time}.`
      });
      return;
    }

    slot.employeeName = null;
    if (selectedSlot === slot.id) selectedSlot = null;
    sendJson(response, 200, {
      ok: true,
      selectedSlot,
      slot: publicSlot(slot),
      message: `Запись на ${slot.time} отменена. Слот снова свободен.`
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
