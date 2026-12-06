const wrFighters = new Set(["lenin","malyshev","plod","dummy"]);

function wrFighter(value) {
  if (!wrFighters.has(value)) throw new ApiError(400,"Выбери бойца.");
  return value;
}

async function wrRoom(db, code) {
  const room = await db.prepare("SELECT * FROM wrestling_rooms WHERE code = ? AND expires_at > ?")
    .bind(code,Date.now()).first();
  if (!room || room.status === "closed") throw new ApiError(404,"Лобби закрыто или код устарел.");
  return room;
}

async function wrSeat(db, code, userId) {
  return db.prepare("SELECT slot FROM wrestling_players WHERE room = ? AND user_id = ?").bind(code,userId).first();
}

async function wrResponse(db, room, userId, resume = false) {
  const me = await wrSeat(db,room.code,userId);
  if (!me) throw new ApiError(403,"Сначала войди в лобби.");
  const host = room.owner === userId;
  const list = await db.prepare(`
    SELECT json_group_array(json_object('slot',slot,'fighter',fighter,'nickname',nickname,
      'seen',seen_at,'input',CASE WHEN ? = 1 THEN input ELSE NULL END)) AS roster
    FROM wrestling_players JOIN profiles USING (user_id) WHERE room = ?
  `).bind(Number(host || resume),room.code).first("roster");
  const players = JSON.parse(list).map(player => ({
    slot: player.slot, fighter: player.fighter, nickname: player.nickname,
    connected: Date.now() - player.seen < 8000, input: host || player.slot === me.slot ? parseField(player.input) : null
  }));
  return json({ code:room.code, status:room.status, match:room.match_no, slot:me.slot,
    host, fillBots:Boolean(room.fill_bots), players, snapshot:host && !resume ? null : parseField(room.snapshot) });
}

async function wrCreate(db,userId,body) {
  const fighter = wrFighter(body.fighter);
  const now = Date.now();
  await db.prepare("DELETE FROM wrestling_rooms WHERE owner = ? AND expires_at <= ?").bind(userId,now).run();
  for (let attempt=0;attempt<4;attempt++) {
    const code = newCode();
    const room = await db.prepare("INSERT OR IGNORE INTO wrestling_rooms (code,owner,expires_at) VALUES (?,?,?) RETURNING *")
      .bind(code,userId,now+ROOM_LIFETIME).first();
    if (!room) continue;
    await db.prepare("INSERT INTO wrestling_players (room,user_id,slot,fighter,seen_at) VALUES (?,?,0,?,?)")
      .bind(code,userId,fighter,now).run();
    return wrResponse(db,room,userId);
  }
  throw new ApiError(503,"Не удалось создать лобби. Попробуй ещё раз.");
}

async function wrJoin(db,room,userId,body) {
  const existing = await wrSeat(db,room.code,userId);
  if (existing) {
    await db.prepare("UPDATE wrestling_players SET seen_at = ? WHERE room = ? AND user_id = ?")
      .bind(Date.now(),room.code,userId).run();
    return wrResponse(db,await wrRoom(db,room.code),userId,true);
  }
  const fighter = wrFighter(body.fighter);
  const inserted = await db.prepare(`
    INSERT OR IGNORE INTO wrestling_players (room,user_id,slot,fighter,seen_at)
    SELECT code,?,candidate.slot,?,?
    FROM wrestling_rooms CROSS JOIN (SELECT 0 AS slot UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3) AS candidate
    WHERE code = ? AND status = 'waiting' AND expires_at > ?
      AND NOT EXISTS (SELECT 1 FROM wrestling_players WHERE room = code AND slot = candidate.slot)
    ORDER BY candidate.slot LIMIT 1 RETURNING slot
  `).bind(userId,fighter,Date.now(),room.code,Date.now()).first();
  if (!inserted && !await wrSeat(db,room.code,userId)) {
    const current = await wrRoom(db,room.code);
    throw new ApiError(409,current.status === "playing" ? "Матч уже начался." : "В лобби уже четверо.");
  }
  return wrResponse(db,await wrRoom(db,room.code),userId);
}

function wrInput(input) {
  if (!Number.isSafeInteger(input?.n) || input.n < 1 ||
      ![-1,0,1].includes(input.x) || ![-1,0,1].includes(input.y) ||
      !Array.isArray(input.taps) || input.taps.length !== 4 ||
      input.taps.some(tap => !Number.isSafeInteger(tap) || tap < 0 || tap > 10000)) {
    throw new ApiError(400,"Неверное управление.");
  }
  return JSON.stringify({ n:input.n, x:input.x, y:input.y, taps:input.taps });
}

function wrSnapshot(snapshot) {
  if (snapshot?.version !== 1 || !Number.isSafeInteger(snapshot.tick) || snapshot.tick < 0 ||
      !Array.isArray(snapshot.actors) || snapshot.actors.length !== 4 || !Array.isArray(snapshot.items) ||
      !Array.isArray(snapshot.effects) || !Array.isArray(snapshot.pins) ||
      ![null,-1,0,1,2,3].includes(snapshot.winner)) throw new ApiError(400,"Неверное состояние матча.");
  const data = JSON.stringify(snapshot);
  if (data.length > 9300) throw new ApiError(400,"Состояние матча слишком большое.");
  return data;
}

async function handleWrestling(db,userId,url,request) {
  if (request.method !== "POST") throw new ApiError(405,"Метод не поддерживается.");
  const path = url.pathname;
  const body = await readBody(request);
  if (path === "/api/wrestling" || path.endsWith("/join")) {
    if (!await getProfile(db,userId)) throw new ApiError(400,"Сначала введи ник.");
  }
  if (path === "/api/wrestling") return wrCreate(db,userId,body);
  const route = path.match(/^\/api\/wrestling\/([A-HJ-NP-Z2-9]{8})\/(join|fighter|start|sync|leave)$/);
  if (!route) throw new ApiError(404,"Лобби не найдено.");
  const [,code,action] = route;
  const room = await wrRoom(db,code);
  if (action === "join") return wrJoin(db,room,userId,body);
  if (!await wrSeat(db,code,userId)) throw new ApiError(403,"Сначала войди в лобби.");
  const host = room.owner === userId;
  const now = Date.now();
  if (action === "leave") {
    if (host) await db.prepare("UPDATE wrestling_rooms SET status = 'closed' WHERE code = ? AND owner = ?").bind(code,userId).run();
    else if (room.status === "waiting") await db.prepare(`
      DELETE FROM wrestling_players WHERE room = ? AND user_id = ?
        AND EXISTS (SELECT 1 FROM wrestling_rooms WHERE code = ? AND status = 'waiting')
    `).bind(code,userId,code).run();
    else await db.prepare("UPDATE wrestling_players SET seen_at = 0, input = NULL WHERE room = ? AND user_id = ?")
      .bind(code,userId).run();
    return json({ left:true });
  }
  if (action === "fighter") {
    await db.prepare(`
      UPDATE wrestling_players SET fighter = ?, seen_at = ? WHERE room = ? AND user_id = ?
        AND EXISTS (SELECT 1 FROM wrestling_rooms WHERE code = ? AND status = 'waiting')
    `).bind(wrFighter(body.fighter),now,code,userId,code).run();
  }
  if (action === "start") {
    if (!host) throw new ApiError(403,"Матч начинает хозяин лобби.");
    if (room.match_no !== body.match) return wrResponse(db,room,userId);
    if (room.status === "playing" && parseField(room.snapshot)?.winner == null) throw new ApiError(409,"Матч ещё идёт.");
    const active = await db.prepare("SELECT COUNT(*) AS total FROM wrestling_players WHERE room = ? AND seen_at > ?")
      .bind(code,now-8000).first("total");
    if (active < 2 && !body.fillBots) throw new ApiError(409,"Нужен ещё один игрок или боты.");
    const next = await db.prepare(`
      UPDATE wrestling_rooms SET status = 'playing', match_no = match_no + 1, fill_bots = ?,
        snapshot = NULL, expires_at = ? WHERE code = ? AND match_no = ? AND status <> 'closed' RETURNING *
    `).bind(Number(Boolean(body.fillBots)),now+ROOM_LIFETIME,code,room.match_no).first();
    return wrResponse(db,next || await wrRoom(db,code),userId);
  }
  if (action === "sync") {
    const saveInput = !host && body.input !== undefined && room.status === "playing" && body.match === room.match_no;
    if (saveInput) {
      const input = wrInput(body.input);
      await db.prepare(`
        UPDATE wrestling_players SET input = ?, seen_at = ? WHERE room = ? AND user_id = ?
          AND EXISTS (SELECT 1 FROM wrestling_rooms WHERE code = ? AND match_no = ? AND status = 'playing')
          AND (COALESCE(json_extract(input,'$.match'),-1) <> ? OR COALESCE(json_extract(input,'$.n'),0) < ?)
      `).bind(JSON.stringify({...JSON.parse(input),match:room.match_no}),now,code,userId,code,room.match_no,room.match_no,body.input.n).run();
    } else await db.prepare("UPDATE wrestling_players SET seen_at = ? WHERE room = ? AND user_id = ? AND seen_at < ?")
      .bind(now,code,userId,now-1200).run();
    if (host && body.snapshot !== undefined && body.match === room.match_no && room.status === "playing") {
      const snapshot = wrSnapshot(body.snapshot);
      await db.prepare(`
        UPDATE wrestling_rooms SET snapshot = ? WHERE code = ? AND match_no = ? AND status = 'playing'
          AND COALESCE(json_extract(snapshot,'$.tick'),-1) < ?
      `).bind(snapshot,code,room.match_no,body.snapshot.tick).run();
    }
  }
  return wrResponse(db,await wrRoom(db,code),userId);
}
