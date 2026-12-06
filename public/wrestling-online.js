"use strict";

(() => {
  const $ = id => document.getElementById(id);
  const { roster, colors, emptyInput } = window.wrestlingCore;
  const game = window.wrestling;
  const dialog = $("lobby");
  const origin = new URL(document.querySelector('meta[name="arena-api"]')?.content || location.origin);
  const key = "planovyi-osmotr.browser-profile.v1";
  const codePattern = /^[A-HJ-NP-Z2-9]{8}$/;
  let token;
  try { token = localStorage.getItem(key); } catch {}
  let room;
  let session = 0;
  let playing = -1;
  let pending = false;
  let timer;
  let remote = [];
  let sent;
  let acknowledged;
  let published = -1;
  let fillTouched = false;

  const finding = id => roster.find(actor => actor.id === id)?.name || "";
  const notice = text => { $("lobbyStatus").textContent = text; };
  const roomPath = (code,action) => "/api/wrestling/" + code + "/" + action;
  const errorText = error => error instanceof RequestError ? error.message : "Связь с лобби прервалась.";
  const inviteFromUrl = new URL(location.href).searchParams.get("room")?.toUpperCase();

  class RequestError extends Error {
    constructor(message,status) {
      super(message);
      this.status = status;
    }
  }

  async function api(path,body,method = "POST") {
    const headers = { "Content-Type":"application/json" };
    if (token) headers.Authorization = "Bearer " + token;
    const response = await fetch(new URL(path,origin),{
      method,body:body === undefined ? undefined : JSON.stringify(body),headers,
      credentials:origin.origin === location.origin ? "same-origin" : "omit",
      signal:AbortSignal.timeout(5500)
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new RequestError(data?.error || "Связь с лобби прервалась.",response.status);
    return data;
  }

  async function saveNickname() {
    const nickname = $("nickname").value.trim();
    if (nickname.length < 2) throw new RequestError("Введи ник от 2 до 24 символов.");
    if (!/^[a-f0-9]{64}$/.test(token || "")) {
      token = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2,"0")).join("");
      try { localStorage.setItem(key,token); } catch {}
    }
    return api("/api/profile",{ nickname },"PUT");
  }

  function lock(value) {
    pending = value;
    $("createRoom").disabled = value;
    for (const button of $("joinForm").querySelectorAll("button")) button.disabled = value;
    $("networkFighter").disabled = value;
    if (room) $("launchRoom").disabled = value || (room.players.filter(player => player.connected).length < 2 && !$("fillBots").checked);
  }

  async function userAction(action) {
    if (pending) return;
    lock(true);
    notice("");
    try { await action(); }
    catch (error) {
      if (dialog.open) notice(errorText(error));
      else game.status(errorText(error));
    } finally { lock(false); }
  }

  function showLobby() {
    $("lobbyEntry").hidden = Boolean(room);
    $("roomView").hidden = !room;
    $("lobbyTitle").textContent = room ? "Лобби на четверых" : "Онлайн";
    if (!dialog.open) dialog.showModal();
    if (room) drawLobby();
  }

  function drawLobby() {
    if (!room) return;
    $("roomCode").textContent = room.code;
    const own = room.players.find(player => player.slot === room.slot);
    $("networkFighter").value = own?.fighter || game.preferred();
    $("launchRoom").hidden = !room.host;
    $("botToggle").hidden = !room.host;
    $("launchRoom").disabled = pending || (room.players.filter(player => player.connected).length < 2 && !$("fillBots").checked);
    $("roomPlayers").replaceChildren(...colors.map((color,slot) => {
      const player = room.players.find(player => player.slot === slot);
      const item = document.createElement("li");
      const fighter = document.createElement("small");
      if (player) {
        item.style.setProperty("--player",color);
        item.textContent = player.nickname + (slot === room.slot ? " · ты" : "");
        fighter.textContent = finding(player.fighter) + (player.connected ? "" : " · связь потеряна");
      } else {
        item.textContent = "Свободное место";
        fighter.textContent = "Игрок " + (slot + 1);
      }
      item.append(fighter);
      return item;
    }));
    notice(room.host ? "Отправь друзьям ссылку или код." : "Ждём, когда хозяин начнёт матч.");
  }

  function settings(data) {
    const taken = new Set(data.players.map(player => player.fighter));
    const available = roster.map(fighter => fighter.id).filter(id => !taken.has(id));
    return colors.map((_,slot) => {
      const player = data.players.find(entry => entry.slot === slot);
      if (player) return { fighter:player.fighter, nickname:player.nickname, bot:false };
      if (data.fillBots) return { fighter:available.shift() || roster[slot].id, bot:true };
      return null;
    });
  }

  function gather() {
    return remote.map(item => {
      const input = { x:item.x,y:item.y,taps:item.queued.slice() };
      item.queued.fill(0);
      return input;
    });
  }

  function begin(data) {
    playing = data.match;
    const last = data.players.find(player => player.slot === data.slot)?.input;
    const previousInput = last?.match === playing ? last : null;
    sent = { n:(previousInput?.n || 0)+1,x:0,y:0,taps:previousInput?.taps || [0,0,0,0] };
    acknowledged = 0;
    published = -1;
    remote = colors.map(() => ({ n:0,x:0,y:0,taps:[0,0,0,0],queued:[0,0,0,0] }));
    if (data.host && data.snapshot) {
      for (const player of data.players) {
        const input = player.input;
        if (input?.match === playing) Object.assign(remote[player.slot],input);
      }
    }
    if (dialog.open) dialog.close();
    game.start(settings(data),{
      slot:data.slot,host:data.host,inputs:gather,leave,
      rematch:() => userAction(launch)
    },data.snapshot);
  }

  function accept(next) {
    const previous = room;
    room = next;
    if (next.status !== "playing") {
      if (dialog.open && (!previous || JSON.stringify(previous.players) !== JSON.stringify(next.players))) drawLobby();
      return;
    }
    if (next.match !== playing) begin(next);
    if (!next.host) {
      if (next.snapshot) game.receive(next.snapshot);
      game.status(next.players.find(player => player.slot === 0)?.connected ? "" : "Хозяин лобби потерял связь.");
      return;
    }
    for (const player of next.players) {
      if (player.slot === next.slot) continue;
      const member = remote[player.slot];
      const actor = game.snapshot().actors[player.slot];
      if (actor) actor.bot = !player.connected;
      const input = player.input;
      if (input?.match === playing && input.n > member.n && player.connected) {
        member.n = input.n;
        member.x = input.x;
        member.y = input.y;
        member.queued = input.taps.map((count,i) => Math.min(9, Math.max(0,count-member.taps[i]) + member.queued[i]));
        member.taps = input.taps;
      } else if (!player.connected) {
        member.x = member.y = 0;
        member.queued.fill(0);
      }
    }
    game.status("");
  }

  async function sync(id) {
    if (session !== id || !room) return;
    const code = room.code;
    const body = { match:room.match };
    let tick = published;
    let revision = acknowledged;
    if (room.status === "playing") {
      if (room.host) {
        const current = game.snapshot();
        if (current.tick !== published) {
          body.snapshot = current;
          tick = current.tick;
        }
      } else {
        const input = game.readInput(room.slot) || emptyInput();
        if (input.x !== sent.x || input.y !== sent.y || input.taps.some(Boolean)) {
          sent = { n:sent.n+1,x:input.x,y:input.y,taps:sent.taps.map((value,i) => value+input.taps[i]) };
        }
        if (sent.n !== acknowledged) {
          body.input = sent;
          revision = sent.n;
        }
      }
    }
    try {
      const updated = await api(roomPath(code,"sync"),body);
      if (session !== id || room?.code !== code) return;
      if (updated.match === body.match) {
        published = tick;
        acknowledged = revision;
      }
      if (updated.match >= room.match) accept(updated);
    } catch (error) {
      if (session !== id || room?.code !== code) return;
      if ([403,404].includes(error.status)) {
        loseRoom(errorText(error));
        return;
      }
      if (dialog.open) notice(errorText(error));
      else game.status("Переподключение…");
    }
    if (session === id && room) timer = setTimeout(() => sync(id), room.status === "playing" ? 105 : 620);
  }

  function enter(next) {
    clearTimeout(timer);
    const id = ++session;
    playing = -1;
    fillTouched = false;
    $("fillBots").checked = next.fillBots;
    room = next;
    showLobby();
    if (next.status === "playing") accept(next);
    sync(id);
  }

  function loseRoom(message) {
    clearTimeout(timer);
    session++;
    room = null;
    playing = -1;
    game.showMenu();
    showLobby();
    notice(message);
  }

  async function leave() {
    if (!room) return;
    const old = room;
    clearTimeout(timer);
    session++;
    room = null;
    playing = -1;
    if (dialog.open) dialog.close();
    game.showMenu();
    try { await api(roomPath(old.code,"leave"),{}); } catch {}
  }

  async function launch() {
    if (!room?.host) return;
    const old = room;
    const id = session;
    if (old.status === "playing") {
      const snapshot = game.snapshot();
      await api(roomPath(old.code,"sync"),{ match:old.match,snapshot });
    }
    const next = await api(roomPath(old.code,"start"),{
      match:old.match,fillBots:fillTouched ? $("fillBots").checked : old.fillBots
    });
    if (id === session && room?.code === old.code) accept(next);
  }

  $("online").addEventListener("click",async () => {
    showLobby();
    if (token && !room && !$("nickname").value) {
      try {
        const { profile } = await api("/api/profile",undefined,"GET");
        if (profile && !$("nickname").value) $("nickname").value = profile.nickname;
      } catch {}
    }
  });
  $("createRoom").addEventListener("click",() => userAction(async () => {
    await saveNickname();
    enter(await api("/api/wrestling",{ fighter:game.preferred() }));
  }));
  $("joinForm").addEventListener("submit",event => {
    event.preventDefault();
    userAction(async () => {
      const code = $("roomInput").value.trim().toUpperCase();
      if (!codePattern.test(code)) throw new RequestError("Введи код из ссылки приглашения.");
      await saveNickname();
      enter(await api(roomPath(code,"join"),{ fighter:game.preferred() }));
    });
  });
  $("networkFighter").addEventListener("change",() => userAction(async () => {
    const old = room;
    const next = await api(roomPath(old.code,"fighter"),{ fighter:$("networkFighter").value });
    if (room?.code === old.code && next.match >= room.match) accept(next);
  }));
  $("fillBots").addEventListener("change",() => { fillTouched = true; lock(pending); });
  $("launchRoom").addEventListener("click",() => userAction(launch));
  $("leaveRoom").addEventListener("click",leave);
  $("closeLobby").addEventListener("click",event => {
    if (pending || room) event.preventDefault();
    if (room && !pending) leave();
  });
  dialog.addEventListener("cancel",event => {
    if (pending || room) event.preventDefault();
    if (room && !pending) leave();
  });
  $("copyInvite").addEventListener("click",async () => {
    if (!room) return;
    const url = new URL(location.pathname,location.origin);
    url.searchParams.set("room",room.code);
    try {
      await navigator.clipboard.writeText(url.href);
      notice("Ссылка скопирована.");
    } catch {
      notice("Код для друга · " + room.code);
    }
  });
  for (const fighter of roster) $("networkFighter").add(new Option(fighter.name,fighter.id));
  if (codePattern.test(inviteFromUrl || "")) {
    $("roomInput").value = inviteFromUrl;
    $("online").click();
  }
})();
