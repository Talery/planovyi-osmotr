const ROOM_LIFETIME = 6 * 60 * 60 * 1000;
const PAGES_ORIGIN = "https://talery.github.io";
const BROWSER_PROFILE_PREFIX = "browser:v1:";
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CONTENT_TYPES = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  webp: "image/webp"
};
const fighters = new Set(["lenin", "malyshev", "plod"]);

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(value, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

async function browserProfileId(request, fromPages) {
  const credential = request.headers.get("Authorization");
  if (credential !== null) {
    const token = /^Bearer ([a-f0-9]{64})$/i.exec(credential)?.[1];
    if (!token) throw new ApiError(401, "Не удалось открыть профиль. Обнови страницу.");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token.toLowerCase()));
    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    return BROWSER_PROFILE_PREFIX + hash;
  }
  if (fromPages) return null;
  const legacy = request.headers.get("oai-authenticated-user-id");
  return legacy && !legacy.startsWith(BROWSER_PROFILE_PREFIX) ? legacy : null;
}

async function readBody(request) {
  if (!request.headers.get("Content-Type")?.startsWith("application/json")) throw new ApiError(415, "Ожидается JSON.");
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, "Не удалось прочитать запрос.");
  const decoder = new TextDecoder();
  let size = 0;
  let data = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 16_384) {
      await reader.cancel();
      throw new ApiError(413, "Слишком большой запрос.");
    }
    data += decoder.decode(value, { stream: true });
  }
  try {
    const body = JSON.parse(data + decoder.decode());
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new ApiError(400, "Не удалось прочитать запрос.");
  }
}

async function getProfile(db, userId) {
  return db.prepare("SELECT nickname FROM profiles WHERE user_id = ?").bind(userId).first();
}

async function profileResponse(db, userId) {
  const profile = await db.prepare(`
    SELECT nickname,
      (SELECT COUNT(*) FROM match_results WHERE winner_id = ?) AS wins,
      (SELECT COUNT(*) FROM match_results WHERE loser_id = ?) AS losses
    FROM profiles WHERE user_id = ?
  `).bind(userId, userId, userId).first();
  return json({ profile });
}

async function saveProfile(db, userId, body) {
  const nickname = typeof body.nickname === "string" ? body.nickname.trim().normalize("NFC") : "";
  if ([...nickname].length < 2 || [...nickname].length > 24 || /[\p{Cc}\p{Cf}]/u.test(nickname)) {
    throw new ApiError(400, "Ник должен содержать от 2 до 24 символов.");
  }
  await db.prepare(`
    INSERT INTO profiles (user_id, nickname) VALUES (?, ?)
    ON CONFLICT(user_id) DO UPDATE SET nickname = excluded.nickname
  `).bind(userId, nickname).run();
  return profileResponse(db, userId);
}

function parseField(value) {
  return value ? JSON.parse(value) : null;
}

async function getLobby(db, code) {
  const room = await db.prepare("SELECT * FROM lobbies WHERE code = ? AND expires_at > ?").bind(code, Date.now()).first();
  if (!room) throw new ApiError(404, "Лобби не найдено или срок кода истёк.");
  return room;
}

function roomSide(room, userId) {
  if (room.host_id === userId) return "host";
  if (room.guest_id === userId) return "guest";
  throw new ApiError(403, "Сначала войди в лобби по коду.");
}

async function lobbyResponse(db, room, side) {
  const id = side === "host" ? room.guest_id : room.host_id;
  const peer = id ? await getProfile(db, id) : null;
  return json({
    code: room.code,
    side,
    status: room.status,
    match: room.match_no,
    fighters: [room.host_fighter, room.guest_fighter],
    ready: [Boolean(room.host_ready), Boolean(room.guest_ready)],
    peer: peer?.nickname ?? null,
    signal: side === "host" ? room.guest_signal : room.host_signal,
    packet: parseField(side === "host" ? room.guest_packet : room.host_packet),
    winner: room.status === "finished" ? room.host_report : null
  });
}

function newCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => CODE_ALPHABET[byte & 31]).join("");
}

function requireFighter(value) {
  if (!fighters.has(value)) throw new ApiError(400, "Выбери бойца из списка.");
  return value;
}

async function createLobby(db, userId, body) {
  if (!await getProfile(db, userId)) throw new ApiError(400, "Сначала создай профиль.");
  const fighter = requireFighter(body.fighter);
  const now = Date.now();
  await db.prepare("DELETE FROM lobbies WHERE expires_at <= ? AND host_id = ?").bind(now, userId).run();
  for (let attempt = 0; attempt < 4; attempt++) {
    const code = newCode();
    const created = await db.prepare(`
      INSERT OR IGNORE INTO lobbies (code, host_id, expires_at, host_fighter, guest_fighter) VALUES (?, ?, ?, ?, ?)
      RETURNING *, rowid AS row_id
    `).bind(code, userId, now + ROOM_LIFETIME, fighter, fighter === "lenin" ? "malyshev" : "lenin").first();
    if (created) {
      await db.prepare("UPDATE lobbies SET status = 'closed' WHERE host_id = ? AND code <> ? AND rowid < ?")
        .bind(userId, code, created.row_id).run();
      return lobbyResponse(db, created, "host");
    }
  }
  throw new ApiError(503, "Не удалось подобрать код лобби. Попробуй ещё раз.");
}

async function joinLobby(db, userId, room) {
  if (!await getProfile(db, userId)) throw new ApiError(400, "Сначала создай профиль.");
  if (room.status === "closed") throw new ApiError(410, "Лобби закрыто.");
  if (room.status === "playing") throw new ApiError(409, "В этом лобби уже идёт матч.");
  if (room.host_id === userId || room.guest_id === userId) {
    return lobbyResponse(db, room, roomSide(room, userId));
  }
  const joined = await db.prepare(`
    UPDATE lobbies SET guest_id = ?
    WHERE code = ? AND guest_id IS NULL AND host_id <> ? AND status = 'waiting' AND expires_at > ?
    RETURNING *
  `).bind(userId, room.code, userId, Date.now()).first();
  if (!joined) throw new ApiError(409, "В лобби уже два игрока.");
  return lobbyResponse(db, joined, "guest");
}

async function prepareMatch(db, room, side, body) {
  const fighter = requireFighter(body.fighter);
  const expires = Date.now() + ROOM_LIFETIME;
  await db.batch([
    db.prepare(`
      UPDATE lobbies SET ${side}_fighter = ?, ${side}_ready = 1
      WHERE code = ? AND match_no = ? AND status IN ('waiting', 'finished', 'disputed') AND guest_id IS NOT NULL
    `).bind(fighter, room.code, room.match_no),
    db.prepare(`
      UPDATE lobbies
      SET status = 'playing', match_no = match_no + 1, expires_at = ?, host_ready = 0, guest_ready = 0,
          host_signal = NULL, guest_signal = NULL, host_packet = NULL, guest_packet = NULL,
          host_report = NULL, guest_report = NULL
      WHERE code = ? AND match_no = ? AND host_ready = 1 AND guest_ready = 1
        AND status IN ('waiting', 'finished', 'disputed')
    `).bind(expires, room.code, room.match_no)
  ]);
  return lobbyResponse(db, await getLobby(db, room.code), side);
}

function normalizePacket(packet, side) {
  if (!packet || !Number.isSafeInteger(packet.n) || packet.n < 1) throw new ApiError(400, "Неверный пакет матча.");
  if (!packet.data || typeof packet.data !== "object" || Array.isArray(packet.data)) throw new ApiError(400, "Неверные данные матча.");
  const serialized = JSON.stringify({ n: packet.n, data: packet.data });
  if (serialized.length > (side === "host" ? 6500 : 300)) throw new ApiError(400, "Пакет матча слишком большой.");
  return serialized;
}

async function syncLobby(db, room, side, body) {
  if (room.status !== "playing" || body.match !== room.match_no) return lobbyResponse(db, room, side);
  const updates = [];
  if (body.signal !== undefined) {
    const expected = side === "host" ? "offer" : "answer";
    if (body.signal?.type !== expected || typeof body.signal.sdp !== "string" || body.signal.sdp.length > 8000) {
      throw new ApiError(400, "Неверный сигнал соединения.");
    }
    updates.push(db.prepare(`
      UPDATE lobbies SET ${side}_signal = COALESCE(${side}_signal, ?)
      WHERE code = ? AND match_no = ? AND status = 'playing'
    `).bind(JSON.stringify(body.signal), room.code, room.match_no));
  }
  if (body.packet !== undefined) {
    const packet = normalizePacket(body.packet, side);
    updates.push(db.prepare(`
      UPDATE lobbies SET ${side}_packet = ?
      WHERE code = ? AND match_no = ? AND status = 'playing'
        AND COALESCE(json_extract(${side}_packet, '$.n'), 0) < ?
    `).bind(packet, room.code, room.match_no, body.packet.n));
  }
  if (body.winner !== undefined) {
    if (body.winner !== 0 && body.winner !== 1) throw new ApiError(400, "Неверный результат матча.");
    updates.push(
      db.prepare(`
        UPDATE lobbies SET ${side}_report = COALESCE(${side}_report, ?)
        WHERE code = ? AND match_no = ? AND status = 'playing'
      `).bind(body.winner, room.code, room.match_no),
      db.prepare(`
        INSERT OR IGNORE INTO match_results (lobby_code, match_no, winner_id, loser_id, finished_at)
        SELECT code, match_no,
          CASE host_report WHEN 0 THEN host_id ELSE guest_id END,
          CASE host_report WHEN 0 THEN guest_id ELSE host_id END, ?
        FROM lobbies WHERE code = ? AND match_no = ? AND status = 'playing' AND host_report = guest_report
      `).bind(Date.now(), room.code, room.match_no),
      db.prepare(`
        UPDATE lobbies
        SET status = CASE WHEN host_report = guest_report THEN 'finished' ELSE 'disputed' END
        WHERE code = ? AND match_no = ? AND status = 'playing' AND host_report IS NOT NULL AND guest_report IS NOT NULL
      `).bind(room.code, room.match_no)
    );
  }
  if (updates.length) {
    await db.batch(updates);
    room = await getLobby(db, room.code);
  }
  return lobbyResponse(db, room, side);
}

async function handleApi(request, env, url, fromPages) {
  const db = env.DB;
  if (!db) throw new ApiError(503, "Онлайн-режим пока недоступен.");
  const method = request.method;
  const userId = await browserProfileId(request, fromPages);
  if (url.pathname === "/api/profile") {
    if (method === "GET") return userId ? profileResponse(db, userId) : json({ profile: null });
    if (method === "PUT" && userId) return saveProfile(db, userId, await readBody(request));
  }
  if (!userId) throw new ApiError(401, "Сначала сохрани ник в профиле.");
  if (url.pathname === "/api/wrestling" || url.pathname.startsWith("/api/wrestling/")) {
    return handleWrestling(db,userId,url,request);
  }
  if (url.pathname === "/api/lobbies" && method === "POST") return createLobby(db, userId, await readBody(request));
  const route = url.pathname.match(/^\/api\/lobbies\/([A-HJ-NP-Z2-9]{8})\/(join|ready|sync|leave)$/);
  if (!route || method !== "POST") throw new ApiError(404, "Страница не найдена.");
  const [, code, action] = route;
  const room = await getLobby(db, code);
  if (action === "join") return joinLobby(db, userId, room);
  const side = roomSide(room, userId);
  if (action === "leave") {
    if (side === "guest") {
      await db.prepare(`
        UPDATE lobbies SET
          guest_id = CASE WHEN status = 'waiting' THEN NULL ELSE guest_id END,
          host_ready = 0, guest_ready = 0,
          status = CASE WHEN status = 'waiting' THEN 'waiting' ELSE 'closed' END
        WHERE code = ? AND guest_id = ?
      `).bind(code, userId).run();
    } else {
      await db.prepare("UPDATE lobbies SET status = 'closed' WHERE code = ? AND status <> 'closed'").bind(code).run();
    }
    return json({ left: true });
  }
  const body = await readBody(request);
  if (action === "ready") return prepareMatch(db, room, side, body);
  return syncLobby(db, room, side, body);
}

function serveAsset(pathname, method) {
  if (method !== "GET" && method !== "HEAD") return new Response(null, { status: 405 });
  const path = pathname === "/" ? "/index.html" : pathname;
  const data = Object.hasOwn(assets, path) ? assets[path] : null;
  if (!data) return new Response(null, { status: 404 });
  const type = CONTENT_TYPES[path.split(".").at(-1)] || "application/octet-stream";
  const headers = {
    "Content-Type": type,
    "Cache-Control": path.endsWith(".webp") ? "private, max-age=86400" : "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin"
  };
  return new Response(method === "HEAD" ? null : Uint8Array.from(atob(data), char => char.charCodeAt(0)), { headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return serveAsset(url.pathname, request.method);
    const origin = request.headers.get("Origin");
    const fromPages = origin === PAGES_ORIGIN;
    if (origin && origin !== url.origin && !fromPages) return json({ error: "Запрос должен исходить со страницы игры." }, 403);
    const headers = new Headers({ Vary: "Origin" });
    if (fromPages) {
      headers.set("Access-Control-Allow-Origin", PAGES_ORIGIN);
      headers.set("Access-Control-Allow-Methods", "GET, PUT, POST");
      headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
      headers.set("Access-Control-Max-Age", "600");
    }
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    let response;
    try {
      response = await handleApi(request, env, url, fromPages);
    } catch (error) {
      if (error instanceof ApiError) response = json({ error: error.message }, error.status);
      else {
        console.error("Online game API:", error);
        response = json({ error: "Не удалось связаться с лобби. Попробуй ещё раз." }, 500);
      }
    }
    for (const [name, value] of headers) response.headers.set(name, value);
    return response;
  }
};
