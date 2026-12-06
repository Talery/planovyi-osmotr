"use strict";

(() => {
  const get = id => document.getElementById(id);
  const game = window.fightOnline;
  const dialog = get("onlinePanel");
  const roomFighter = get("roomFighter");
  const entry = new URL(location.href);
  const apiBase = new URL(document.querySelector('meta[name="arena-api"]')?.content || entry.origin);
  const profileKey = "planovyi-osmotr.browser-profile.v1";
  let profileToken = readProfileToken();
  const inviteFromUrl = entry.searchParams.get("room")?.toUpperCase();
  const roomCodePattern = /^[A-HJ-NP-Z2-9]{8}$/;
  let invite = roomCodePattern.test(inviteFromUrl ?? "") ? inviteFromUrl : null;
  let profile = null;
  let room = null;
  let match = null;
  let view = "profile";
  let wantOnline = false;
  let roomTimer;
  let roomSession = 0;
  let actionPending = false;

  class RequestError extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
    }
  }

  function readProfileToken() {
    try {
      const value = localStorage.getItem(profileKey);
      return /^[a-f0-9]{64}$/.test(value ?? "") ? value : null;
    } catch {
      return null;
    }
  }

  function ensureProfileToken() {
    if (profileToken || profile) return;
    profileToken = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
    try {
      localStorage.setItem(profileKey, profileToken);
    } catch {
      get("browserProfileHint").textContent = "Браузер не сохраняет профиль после закрытия страницы.";
    }
  }

  async function api(url, payload, method = "POST") {
    const headers = new Headers();
    if (profileToken) headers.set("Authorization", "Bearer " + profileToken);
    const options = {
      method: payload === undefined ? "GET" : method,
      headers,
      credentials: apiBase.origin === entry.origin ? "same-origin" : "omit",
      signal: AbortSignal.timeout(6000)
    };
    if (payload !== undefined) {
      headers.set("Content-Type", "application/json");
      options.body = JSON.stringify(payload);
    }
    const response = await fetch(new URL(url, apiBase), options);
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      throw new RequestError(data?.error || "Связь с игрой прервалась. Попробуй ещё раз.", response.status);
    }
    return data;
  }

  const path = (code, action) => "/api/lobbies/" + code + "/" + action;
  const errorText = error => error instanceof RequestError ? error.message : "Связь с игрой прервалась. Попробуй ещё раз.";

  function notice(message) {
    get("panelStatus").textContent = message;
  }

  function networkStatus(message) {
    const item = get("networkStatus");
    if (item.textContent !== message) item.textContent = message;
  }

  function showPanel(next, message = "") {
    view = next;
    get("onlineTitle").textContent = { profile: "Профиль", home: "Сетевая игра", room: "Лобби" }[next];
    get("profileView").hidden = next !== "profile";
    get("lobbyHome").hidden = next !== "home";
    get("lobbyView").hidden = next !== "room";
    notice(message);
    if (!dialog.open) dialog.showModal();
    if (next === "room") renderLobby();
  }

  function renderProfile(setName = false) {
    get("profileStats").hidden = !profile;
    get("statsHint").hidden = !profile;
    get("browserProfileHint").hidden = Boolean(profile && !profileToken);
    if (!profile) return;
    if (setName) get("nickname").value = profile.nickname;
    get("profileWins").textContent = profile.wins;
    get("profileLosses").textContent = profile.losses;
  }

  async function readProfile(setName = false) {
    const data = await api("/api/profile");
    profile = data.profile;
    renderProfile(setName);
  }

  async function openProfile(forOnline = false) {
    wantOnline = forOnline;
    showPanel("profile", "Загружаю профиль…");
    try {
      await readProfile(true);
      if (forOnline) {
        if (profile) await showOnline();
        else notice("Выбери ник, чтобы создать лобби или присоединиться.");
      } else notice(profile ? "" : "Выбери ник для сетевой игры.");
    } catch (error) {
      notice(errorText(error));
    }
  }

  async function showOnline() {
    if (room) {
      showPanel("room");
      return;
    }
    if (!profile) {
      await openProfile(true);
      return;
    }
    showPanel("home");
    if (invite) {
      get("roomCode").value = invite;
      const code = invite;
      invite = null;
      await join(code);
    }
  }

  async function runAction(action) {
    if (actionPending) return;
    actionPending = true;
    try {
      await action();
    } catch (error) {
      notice(errorText(error));
    } finally {
      actionPending = false;
    }
  }

  get("profileButton").addEventListener("click", () => openProfile());
  get("onlineButton").addEventListener("click", () => showOnline());
  get("onlineClose").addEventListener("click", () => dialog.close());
  get("profileForm").addEventListener("submit", async event => {
    event.preventDefault();
    let saved = false;
    await runAction(async () => {
      ensureProfileToken();
      const response = await api("/api/profile", { nickname: get("nickname").value }, "PUT");
      profile = response.profile;
      renderProfile(true);
      saved = true;
    });
    if (saved && wantOnline) await showOnline();
    else if (saved) notice("Профиль сохранён.");
  });
  get("createLobby").addEventListener("click", () => runAction(async () => {
    notice("Создаю лобби…");
    const next = await api("/api/lobbies", { fighter: game.preferredFighter() });
    enterLobby(next);
  }));
  get("joinLobby").addEventListener("submit", event => {
    event.preventDefault();
    const code = get("roomCode").value.trim().toUpperCase();
    join(code);
  });

  async function join(code) {
    if (!roomCodePattern.test(code)) {
      notice("Проверь код. В нём восемь символов.");
      return;
    }
    await runAction(async () => {
      notice("Вхожу в лобби…");
      enterLobby(await api(path(code, "join"), {}));
    });
  }

  function ownSlot(current = room) {
    return current.side === "host" ? 0 : 1;
  }

  function fighterName(id) {
    return id === "lenin" ? "Ленин" : "Малышев";
  }

  function inviteUrl(code) {
    const url = new URL(".", location.href);
    url.searchParams.set("room", code);
    return url.href;
  }

  function enterLobby(next) {
    roomSession++;
    room = next;
    roomFighter.value = room.fighters[ownSlot()];
    get("lobbyCode").textContent = room.code;
    const link = get("roomLink");
    link.href = inviteUrl(room.code);
    link.textContent = link.href;
    link.hidden = true;
    get("networkBar").hidden = false;
    showPanel("room");
    scheduleSync(0);
  }

  function renderLobby() {
    if (!room) return;
    const slot = ownSlot();
    const other = 1 - slot;
    const playing = room.status === "playing";
    const settled = room.status === "finished" || room.status === "disputed";
    const yourStatus = playing ? "В бою" : room.ready[slot] ? "Готов" : fighterName(room.fighters[slot]);
    const theirStatus = playing ? "В бою" : room.ready[other] ? "Готов" : room.peer ? fighterName(room.fighters[other]) : "";
    get("roomYou").textContent = profile.nickname;
    get("roomPeer").textContent = room.peer || "Ожидаем игрока";
    get("roomYourStatus").textContent = yourStatus;
    get("roomPeerStatus").textContent = theirStatus;
    roomFighter.disabled = room.ready[slot] || playing;
    get("readyOnline").disabled = !room.peer || room.ready[slot] || playing;
    get("readyOnline").textContent = room.ready[slot] ? "Ждём соперника" : settled ? "Реванш" : "Готов";
    if (room.status === "disputed") notice("Результаты разошлись. Этот матч не записан.");
    if (!playing && !settled && !room.peer) networkStatus("Лобби " + room.code + " · ждём соперника");
    if (!playing && !settled && room.peer) networkStatus("Лобби " + room.code + " · соперник " + room.peer);
  }

  get("copyLobby").addEventListener("click", async () => {
    if (!room) return;
    const link = get("roomLink");
    try {
      await navigator.clipboard.writeText(link.href);
      notice("Ссылка скопирована.");
    } catch {
      link.hidden = false;
      notice("Открой или скопируй ссылку ниже.");
    }
  });
  get("readyOnline").addEventListener("click", () => runAction(async () => {
    if (!room) return;
    const code = room.code;
    const next = await api(path(code, "ready"), { fighter: roomFighter.value });
    if (room?.code !== code) return;
    notice("");
    acceptLobby(next);
  }));
  get("leaveOnline").addEventListener("click", () => leaveRoom());
  get("leaveLobby").addEventListener("click", () => leaveRoom());

  function endSession(message = "", show = false) {
    if (room) {
      const url = new URL(location.href);
      if (url.searchParams.get("room") === room.code) {
        url.searchParams.delete("room");
        history.replaceState(null, "", url);
      }
    }
    roomSession++;
    clearTimeout(roomTimer);
    room = null;
    disposeMatch();
    game.stop();
    get("networkBar").hidden = true;
    if (show) showPanel("home", message);
    else if (dialog.open && view === "room") dialog.close();
  }

  async function leaveRoom() {
    const code = room?.code;
    if (!code) return;
    endSession();
    try {
      await api(path(code, "leave"), {});
    } catch {
      // The local arena is usable while the room expires or the host replaces it.
    }
  }

  function acceptLobby(next) {
    if (!room || room.code !== next.code || next.match < room.match) return;
    if (next.match === room.match && ["finished", "disputed"].includes(room.status) && next.status === "playing") return;
    if (next.status === "closed") {
      endSession("Соперник вышел из лобби.", true);
      return;
    }
    room = next;
    renderLobby();
    if (room.status === "playing" && match?.number !== room.match && game.isReady()) beginMatch();
    if (match?.number === room.match) {
      if (room.packet) receivePacket(match, room.packet, false);
      if (room.signal && !match.receivedSignal) receiveSignal(match, room.signal);
      if (room.status !== "playing" && !match.settled) {
        match.settled = true;
        game.setConnected(false);
        networkStatus(room.status === "finished" ? "Результат записан в профиль" : "Результат не засчитан");
        readProfile().catch(() => {});
      }
    }
  }

  function scheduleSync(delay) {
    const current = roomSession;
    clearTimeout(roomTimer);
    roomTimer = setTimeout(() => {
      if (roomSession === current) synchronize(current);
    }, delay);
  }

  async function synchronize(current) {
    if (!room || current !== roomSession) return;
    const active = match;
    const payload = { match: room.match };
    if (active && active.number === room.match && room.status === "playing") {
      if (active.signal && !active.signalSent) payload.signal = active.signal;
      if (!directReady(active) && active.packet) payload.packet = active.packet;
      if (active.winner !== null) payload.winner = active.winner;
    }
    let failed = false;
    try {
      const next = await api(path(room.code, "sync"), payload);
      if (current !== roomSession) return;
      if (payload.signal && next.match === active.number) active.signalSent = true;
      acceptLobby(next);
    } catch (error) {
      if (current !== roomSession) return;
      if (error.status === 401) {
        endSession();
        await openProfile(true);
        return;
      }
      if (error.status === 404 || error.status === 403) {
        endSession(errorText(error), true);
        return;
      }
      failed = true;
      if (!active) networkStatus("Пытаемся восстановить связь с лобби…");
    }
    if (room && current === roomSession) {
      const rate = room.status === "playing" && (!match || !directReady(match) || match.winner !== null) ? 105 : 950;
      scheduleSync(failed ? 1400 : rate);
    }
  }

  function beginMatch() {
    disposeMatch();
    const side = ownSlot();
    match = {
      number: room.match, side, seq: 0, inbound: 0, packet: null,
      winner: null, settled: false, signal: null, signalSent: false, receivedSignal: false,
      lastInbound: 0, lastDirect: 0
    };
    const active = match;
    if (dialog.open) dialog.close();
    game.start({
      side, fighters: room.fighters,
      onExit: leaveRoom,
      onOutcome(winner) {
        active.winner = winner;
        networkStatus("Подтверждаем результат…");
      },
      onRematch() {
        showPanel("room", room.status === "playing" ? "Подтверждаем результат матча…" : "");
      }
    });
    networkStatus("Подключаем соперника…");
    active.timer = setInterval(() => sendPacket(active), 33);
    sendPacket(active);
    prepareSignal(active);
  }

  function disposeMatch() {
    if (!match) return;
    clearInterval(match.timer);
    match.channel?.close();
    match.pc?.close();
    match = null;
  }

  function directReady(active) {
    return active.channel?.readyState === "open" && performance.now() - active.lastDirect < 650;
  }

  function receivePacket(active, packet, direct) {
    if (match !== active || !Number.isSafeInteger(packet?.n) || packet.n <= active.inbound) return;
    if (!game.receive(packet.data)) return;
    active.inbound = packet.n;
    active.lastInbound = performance.now();
    if (direct) active.lastDirect = active.lastInbound;
  }

  function sendPacket(active) {
    if (match !== active || room.status !== "playing") return;
    const data = game.collect();
    if (!data) return;
    active.packet = { n: ++active.seq, data };
    if (active.channel?.readyState === "open" && active.channel.bufferedAmount < 32_768) {
      try { active.channel.send(JSON.stringify(active.packet)); } catch { /* The polling relay takes over. */ }
    }
    const connected = active.inbound > 0 && performance.now() - active.lastInbound < 2750;
    game.setConnected(connected);
    if (active.winner !== null) return;
    if (!connected) {
      networkStatus(active.inbound ? "Связь прервалась. Матч на паузе." : "Подключаем соперника…");
    } else {
      networkStatus(room.peer + (directReady(active) ? " · онлайн" : " · онлайн через сервер"));
    }
  }

  function bindChannel(active, channel) {
    active.channel = channel;
    channel.addEventListener("message", event => {
      if (typeof event.data !== "string" || event.data.length > 6500) return;
      try { receivePacket(active, JSON.parse(event.data), true); } catch { /* Discard malformed peer data. */ }
    });
  }

  async function localDescription(pc) {
    if (pc.iceGatheringState !== "complete") {
      await new Promise(resolve => {
        const timer = setTimeout(done, 1200);
        function done() {
          clearTimeout(timer);
          pc.removeEventListener("icegatheringstatechange", onState);
          resolve();
        }
        function onState() {
          if (pc.iceGatheringState === "complete") done();
        }
        pc.addEventListener("icegatheringstatechange", onState);
      });
    }
    return pc.localDescription?.toJSON();
  }

  async function prepareSignal(active) {
    if (typeof RTCPeerConnection !== "function") return;
    try {
      const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }] });
      active.pc = pc;
      if (active.side === 0) {
        bindChannel(active, pc.createDataChannel("fight", { ordered: false, maxRetransmits: 0 }));
        await pc.setLocalDescription(await pc.createOffer());
        active.signal = await localDescription(pc);
      } else {
        pc.addEventListener("datachannel", event => bindChannel(active, event.channel));
      }
    } catch {
      active.pc?.close();
    }
  }

  async function receiveSignal(active, serialized) {
    if (!active.pc || match !== active) return;
    active.receivedSignal = true;
    try {
      await active.pc.setRemoteDescription(JSON.parse(serialized));
      if (active.side === 1) {
        await active.pc.setLocalDescription(await active.pc.createAnswer());
        active.signal = await localDescription(active.pc);
      }
    } catch {
      active.pc.close();
    }
  }

  if (invite || entry.searchParams.get("online") === "1") showOnline();
  else if (entry.searchParams.get("profile") === "1") openProfile();
})();
