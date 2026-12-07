"use strict";

const byId = id => document.getElementById(id);
const stage = byId("stage");
const canvas = byId("canvas");
const ctx = canvas.getContext("2d");
const menu = byId("menu");
const play = byId("play");
const versus = byId("versus");
const quit = byId("quit");
const onlineButton = byId("onlineButton");
const lineup = byId("lineup");
const opponentSelect = byId("opponent");
const rosterButtons = Array.from(document.querySelectorAll("[data-fighter]"));
const arenaButtons = Array.from(document.querySelectorAll("[data-arena]"));
const comboCues = [byId("leftCombo"), byId("rightCombo")];
const sound = byId("sound");
const announcement = byId("announcement");
const WORLD = 1024;
const HEIGHT = 490;
const FLOOR = 414;
const STEP = 1 / 120;
const DICE_FLIGHT = .47;
const DICE_LIFETIME = DICE_FLIGHT + 1.35;
const DICE_RADIUS = 37;
const WALK_CYCLE = 86;
const FALL_TIME = .46;
const MOTION_CELL = { width: 192, height: 214, bodyHeight: 190, baseline: 208 };
const REDUCED_MOTION = matchMedia("(prefers-reduced-motion: reduce)").matches;
const arenas = { ward: "Приёмный покой", roof: "Крыша", depot: "Трамвайное депо" };
const comboWindow = .74;
const sprites = {};
const held = new Map();
const pressed = [new Set(), new Set()];
let audio;
let soundEnabled = false;
let view = WORLD;
let camera = 0;
let ready = false;
let mode = "cpu";
let phase = "menu";
let delay = 0;
let round = 1;
let timeLeft = 45;
let wins = [0, 0];
let fighters = [];
let effects = [];
let candies = [];
let dice = [];
let freeze = 0;
let shake = 0;
let labelTime = 0;
let think = 0;
let brain = { block: 0, jump: 0 };
let elapsed = 0;
let previous = 0;
let remainder = 0;
let onlineMatch = null;
let chosenArena = "ward";
let currentArena = "ward";

const keys = {
  KeyA: [0, "left"], KeyD: [0, "right"], KeyW: [0, "jump"], KeyS: [0, "block"],
  KeyF: [0, "punch"], KeyG: [0, "kick"], KeyH: [0, "special"],
  ArrowLeft: [1, "left"], ArrowRight: [1, "right"], ArrowUp: [1, "jump"], ArrowDown: [1, "block"],
  KeyJ: [1, "punch"], KeyK: [1, "kick"], KeyL: [1, "special"]
};
const moves = {
  punch: { active: .105, end: .295, range: 104, harm: 9, stun: .23, push: 19, onBlock: .30 },
  kick: { active: .235, end: .56, range: 126, harm: 18, stun: .37, push: 34, onBlock: .44 },
  special: { active: .27, end: .76, range: 101, harm: 27, stun: .67, push: 30, cooldown: 1.08 },
  rush: { active: .20, end: .59, range: 114, harm: 16, stun: .36, push: 32, onBlock: .36 },
  candy: { active: .29, end: .64, harm: 20, stun: .42, push: 24, onBlock: .30, cooldown: 1.4 },
  dice: { active: .28, end: .61, stun: .32, push: 18, onBlock: .32, cooldown: 2.25 }
};
const roster = {
  lenin: {
    name: "Ленин", facing: 1, height: 244, special: "special", button: "Осмотр",
    moveName: "Плановый осмотр", combo: { first: "punch", last: "special", name: "Экспресс-осмотр" },
    tip: "Подойди вплотную и нажми «Осмотр» или H. Захват пробивает блок."
  },
  malyshev: {
    name: "Малышев", facing: 1, height: 243, special: "candy", button: "Конфетка",
    moveName: "Конфетка с говном", combo: { first: "punch", last: "kick", name: "На десерт" },
    tip: "Нажми «Конфетка» или H, чтобы бросить её. Соперник может поставить блок или перепрыгнуть."
  },
  plod: {
    name: "Плод", facing: 1, height: 238, special: "dice", button: "Кубик д20",
    moveName: "Кубик д20", combo: { first: "kick", last: "dice", name: "Бросок с преимуществом" },
    tip: "Нажми «Кубик д20» или H, чтобы бросить кость под ноги сопернику. Урон от 1 до 20. Соперник может перепрыгнуть кубик или поставить блок."
  },
  dummy: { name: "Манекен", facing: -1, height: 239, special: "rush", button: "Рывок",
    combo: { first: "punch", last: "rush", name: "Разгон" } }
};
const selectedFighters = ["lenin", "malyshev"];
const motionColumns = Object.keys(roster);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function makeFighter(index) {
  return { index, id: (onlineMatch?.fighters || selectedFighters)[index], x: index ? 650 : 374, y: 0, vy: 0, face: index ? -1 : 1, life: 100,
    move: null, bufferedAttack: null, stun: 0, guardStun: 0, rebound: 0, cooldown: 0, guard: false,
    walk: 0, stride: 0, recoil: 0, grabbed: 0, fall: 0, fallDirection: 0, comboTime: 0 };
}

function setArena(id) {
  if (!Object.hasOwn(arenas, id)) return;
  currentArena = id;
  stage.dataset.arena = id;
  byId("arenaLabel").textContent = arenas[id].toUpperCase();
  for (const button of arenaButtons) button.setAttribute("aria-pressed", String(button.dataset.arena === id));
}

function actionLabel(type) {
  return type === "punch" ? "Рука" : type === "kick" ? "Нога" : "Спец";
}

function updateComboCues() {
  for (const [index, actor] of fighters.entries()) {
    const cue = comboCues[index];
    const enabled = phase === "fight" && actor.comboTime > 0;
    if (enabled && cue.hidden) cue.textContent = "Комбо · " + actionLabel(roster[actor.id].combo.last);
    cue.hidden = !enabled;
  }
}

function loadSprite(key, path) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => { sprites[key] = img; resolve(); };
    img.onerror = reject;
    img.src = path;
  });
}

function showWords(message, duration = 0) {
  if (announcement.textContent !== message) announcement.textContent = message;
  labelTime = duration;
}

function updateHud() {
  const names = ["left", "right"];
  for (const [i, name] of names.entries()) {
    const health = byId(name + "Health");
    const life = String(fighters[i].life);
    if (health.getAttribute("aria-valuenow") !== life || !health.firstElementChild.style.width) {
      health.setAttribute("aria-valuenow", life);
      health.firstElementChild.style.width = life + "%";
    }
    const marks = byId(name + "Rounds");
    for (const [n, mark] of Array.from(marks.children).entries()) mark.classList.toggle("win", n < wins[i]);
    marks.setAttribute("aria-label", "Побед в раундах: " + wins[i]);
  }
  byId("timer").textContent = Math.ceil(timeLeft);
  byId("round").textContent = "РАУНД " + round;
}

function updateLineup() {
  const [first, second] = (onlineMatch?.fighters || selectedFighters).map(id => roster[id]);
  const local = onlineMatch?.side === 1 ? second : first;
  for (const button of rosterButtons) {
    button.setAttribute("aria-pressed", button.dataset.fighter === selectedFighters[0]);
  }
  for (const option of opponentSelect.options) option.disabled = option.value === selectedFighters[0];
  opponentSelect.value = selectedFighters[1];
  byId("leftName").textContent = first.name.toUpperCase();
  byId("rightName").textContent = second.name.toUpperCase();
  byId("leftHealth").setAttribute("aria-label", first.name + " · здоровье");
  byId("rightHealth").setAttribute("aria-label", second.name + " · здоровье");
  byId("keysOneName").textContent = local.name.toUpperCase();
  byId("keysTwoName").textContent = second.name.toUpperCase();
  byId("keysOneSpecial").textContent = local.button;
  byId("keysTwoSpecial").textContent = second.button;
  byId("touchSpecial").textContent = local.button;
  byId("moveTitle").textContent = local.moveName;
  byId("moveDescription").textContent = local.tip;
  byId("comboGuide").textContent = "Комбо «" + local.combo.name + "» · " +
    actionLabel(local.combo.first) + " → " + actionLabel(local.combo.last) + " после попадания";
  canvas.setAttribute("aria-label", "Арена файтинга. Слева " + first.name + ", справа " + second.name + ".");
}

function resetRound() {
  fighters = [makeFighter(0), makeFighter(1)];
  if (phase === "menu") { fighters[0].x = 260; fighters[1].x = 764; }
  effects = [];
  candies = [];
  dice = [];
  timeLeft = 45;
  freeze = 0;
  shake = 0;
  think = .35;
  brain = { block: 0, jump: 0 };
  camera = (WORLD - view) / 2;
  clearInputs();
  updateHud();
}

function startMatch(selected) {
  if (!ready || onlineMatch) return;
  setArena(chosenArena);
  mode = selected;
  round = 1;
  wins = [0, 0];
  menu.hidden = true;
  quit.hidden = false;
  byId("playerTwo").hidden = mode === "cpu";
  byId("mode").textContent = mode === "cpu" ? "ПРОТИВ БОТА" : "НА ДВОИХ";
  nextRound();
  stage.focus({ preventScroll: true });
}

function nextRound() {
  phase = "ready";
  resetRound();
  delay = .95;
  showWords("РАУНД " + round);
}

function showMenu() {
  phase = "menu";
  setArena(chosenArena);
  wins = [0, 0];
  round = 1;
  resetRound();
  quit.hidden = true;
  byId("playerTwo").hidden = true;
  byId("mode").textContent = "ДО ДВУХ ПОБЕД";
  byId("menuKicker").hidden = true;
  byId("menuTitle").textContent = ready ? "ВЫБЕРИ БОЙЦА" : "ЗАГРУЗКА";
  lineup.hidden = !ready;
  play.textContent = "Бой с ботом";
  versus.textContent = "На двоих";
  versus.hidden = false;
  onlineButton.hidden = false;
  menu.hidden = false;
  showWords("");
  updateLineup();
  play.focus({ preventScroll: true });
}

function finishRound() {
  const [a, b] = fighters;
  const winner = a.life === b.life ? -1 : Number(a.life < b.life);
  if (winner >= 0) wins[winner] += 1;
  const knockout = a.life === 0 || b.life === 0;
  phase = "result";
  delay = 1.65;
  if (winner === -1) showWords("НИЧЬЯ");
  else showWords(knockout ? "НОКАУТ!" : "ВРЕМЯ!");
  if (knockout) tone("ko");
  updateHud();
}

function finishMatch(winner) {
  phase = "match";
  const name = roster[fighters[winner].id].name.toUpperCase();
  byId("menuKicker").textContent = "СЧЁТ " + wins.join(" : ");
  byId("menuKicker").hidden = false;
  byId("menuTitle").textContent = name + " ПОБЕДИЛ";
  play.textContent = "Реванш";
  versus.hidden = true;
  onlineButton.hidden = true;
  lineup.hidden = true;
  menu.hidden = false;
  showWords("");
  play.focus({ preventScroll: true });
  onlineMatch?.onOutcome(winner);
}

function tone(kind) {
  if (!soundEnabled || !audio || audio.state !== "running") return;
  const settings = {
    start: [310, 450, .14, "triangle", .09],
    hit: [133, 59, .11, "square", .065],
    block: [400, 169, .075, "triangle", .1],
    special: [670, 139, .24, "sawtooth", .085],
    toss: [290, 585, .15, "triangle", .08],
    splut: [194, 54, .22, "sawtooth", .07],
    ko: [210, 48, .35, "triangle", .12],
    land: [106, 39, .14, "triangle", .10],
    air: [185, 126, .075, "triangle", .045]
  };
  const [from, to, duration, type, level] = settings[kind];
  const at = audio.currentTime;
  const osc = audio.createOscillator();
  const volume = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, at);
  osc.frequency.exponentialRampToValueAtTime(to, at + duration);
  volume.gain.setValueAtTime(.001, at);
  volume.gain.exponentialRampToValueAtTime(level, at + .009);
  volume.gain.exponentialRampToValueAtTime(.001, at + duration);
  osc.connect(volume);
  volume.connect(audio.destination);
  osc.start(at);
  osc.stop(at + duration);
}

sound.addEventListener("click", async () => {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) { sound.disabled = true; return; }
  if (soundEnabled) soundEnabled = false;
  else {
    try {
      audio ||= new Audio();
      await audio.resume();
      soundEnabled = audio.state === "running";
      tone("start");
    } catch {
      soundEnabled = false;
    }
  }
  sound.setAttribute("aria-pressed", soundEnabled);
  sound.textContent = soundEnabled ? "Звук вкл." : "Звук выкл.";
});

function press(source, index, action) {
  if (held.has(source)) return;
  held.set(source, [index, action]);
  pressed[index].add(action);
}

function clearInputs() {
  held.clear();
  for (const set of pressed) set.clear();
  document.querySelectorAll(".is-down").forEach(button => button.classList.remove("is-down"));
}

function exitGame() {
  if (onlineMatch) onlineMatch.onExit();
  else showMenu();
}

window.addEventListener("keydown", event => {
  if (byId("onlinePanel").open) return;
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.code === "Escape" && phase !== "menu") {
    exitGame();
    return;
  }
  if (event.code === "Enter" && (phase === "menu" || phase === "match") && !["BUTTON", "SELECT"].includes(document.activeElement?.tagName)) {
    event.preventDefault();
    if (onlineMatch) {
      if (phase === "match") onlineMatch.onRematch();
    } else startMatch(phase === "match" ? mode : "cpu");
    return;
  }
  const action = keys[event.code];
  if (!action || (action[0] && mode === "cpu") || phase === "menu" || phase === "match") return;
  if (onlineMatch && action[0]) return;
  event.preventDefault();
  if (!event.repeat) press(event.code, onlineMatch?.side ?? action[0], action[1]);
});
window.addEventListener("keyup", event => held.delete(event.code));
window.addEventListener("blur", clearInputs);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { clearInputs(); previous = 0; remainder = 0; }
});
for (const button of document.querySelectorAll("[data-input]")) {
  button.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    button.classList.add("is-down");
    press("pointer-" + event.pointerId, onlineMatch?.side ?? 0, button.dataset.input);
  });
  const release = event => {
    held.delete("pointer-" + event.pointerId);
    button.classList.remove("is-down");
  };
  button.addEventListener("pointerup", release);
  button.addEventListener("pointercancel", release);
  button.addEventListener("lostpointercapture", release);
  button.addEventListener("click", event => {
    if (event.detail === 0 && !event.pointerType) pressed[onlineMatch?.side ?? 0].add(button.dataset.input);
  });
}
stage.tabIndex = -1;
play.addEventListener("click", () => {
  if (onlineMatch) onlineMatch.onRematch();
  else startMatch(phase === "match" ? mode : "cpu");
});
versus.addEventListener("click", () => startMatch("versus"));
quit.addEventListener("click", exitGame);
for (const button of rosterButtons) {
  button.addEventListener("click", () => {
    const next = button.dataset.fighter;
    if (next === selectedFighters[0]) return;
    if (next === selectedFighters[1]) selectedFighters[1] = selectedFighters[0];
    selectedFighters[0] = next;
    resetRound();
    updateLineup();
  });
}
opponentSelect.addEventListener("change", () => {
  selectedFighters[1] = opponentSelect.value;
  resetRound();
  updateLineup();
});
for (const button of arenaButtons) {
  button.addEventListener("click", () => {
    chosenArena = button.dataset.arena;
    setArena(chosenArena);
  });
}

function commands(index) {
  const input = { travel: 0, guard: false, jump: false, attack: null };
  for (const [side, action] of held.values()) {
    if (side !== index) continue;
    if (action === "left") input.travel -= 1;
    if (action === "right") input.travel += 1;
    if (action === "block") input.guard = true;
  }
  input.travel = clamp(input.travel, -1, 1);
  const taps = pressed[index];
  input.jump = taps.has("jump");
  if (taps.has("special")) input.attack = roster[fighters[index].id].special;
  else if (taps.has("kick")) input.attack = "kick";
  else if (taps.has("punch")) input.attack = "punch";
  taps.clear();
  return input;
}

function remoteCommands() {
  const remote = onlineMatch.remote;
  const input = { travel: remote.travel, guard: remote.guard, jump: false, attack: null };
  if (remote.jump !== onlineMatch.usedJump) {
    onlineMatch.usedJump = remote.jump;
    input.jump = true;
  }
  if (remote.tap !== onlineMatch.usedTap) {
    onlineMatch.usedTap = remote.tap;
    input.attack = remote.action === "special" ? roster[fighters[1].id].special : remote.action;
  }
  return input;
}

function cpuCommands(cpu, opponent, dt) {
  brain.block = Math.max(0, brain.block - dt);
  brain.jump = Math.max(0, brain.jump - dt);
  think -= dt;
  const gap = Math.abs(cpu.x - opponent.x);
  const towards = Math.sign(opponent.x - cpu.x);
  const response = { travel: gap > 100 ? towards : 0, guard: brain.block > 0, jump: false, attack: null };
  if (think > 0 || cpu.move || cpu.stun || cpu.guardStun || cpu.rebound) return response;
  think = .13 + Math.random() * .26;
  const roll = Math.random();
  const signature = roster[cpu.id].special;
  const threats = dice.some(die => !die.spent && die.owner === opponent.index &&
    die.age >= DICE_FLIGHT - .19 && Math.abs(die.landing - cpu.x) <= DICE_RADIUS);
  const ranged = signature === "candy" ? gap > 170 && gap < 420
    : signature === "dice" && gap > 128 && gap <= 300;
  if (threats && !brain.jump && !cpu.y && roll > .24) {
    response.jump = true;
    response.travel = gap > 58 ? towards : -towards;
    brain.jump = 1.2;
  } else if (ranged && !cpu.cooldown && roll > .57) {
    response.attack = signature;
  } else if (gap < 145 && opponent.move && roll < .43) {
    brain.block = .22;
    response.guard = true;
  } else if (gap < 117 && roll < .80) {
    response.attack = roll < .45 && gap < 104 ? "punch" : "kick";
  } else if (gap < 165 && gap > 93 && roll > .85 && !cpu.cooldown) response.attack = signature;
  else if (gap < 120 && roll > .87 && !brain.jump) {
    response.jump = true;
    brain.jump = 2.9;
  }
  return response;
}

function updateFighter(fighter, opponent, input, dt) {
  fighter.stun = Math.max(0, fighter.stun - dt);
  fighter.guardStun = Math.max(0, fighter.guardStun - dt);
  fighter.rebound = Math.max(0, fighter.rebound - dt);
  fighter.cooldown = Math.max(0, fighter.cooldown - dt);
  fighter.grabbed = Math.max(0, fighter.grabbed - dt);
  fighter.comboTime = Math.max(0, fighter.comboTime - dt);
  fighter.guard = false;
  fighter.walk = 0;
  if (fighter.bufferedAttack) {
    fighter.bufferedAttack.time -= dt;
    if (fighter.bufferedAttack.time <= 0) fighter.bufferedAttack = null;
  }
  const combo = roster[fighter.id].combo;
  if (input.attack) {
    const followThrough = input.attack === combo.last && (fighter.comboTime > 0 || fighter.move?.type === combo.first);
    fighter.bufferedAttack = { type: input.attack, time: followThrough ? .33 : .12 };
  }
  const recovering = fighter.stun || fighter.guardStun || fighter.rebound;
  if (!fighter.move && !recovering) fighter.face = Math.sign(opponent.x - fighter.x) || fighter.face;
  if (!fighter.move && !recovering && !fighter.y && input.jump) {
    fighter.vy = 352;
    tone("air");
  }
  if (fighter.y > 0 || fighter.vy > 0) {
    fighter.y += fighter.vy * dt;
    fighter.vy -= 910 * dt;
    if (fighter.y < 0) { fighter.y = 0; fighter.vy = 0; }
  }
  if (fighter.recoil) {
    fighter.x += fighter.recoil * dt;
    fighter.recoil *= Math.pow(.007, dt);
    if (Math.abs(fighter.recoil) < 4) fighter.recoil = 0;
  }
  if (recovering) {
    fighter.guard = Boolean(fighter.guardStun && input.guard && !fighter.y);
    return;
  }
  if (fighter.bufferedAttack) {
    const { type } = fighter.bufferedAttack;
    const cooldown = moves[type].cooldown;
    const chained = type === combo.last && fighter.comboTime > 0 && !fighter.y;
    const cancel = chained && fighter.move?.type === combo.first &&
      fighter.move.age >= moves[combo.first].active + .064;
    if ((!fighter.move || cancel) && (!cooldown || (!fighter.y && !fighter.cooldown))) {
      fighter.move = { type, age: 0, checked: false, combo: chained };
      fighter.bufferedAttack = null;
      fighter.comboTime = 0;
      if (cooldown) fighter.cooldown = cooldown;
    }
  }
  if (fighter.move) {
    const { type } = fighter.move;
    const spec = moves[type];
    fighter.move.age += dt;
    if (fighter.move.age < spec.active && (type === "rush" || type === "special")) {
      fighter.x += fighter.face * (type === "rush" ? 305 : 138) * dt;
    } else if (fighter.move.age < spec.active + .06 && (type === "punch" || type === "kick" || type === "rush")) {
      fighter.x += fighter.face * (type === "kick" ? 73 : 47) * dt;
    }
    if (fighter.move.combo && spec.range && fighter.move.age < spec.active) fighter.x += fighter.face * 128 * dt;
    if (fighter.move.age >= spec.end) fighter.move = null;
    return;
  }
  fighter.guard = input.guard && !fighter.y;
  if (!fighter.guard) {
    fighter.x += input.travel * (fighter.y ? 194 : 242) * dt;
    fighter.walk = input.travel;
  }
}

function separate() {
  const [a, b] = fighters;
  for (const actor of fighters) actor.x = clamp(actor.x, 51, WORLD - 51);
  if (Math.abs(a.y - b.y) > 56 || Math.abs(a.x - b.x) >= 58) return;
  const first = a.x <= b.x ? a : b;
  const second = first === a ? b : a;
  first.x = clamp((first.x + second.x - 58) / 2, 51, WORLD - 109);
  second.x = first.x + 58;
}

function advanceWalk(actor, previousX) {
  const distance = actor.x - previousX;
  if (!actor.walk || actor.y || Math.sign(distance) !== actor.walk) {
    actor.walk = 0;
    actor.stride = 0;
    return;
  }
  actor.stride = (actor.stride + distance * actor.face / WALK_CYCLE + 1) % 1;
}

function findContact(attacker, target) {
  const attack = attacker.move;
  if (!attack || attack.checked) return null;
  const move = moves[attack.type];
  if (attack.age < move.active) return null;
  attack.checked = true;
  if (attack.type === "candy") {
    const gap = (target.x - attacker.x) * attacker.face;
    const release = gap > 0 && gap < 148 ? clamp(gap - 21, 36, 126) : 126;
    candies.push({ owner: attacker.index, x: attacker.x + attacker.face * release, age: 0, direction: attacker.face });
    showWords("КОНФЕТКА С ГОВНОМ!", .80);
    tone("toss");
    return null;
  }
  if (attack.type === "dice") {
    const distance = clamp((target.x - attacker.x) * attacker.face, 58, 300);
    dice.push({
      owner: attacker.index, x: attacker.x + attacker.face * 44,
      landing: clamp(attacker.x + attacker.face * distance, 51, WORLD - 51),
      direction: attacker.face, age: 0, roll: 1 + Math.floor(Math.random() * 20), combo: attack.combo
    });
    tone("toss");
    return null;
  }
  const distance = (target.x - attacker.x) * attacker.face;
  if (distance < 0 || distance > move.range || Math.abs(attacker.y - target.y) > 63) return null;
  if (attack.type === "special" && target.y > 22) return null;
  const blocked = target.guard && target.face === -attacker.face && attack.type !== "special";
  return { attacker, target, move, type: attack.type, blocked, direction: attacker.face, combo: attack.combo };
}

function candyAltitude(age) {
  return 105 + 28 * Math.exp(-7 * age) + Math.sin(Math.min(age, 1.2) * Math.PI / 1.2) * 14;
}

function advanceCandies(dt) {
  const flying = [];
  for (const candy of candies) {
    candy.x += 465 * candy.direction * dt;
    candy.age += dt;
    const target = fighters[1 - candy.owner];
    const altitude = candyAltitude(candy.age);
    if (Math.abs(candy.x - target.x) < 33 && altitude >= target.y + 72) {
      const blocked = target.guard && target.face === -candy.direction;
      impact({ attacker: fighters[candy.owner], target, blocked, type: "candy", move: moves.candy, direction: candy.direction });
    } else if (candy.x >= -25 && candy.x <= WORLD + 25) {
      flying.push(candy);
    }
  }
  candies = flying;
}

function advanceDice(dt) {
  dice = dice.filter(die => {
    const wasInFlight = die.age < DICE_FLIGHT;
    die.age += dt;
    if (die.age < DICE_FLIGHT) return true;
    if (die.age >= DICE_LIFETIME) return false;
    if (die.spent) return true;
    if (wasInFlight) showWords("КУБИК Д20 · " + die.roll, .90);
    const target = fighters[1 - die.owner];
    if (target.y >= 19 || Math.abs(target.x - die.landing) > DICE_RADIUS) return true;
    const blocked = target.guard && target.face === -die.direction;
    impact({
      attacker: fighters[die.owner], target, blocked, type: "dice",
      move: { ...moves.dice, harm: die.roll }, direction: die.direction, combo: die.combo
    });
    die.spent = true;
    if (blocked) showWords("БЛОК · Д20 · " + die.roll, .80);
    return true;
  });
}

function impact(hit) {
  const { attacker, target, move, type, blocked, direction } = hit;
  const special = type === "special";
  const linked = Boolean(hit.combo && !blocked);
  const route = roster[attacker.id].combo;
  const damage = blocked ? Math.ceil(move.harm * .18) : move.harm + (linked && type !== "dice" ? 3 : 0);
  if (target.life > 0 && target.life <= damage) target.fallDirection = direction;
  target.life = Math.max(0, target.life - damage);
  target.move = null;
  target.comboTime = 0;
  if (blocked) {
    target.guardStun = .075;
    target.recoil = 0;
    attacker.move = null;
    attacker.bufferedAttack = null;
    attacker.comboTime = 0;
    attacker.rebound = Math.max(attacker.rebound, move.onBlock);
    attacker.guard = false;
    if (type !== "candy" && type !== "dice") attacker.recoil = -direction * (type === "kick" ? 49 : 34);
    if (target.index === 1 && mode === "cpu") think = Math.min(think, .09);
    showWords("БЛОК!", .32);
  } else {
    target.guard = false;
    target.guardStun = 0;
    target.stun = Math.max(target.stun, move.stun + (linked ? .07 : 0));
    target.recoil = direction * move.push * 4.8;
    if (!attacker.y && type === route.first) attacker.comboTime = comboWindow;
  }
  if (special) {
    target.grabbed = .56;
    attacker.x = clamp(target.x - direction * 115, 51, WORLD - 51);
    showWords("ПЛАНОВЫЙ ОСМОТР!", .69);
  }
  if (linked) showWords(route.name.toUpperCase() + " · 2 УДАРА", .74);
  freeze = Math.max(freeze, blocked ? .035 : type === "punch" ? .040 : .082);
  shake = Math.max(shake, blocked ? 2 : special ? 8 : 5);
  const x = special ? target.x - direction * 27 : target.x - direction * 35;
  const height = type === "dice" ? 21 : type === "kick" ? 139 : special || type === "candy" ? 116 : 168;
  const y = FLOOR - target.y - height;
  effects.push({ x: type === "dice" ? target.x : x, y, age: 0, type, blocked, direction, combo: linked });
  tone(blocked ? "block" : special ? "special" : type === "candy" ? "splut" : "hit");
  updateHud();
}

function advanceKnockouts(dt) {
  for (const actor of fighters) {
    if (actor.life) {
      if (actor.move) {
        actor.move.age += dt;
        if (actor.move.age >= moves[actor.move.type].end) actor.move = null;
      }
      continue;
    }
    if (actor.fall === 1) continue;
    const direction = actor.fallDirection || -actor.face;
    actor.fall = Math.min(1, actor.fall + dt / FALL_TIME);
    actor.x = clamp(actor.x + direction * 113 * (1 - actor.fall) * dt, 51, WORLD - 51);
    actor.y = actor.fall === 1 ? 0 : Math.max(0, actor.y - (175 + 390 * actor.fall) * dt);
    if (actor.fall === 1) {
      const margin = roster[actor.id].height / 2;
      effects.push({ x: clamp(actor.x, margin, WORLD - margin), y: FLOOR, age: 0, type: "land", blocked: false, direction });
      shake = Math.max(shake, 5);
      tone("land");
    }
  }
}

function simulate(dt) {
  elapsed += dt;
  shake = Math.max(0, shake - 26 * dt);
  for (const effect of effects) effect.age += dt;
  effects = effects.filter(effect => effect.age < .34);
  if (labelTime > 0) {
    labelTime -= dt;
    if (labelTime <= 0) showWords("");
  }
  if (phase === "ready" || phase === "result") {
    delay -= dt;
    if (phase === "result") advanceKnockouts(dt);
    if (delay > 0) return;
    if (phase === "ready") {
      phase = "fight";
      for (const set of pressed) set.clear();
      showWords("В БОЙ!", .48);
      tone("start");
    } else {
      const winner = wins.indexOf(2);
      if (winner >= 0) finishMatch(winner);
      else { round += 1; nextRound(); }
    }
    return;
  }
  if (phase !== "fight") return;
  if (freeze > 0) { freeze -= dt; return; }
  const before = Math.ceil(timeLeft);
  timeLeft = Math.max(0, timeLeft - dt);
  if (before !== Math.ceil(timeLeft)) byId("timer").textContent = Math.ceil(timeLeft);
  const [a, b] = fighters;
  const ax = a.x;
  const bx = b.x;
  const bInput = onlineMatch ? remoteCommands() : mode === "cpu" ? cpuCommands(b, a, dt) : commands(1);
  updateFighter(a, b, commands(0), dt);
  updateFighter(b, a, bInput, dt);
  separate();
  advanceWalk(a, ax);
  advanceWalk(b, bx);
  const contacts = [findContact(a, b), findContact(b, a)];
  for (const hit of contacts) if (hit) impact(hit);
  advanceCandies(dt);
  advanceDice(dt);
  if (!a.life || !b.life || !timeLeft) finishRound();
}

function resize() {
  const bounds = stage.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.round(bounds.width * ratio));
  const height = Math.max(1, Math.round(bounds.height * ratio));
  if (width === canvas.width && height === canvas.height) return;
  view = clamp(HEIGHT * bounds.width / Math.max(1, bounds.height), 700, WORLD);
  const midpoint = (fighters[0].x + fighters[1].x) / 2;
  camera = clamp(midpoint - view / 2, 0, WORLD - view);
  canvas.width = width;
  canvas.height = height;
}

const poseGeometry = {
  idle: { anchor: .50, scale: 1 },
  punch: { anchor: .39, scale: 1 },
  knee: { anchor: .44, scale: .98 },
  kick: { anchor: .34, scale: .95 },
  block: { anchor: .50, scale: .95 },
  exam: { anchor: .39, scale: .91 },
  throw: { anchor: .34, scale: 1 }
};

function fighterPose(actor) {
  if (!actor.life) return "idle";
  if (actor.guard || actor.guardStun) return "block";
  if (!actor.move) return "idle";
  const { type, age } = actor.move;
  const fromContact = age - moves[type].active;
  if (type === "kick") {
    if (fromContact >= -.025 && fromContact < .12) return "kick";
    if (age > .065 && fromContact < .245) return "knee";
    return "idle";
  }
  if (type === "punch" && age < .064) return "block";
  if ((type === "special" || type === "candy" || type === "dice") && age > .06 && fromContact < -.04) return "block";
  if (fromContact < -.04 || fromContact > .16) return "idle";
  if (type === "candy" || type === "dice") return "throw";
  if (type === "special") return "exam";
  return "punch";
}

function drawMotion(actor, row, facing, height) {
  const { width, height: cellHeight, bodyHeight, baseline } = MOTION_CELL;
  const scale = height / bodyHeight;
  ctx.scale(facing, 1);
  ctx.drawImage(sprites.motion, motionColumns.indexOf(actor.id) * width, row * cellHeight, width, cellHeight,
    -width * scale / 2, -baseline * scale, width * scale, cellHeight * scale);
}

function drawKnockout(actor, fighter) {
  const { x, y, fall, face, id } = actor;
  const direction = actor.fallDirection || -face;
  const height = fighter.height;
  const resting = fall >= .91 || (REDUCED_MOTION && !y);
  ctx.save();
  if (resting && sprites.motion) {
    const floorX = clamp(x, height / 2, WORLD - height / 2);
    ctx.translate(floorX, FLOOR - y);
    drawMotion(actor, 2, -direction, height);
  } else {
    const progress = REDUCED_MOTION ? fall : Math.pow(fall, .82);
    const tilt = direction * progress * Math.PI / 2;
    const lift = REDUCED_MOTION ? 0 : Math.sin(fall * Math.PI) * 29;
    const image = (fall < .29 ? sprites[id + "-block"] : null) || sprites[id];
    if (image) {
      const width = height * image.width / image.height;
      const sin = Math.abs(Math.sin(tilt));
      const cos = Math.cos(tilt);
      const margin = (width * cos + height * sin) / 2;
      const heightScale = 1 - .57 * clamp((progress - .52) / .48, 0, 1);
      const depth = heightScale * (height * cos + width * sin) / 2;
      ctx.translate(clamp(x, margin, WORLD - margin), FLOOR - y - lift - depth);
      ctx.scale(1, heightScale);
      ctx.rotate(tilt);
      ctx.scale(face * fighter.facing, 1);
      ctx.drawImage(image, -width / 2, -height / 2, width, height);
    }
  }
  ctx.restore();
}

function drawFighter(actor) {
  const { id, index, x, y, face, walk, stun, guardStun, rebound, grabbed, fall, move } = actor;
  const fighter = roster[id];
  const pose = fighterPose(actor);
  const image = sprites[id + "-" + pose] || sprites[id];
  ctx.save();
  ctx.fillStyle = "#070b10";
  ctx.globalAlpha = .38 - Math.min(y * .0021, .25);
  ctx.beginPath();
  const shadowX = actor.life ? x : clamp(x, 51 + 60 * fall, WORLD - 51 - 60 * fall);
  ctx.ellipse(shadowX, FLOOR + 4, 57 - y * .14 + fall * 38, 8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  if (!actor.life) {
    drawKnockout(actor, fighter);
    return;
  }
  if (!image) return;
  if (sprites.motion && walk && pose === "idle" && !move && !stun && !rebound && !y) {
    const bob = REDUCED_MOTION ? 0 : Math.abs(Math.sin(actor.stride * Math.PI * 2)) * 2;
    ctx.save();
    ctx.translate(x, FLOOR - bob);
    drawMotion(actor, actor.stride < .5 ? 0 : 1, face, fighter.height);
    ctx.restore();
    return;
  }
  ctx.save();
  ctx.translate(x, FLOOR - y - (grabbed ? Math.sin(grabbed * 8) * 16 : 0));
  if (stun) ctx.rotate(-face * (grabbed ? .24 : .12));
  if (rebound && !stun) ctx.rotate(-face * .24 * Math.min(1, rebound / .17));
  if (guardStun) ctx.rotate(-face * .08 * (guardStun / .075));
  if (move && !move.checked && pose === "idle") ctx.rotate(-face * Math.min(.10, move.age * 1.05));
  if (move && !REDUCED_MOTION && !stun && !guardStun) {
    const timing = move.age - moves[move.type].active;
    if (timing >= -.12 && timing < .13) ctx.rotate(face * (timing < -.04 ? -.07 : move.combo ? .14 : .075));
  }
  const shownFace = grabbed ? -face : face;
  ctx.scale(shownFace * fighter.facing, 1);
  const motion = REDUCED_MOTION || pose !== "idle" || rebound ? 0
    : walk ? 4 * Math.abs(Math.sin(elapsed * 14)) : 1.6 * Math.sin(elapsed * 6 + index);
  const { anchor, scale } = poseGeometry[pose];
  const height = fighter.height * scale + motion;
  const width = height * image.width / image.height;
  const pivot = fighter.facing === 1 ? anchor : 1 - anchor;
  ctx.drawImage(image, -width * pivot, -height, width, height);
  ctx.restore();
  if (guardStun) {
    ctx.save();
    ctx.strokeStyle = index ? "#ffd09c70" : "#d7fba473";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(x + face * 29, FLOOR - y - 150, 26, 56, .05, face > 0 ? -1.30 : 1.85, face > 0 ? 1.30 : 4.43);
    ctx.stroke();
    ctx.restore();
  }
}

function drawEffects() {
  for (const { x, y, age, type, blocked, direction, combo } of effects) {
    const special = type === "special";
    const candy = type === "candy";
    const fraction = age / .34;
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = 1 - fraction;
    if (type === "land") {
      ctx.strokeStyle = "#efe2ad";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(0, 1, 18 + fraction * 87, 3 + fraction * 11, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      continue;
    }
    const color = blocked ? "#a7e8ff" : combo ? "#ffcf58" : type === "dice" ? "#ffad5b"
      : special || candy ? "#e6ff94" : "#ffe1a3";
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = combo ? 3.8 : 2.5;
    const width = (combo ? 63 : special ? 42 : blocked ? 23 : 34) * fraction + 9;
    if (blocked || combo || type === "kick") {
      ctx.beginPath();
      ctx.ellipse(0, 0, width * .8 + 4, width * (blocked ? 1.12 : .62) + 2, direction * -.27, 0, 2 * Math.PI);
      ctx.stroke();
    }
    for (let line = 0; line < 8; line++) {
      const angle = line * Math.PI / 4 + .22;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      ctx.beginPath();
      ctx.moveTo(dx * width * .52, dy * width * .52);
      ctx.lineTo(dx * width, dy * width);
      ctx.stroke();
      if (!REDUCED_MOTION && !blocked) ctx.fillRect(dx * width * 1.29, dy * width * 1.29 + fraction * fraction * 19, 3, 3);
    }
    if (special) {
      ctx.fillStyle = "#faffba";
      ctx.textAlign = "center";
      ctx.font = "900 21px sans-serif";
      ctx.fillText("КХМ!", 18 * direction, -27 - fraction * 32);
    }
    if (candy && !blocked) {
      for (let dot = 0; dot < 9; dot++) {
        const angle = dot * 2.4;
        ctx.fillStyle = dot % 3 ? "#b3c864" : "#815339";
        ctx.beginPath();
        ctx.arc(Math.cos(angle) * width, Math.sin(angle) * width - age * 36, 4 + dot % 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }
}

function drawCandies() {
  for (const candy of candies) {
    const y = FLOOR - candyAltitude(candy.age);
    ctx.save();
    ctx.translate(candy.x, y);
    ctx.fillStyle = "#eaccff";
    for (let dot = 1; dot <= 4; dot++) {
      ctx.globalAlpha = .80 / dot;
      ctx.fillRect(-candy.direction * (18 + dot * 8), dot % 2 ? -6 : 5, 5, 4);
    }
    ctx.globalAlpha = 1;
    ctx.rotate(REDUCED_MOTION ? 0 : candy.direction * candy.age * 23);
    ctx.fillStyle = "#f0aaff";
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * 6, 0);
      ctx.lineTo(side * 23, -10);
      ctx.lineTo(side * 23, 10);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = "#9d3fbd";
    ctx.strokeStyle = "#fff0bc";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, 0, 14, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

function drawDice() {
  for (const die of dice) {
    const flight = Math.min(1, die.age / DICE_FLIGHT);
    const x = die.x + (die.landing - die.x) * flight;
    const y = FLOOR - 16 - (1 - flight) * 106 - Math.sin(Math.PI * flight) * 58;
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = Math.min(1, (DICE_LIFETIME - die.age) * 4);
    if (!REDUCED_MOTION && flight < 1) ctx.rotate(die.direction * flight * Math.PI * 4);
    ctx.beginPath();
    ctx.moveTo(0, -16);
    ctx.lineTo(14, -8);
    ctx.lineTo(14, 8);
    ctx.lineTo(0, 16);
    ctx.lineTo(-14, 8);
    ctx.lineTo(-14, -8);
    ctx.closePath();
    ctx.fillStyle = "#a73e30";
    ctx.strokeStyle = "#ffdc92";
    ctx.lineWidth = 1.5;
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(11, 7);
    ctx.lineTo(-11, 7);
    ctx.closePath();
    ctx.fillStyle = "#d96941";
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -16);
    ctx.lineTo(0, -10);
    ctx.moveTo(-11, 7);
    ctx.lineTo(0, 16);
    ctx.lineTo(11, 7);
    ctx.stroke();
    if (flight === 1) {
      ctx.fillStyle = "#fff4bc";
      ctx.textAlign = "center";
      ctx.font = "900 10px sans-serif";
      ctx.fillText(String(die.roll), 0, 6);
    }
    ctx.restore();
  }
}

function render() {
  ctx.setTransform(canvas.width / view, 0, 0, canvas.height / HEIGHT, 0, 0);
  ctx.clearRect(0, 0, view, HEIGHT);
  const displayed = onlineMatch?.side === 1 ? fighters.map((fighter, index) => {
    const position = onlineMatch.renderPositions[index];
    position.x += (fighter.x - position.x) * .38;
    position.y += (fighter.y - position.y) * .38;
    return { ...fighter, ...position };
  }) : fighters;
  const middle = (displayed[0].x + displayed[1].x) / 2;
  camera += (clamp(middle - view / 2, 0, WORLD - view) - camera) * .12;
  const vibration = REDUCED_MOTION ? 0 : Math.sin(elapsed * 103) * shake;
  ctx.translate(-camera + vibration, 0);
  const back = displayed[0].life && !displayed[1].life ? 1 : 0;
  drawFighter(displayed[back]);
  drawFighter(displayed[1 - back]);
  drawCandies();
  drawDice();
  drawEffects();
}

function frame(now) {
  const dt = previous ? Math.min(.05, (now - previous) / 1000) : 0;
  previous = now;
  remainder += dt;
  while (remainder >= STEP) {
    if (!onlineMatch || (onlineMatch.side === 0 && onlineMatch.connected)) simulate(STEP);
    remainder -= STEP;
  }
  updateComboCues();
  render();
  requestAnimationFrame(frame);
}

const onlineFighterFields = ["x", "y", "face", "life", "stun", "guardStun", "rebound", "walk", "grabbed", "fall"];
const onlineActions = new Set(["punch", "kick", "special"]);

function onlineSnapshot() {
  return {
    phase, round, timeLeft, wins, elapsed, arena: currentArena, words: announcement.textContent, effects, candies, dice,
    fighters: fighters.map(fighter => ({
      ...Object.fromEntries(onlineFighterFields.map(key => [key, fighter[key]])),
      stride: fighter.stride,
      comboTime: fighter.comboTime,
      fallDirection: fighter.fallDirection,
      guard: fighter.guard,
      move: fighter.move
    }))
  };
}

function applyOnlineSnapshot(data) {
  if (!onlineMatch || onlineMatch.side !== 1 || !data) return false;
  if (!["ready", "fight", "result", "match"].includes(data.phase) ||
      !Number.isSafeInteger(data.round) || data.round < 1 || data.round > 1000 ||
      !Number.isFinite(data.timeLeft) || !Number.isFinite(data.elapsed) ||
      !Array.isArray(data.wins) || data.wins.length !== 2 ||
      !data.wins.every(value => [0, 1, 2].includes(value)) ||
      !Array.isArray(data.fighters) || data.fighters.length !== 2) return false;
  const snapshots = [];
  for (const entry of data.fighters) {
    if (!entry || !onlineFighterFields.every(key => Number.isFinite(entry[key]))) return false;
    const actor = Object.fromEntries(onlineFighterFields.map(key => [key, entry[key]]));
    actor.x = clamp(actor.x, 51, WORLD - 51);
    actor.y = clamp(actor.y, 0, 115);
    actor.face = actor.face === -1 ? -1 : 1;
    actor.life = clamp(Math.round(actor.life), 0, 100);
    actor.fall = clamp(actor.fall, 0, 1);
    actor.comboTime = Number.isFinite(entry.comboTime) ? clamp(entry.comboTime, 0, comboWindow) : 0;
    actor.stride = Number.isFinite(entry.stride) ? clamp(entry.stride, 0, 1)
      : actor.walk ? ((data.elapsed * 2.8) % 1 + 1) % 1 : 0;
    actor.fallDirection = [-1, 1].includes(entry.fallDirection) ? entry.fallDirection : 0;
    actor.guard = Boolean(entry.guard);
    actor.move = entry.move && Object.hasOwn(moves, entry.move.type) && Number.isFinite(entry.move.age)
      ? { type: entry.move.type, age: entry.move.age, checked: Boolean(entry.move.checked), combo: Boolean(entry.move.combo) } : null;
    snapshots.push(actor);
  }
  const lastPhase = phase;
  const lastRound = round;
  phase = data.phase;
  round = data.round;
  timeLeft = clamp(data.timeLeft, 0, 45);
  wins = data.wins.slice();
  elapsed = data.elapsed;
  if (data.arena !== currentArena) setArena(data.arena);
  const inArena = x => Number.isFinite(x) && x > -100 && x < WORLD + 100;
  const validEffect = effect => effect && inArena(effect.x) && Number.isFinite(effect.y) &&
    effect.y > 0 && effect.y < HEIGHT && Number.isFinite(effect.age) &&
    effect.age >= 0 && effect.age < .34 && (effect.type === "land" || Object.hasOwn(moves, effect.type));
  effects = Array.isArray(data.effects) ? data.effects.slice(0, 10).filter(validEffect) : [];
  candies = Array.isArray(data.candies) ? data.candies.slice(0, 5).filter(candy => candy &&
    inArena(candy.x) && Number.isFinite(candy.age) && candy.age >= 0 && [-1, 1].includes(candy.direction)) : [];
  dice = Array.isArray(data.dice) ? data.dice.slice(0, 2).filter(die => die &&
    inArena(die.x) && inArena(die.landing) && Number.isFinite(die.age) &&
    die.age >= 0 && die.age < DICE_LIFETIME && [0, 1].includes(die.owner) &&
    [-1, 1].includes(die.direction) && Number.isInteger(die.roll) && die.roll >= 1 && die.roll <= 20) : [];
  for (const [index, actor] of snapshots.entries()) {
    const fell = fighters[index].life > actor.life;
    const landed = !actor.life && actor.fall === 1 && fighters[index].fall < 1;
    Object.assign(fighters[index], actor);
    if (fell) {
      const hit = effects.at(-1);
      tone(hit?.blocked ? "block" : hit?.type === "special" ? "special" : hit?.type === "candy" ? "splut" : "hit");
    }
    if (landed) tone("land");
  }
  if (lastRound !== round) onlineMatch.renderPositions = snapshots.map(({ x, y }) => ({ x, y }));
  if (lastPhase !== phase && phase === "fight") tone("start");
  showWords(typeof data.words === "string" ? data.words.slice(0, 60) : "");
  updateHud();
  if (lastPhase !== "match" && phase === "match" && wins.includes(2)) finishMatch(wins.indexOf(2));
  return true;
}

window.fightOnline = {
  isReady: () => ready,
  preferredFighter: () => selectedFighters[0],
  fighterName: id => roster[id]?.name || "",
  start(options) {
    if (!ready) return false;
    onlineMatch = {
      ...options, connected: false,
      remote: { travel: 0, guard: false, jump: 0, tap: 0, action: null }, usedJump: 0, usedTap: 0,
      local: { travel: 0, guard: false, jump: 0, tap: 0, action: null }
    };
    mode = "online";
    setArena(options.side === 0 ? chosenArena : "ward");
    round = 1;
    wins = [0, 0];
    menu.hidden = true;
    quit.hidden = true;
    byId("playerTwo").hidden = true;
    byId("mode").textContent = "ОНЛАЙН · ИГРОК " + (options.side + 1);
    updateLineup();
    nextRound();
    onlineMatch.renderPositions = fighters.map(({ x, y }) => ({ x, y }));
    stage.focus({ preventScroll: true });
    return true;
  },
  setConnected(value) {
    if (onlineMatch) onlineMatch.connected = value;
  },
  stop() {
    if (!onlineMatch) return;
    onlineMatch = null;
    mode = "cpu";
    showMenu();
  },
  collect() {
    if (!onlineMatch) return null;
    if (onlineMatch.side === 0) return onlineSnapshot();
    const input = commands(1);
    const local = onlineMatch.local;
    local.travel = input.travel;
    local.guard = input.guard;
    if (input.jump && phase === "fight") local.jump++;
    if (input.attack && phase === "fight") {
      local.tap++;
      local.action = input.attack === "kick" || input.attack === "punch" ? input.attack : "special";
    }
    return { ...local };
  },
  receive(data) {
    if (!onlineMatch || !data) return false;
    if (onlineMatch.side === 1) return applyOnlineSnapshot(data);
    if (![0, -1, 1].includes(data.travel) || typeof data.guard !== "boolean" ||
        !Number.isSafeInteger(data.jump) || data.jump < onlineMatch.remote.jump ||
        !Number.isSafeInteger(data.tap) || data.tap < onlineMatch.remote.tap ||
        (data.tap > 0 && !onlineActions.has(data.action))) return false;
    onlineMatch.remote = {
      travel: data.travel, guard: data.guard, jump: data.jump, tap: data.tap, action: data.action
    };
    return true;
  }
};

resetRound();
setArena(chosenArena);
updateLineup();
new ResizeObserver(resize).observe(stage);
requestAnimationFrame(frame);
const spriteFiles = {
  "lenin-punch": "punch.webp",
  "lenin-exam": "exam.webp"
};
for (const id of Object.keys(roster)) {
  spriteFiles[id] = id + ".webp";
  for (const pose of ["punch", "knee", "kick", "block"]) {
    const key = id + "-" + pose;
    spriteFiles[key] ??= key + ".webp";
  }
}
spriteFiles["malyshev-throw"] = "malyshev-throw.webp";
spriteFiles["plod-throw"] = "plod-throw.webp";
loadSprite("motion", "fight-motion.webp").catch(() => {});
Promise.all(Object.entries(spriteFiles).map(([id, file]) => loadSprite(id, file)))
  .then(() => {
    ready = true;
    lineup.hidden = false;
    play.disabled = false;
    versus.disabled = false;
    onlineButton.disabled = false;
    play.textContent = "Бой с ботом";
  })
  .catch(() => {
    play.textContent = "Обновить страницу";
    byId("menuTitle").textContent = "БОЙЦЫ НЕ ЗАГРУЗИЛИСЬ";
    play.disabled = false;
    play.addEventListener("click", () => location.reload(), { once: true });
  });
