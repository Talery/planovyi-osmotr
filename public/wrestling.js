"use strict";

(() => {
  const $ = id => document.getElementById(id);
  const { roster, colors, bounds, actions, grappleTime, riseTime, emptyInput, createMatch, restore, step } = window.wrestlingCore;
  const canvas = $("ring");
  const ctx = canvas.getContext("2d");
  const stage = $("stage");
  const holdHint = $("holdHint");
  const localCount = $("localCount");
  const touch = $("touch");
  const touchStrike = touch.querySelector('[data-act="strike"]');
  const audioToggle = $("audio");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const byFighter = Object.fromEntries(roster.map(fighter => [fighter.id, fighter]));
  const loaded = {};
  const inputs = colors.map(emptyInput);
  const gamepadButtons = new Map();
  const pressedKeys = new Set();
  const touchMoves = new Map();
  const chosen = roster.map(fighter => fighter.id);
  let match;
  let network = null;
  let mode = "menu";
  let called = "";
  let previous;
  let elapsed = 0;
  let backlog = 0;
  let positions = [];
  let sound;
  let lastNoise = "";
  const controls = [
    ["KeyA","KeyD","KeyW","KeyS","KeyZ","KeyX","KeyC","ShiftLeft"],
    ["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Numpad1","Numpad2","Numpad3","Numpad0"],
    ["KeyF","KeyH","KeyT","KeyG","KeyV","KeyB","KeyN","KeyR"],
    ["KeyJ","KeyL","KeyI","KeyK","KeyO","KeyP","KeyU","KeyY"]
  ];
  const mappedKeys = new Set(controls.flat());
  const corner = [[229,185],[871,185],[1026,437],[74,437]];

  function loadImage(path) {
    const image = new Image();
    image.src = path;
    return image;
  }

  const crowd = loadImage("wrestling-crowd.webp");
  const motion = loadImage("wrestling-motion.webp");
  const motionColumns = { stride:0, sprint:1, rise:2, floor:3 };
  for (const fighter of roster) {
    const id = fighter.id;
    loaded[id] = {
      idle: loadImage(id + ".webp"),
      punch: loadImage(id === "lenin" ? "punch.webp" : id + "-punch.webp"),
      knee: loadImage(id + "-knee.webp"),
      block: loadImage(id + "-block.webp"),
      special: loadImage(({lenin:"exam",malyshev:"malyshev-throw",plod:"plod-throw",dummy:"dummy-kick"})[id] + ".webp")
    };
  }

  function makeOption(fighter) {
    const option = document.createElement("option");
    option.value = fighter.id;
    option.textContent = fighter.name;
    return option;
  }

  function localRoster() {
    $("localRoster").replaceChildren(...chosen.slice(0, Number(localCount.value)).map((id, slot) => {
      const row = document.createElement("div");
      const label = document.createElement("label");
      const select = document.createElement("select");
      select.id = "fighter-" + slot;
      label.htmlFor = select.id;
      label.textContent = "Игрок " + (slot + 1);
      for (const fighter of roster) select.append(makeOption(fighter));
      select.value = id;
      select.addEventListener("change", () => { chosen[slot] = select.value; preview(); });
      row.append(label, select);
      return row;
    }));
  }

  function settings() {
    const taken = new Set(chosen.slice(0, Number(localCount.value)));
    const available = roster.map(fighter => fighter.id).filter(id => !taken.has(id));
    return roster.map((fighter, index) => index < Number(localCount.value)
      ? { fighter: chosen[index], bot: false }
      : { fighter: available.shift() || fighter.id, bot: true });
  }

  function resetView(next) {
    match = next;
    positions = next.actors.map(actor => actor && { x: actor.x, y: actor.y });
    called = lastNoise = "";
    inputs.forEach(input => { input.taps.fill(0); });
    pressedKeys.clear();
    touchMoves.clear();
    buildHud();
    updateHud();
  }

  function buildHud() {
    $("hud").replaceChildren(...colors.map((color, slot) => {
      const actor = match.actors[slot];
      const card = document.createElement("div");
      card.className = "fighter-card";
      if (actor && !actor.bot && (!network || network.slot === slot)) card.dataset.local = "true";
      card.style.setProperty("--player", color);
      const portrait = document.createElement("div");
      portrait.className = "mug";
      if (actor) {
        const img = document.createElement("img");
        img.src = actor.fighter + ".webp";
        img.alt = "";
        portrait.append(img);
      }
      const details = document.createElement("div");
      const title = document.createElement("b");
      title.textContent = actor?.nickname || "Свободно";
      const label = document.createElement("small");
      label.textContent = actor?.bot ? "БОТ" : actor ? "ИГРОК " + (slot + 1) : "—";
      label.dataset.role = label.textContent;
      const health = document.createElement("div");
      health.className = "life";
      health.setAttribute("role","meter");
      health.setAttribute("aria-label", "Здоровье " + title.textContent);
      health.setAttribute("aria-valuemin","0");
      health.setAttribute("aria-valuemax","100");
      health.append(document.createElement("i"));
      const power = document.createElement("div");
      power.className = "power";
      power.title = actor ? "Спецприём: " + byFighter[actor.fighter].special : "";
      power.append(document.createElement("i"));
      details.append(title,label,health,power);
      card.append(portrait,details);
      return card;
    }));
  }

  function updateHud() {
    const seconds = Math.ceil(match.time);
    const time = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2,"0");
    if ($("clock").textContent !== time) $("clock").textContent = time;
    for (const [slot, card] of [...$("hud").children].entries()) {
      const actor = match.actors[slot];
      const hp = actor ? Math.ceil(actor.hp) : 0;
      const power = actor ? Math.floor(actor.power) : 0;
      const health = card.querySelector(".life");
      const line = card.querySelector(".power i");
      const label = card.querySelector("small");
      const tag = actor?.out ? "ВЫБЫЛ" : actor && power >= 65 ? "СПЕЦ ГОТОВ"
        : actor?.ropeTime ? "ОТ КАНАТОВ" : label.dataset.role;
      if (label.textContent !== tag) label.textContent = tag;
      if (health.getAttribute("aria-valuenow") !== String(hp)) {
        health.setAttribute("aria-valuenow",hp);
        health.firstElementChild.style.width = hp + "%";
      }
      const width = Math.min(100, power * 100 / 65) + "%";
      if (line.style.width !== width) line.style.width = width;
      card.classList.toggle("out", Boolean(actor?.out));
    }
    const word = mode === "match" && match.wordTime > 0 ? match.word : "";
    if (word !== called) {
      called = word;
      $("call").textContent = word;
    }
    const controlled = hold => network ? hold.b === network.slot : !match.actors[hold.b]?.bot;
    const grapple = mode === "match" && match.grapples.find(controlled);
    const pin = mode === "match" && match.pins.find(controlled);
    const hold = grapple || pin;
    const prompt = hold ? "Игрок " + (hold.b + 1) + " · Жми «Удар», чтобы вырваться" : "";
    if (holdHint.textContent !== prompt) holdHint.textContent = prompt;
    holdHint.hidden = !prompt;
    touchStrike.classList.toggle("escaping", Boolean(hold));
    if (touchStrike.textContent !== (hold ? "Вырваться" : "Удар")) touchStrike.textContent = hold ? "Вырваться" : "Удар";
  }

  function preview() {
    const next = createMatch(settings());
    const display = [[236,135],[445,193],[655,148],[865,190]];
    next.actors.forEach((actor, slot) => {
      [actor.x, actor.y] = display[slot];
      actor.face = slot < 2 ? 1 : -1;
    });
    resetView(next);
  }

  function showMenu() {
    mode = "menu";
    network = null;
    $("menu").hidden = false;
    $("result").hidden = true;
    $("exit").hidden = true;
    $("networkStatus").hidden = true;
    $("modeLabel").textContent = "СВОБОДНЫЙ БОЙ";
    touch.hidden = true;
    preview();
  }

  function start(entries, connection = null, initial = null) {
    mode = "match";
    network = connection;
    $("menu").hidden = true;
    $("result").hidden = true;
    $("exit").hidden = false;
    $("modeLabel").textContent = connection ? "ОНЛАЙН · ИГРОК " + (connection.slot + 1) : "СВОБОДНЫЙ БОЙ";
    $("networkStatus").hidden = !connection;
    touch.hidden = false;
    stage.focus({preventScroll:true});
    resetView(createMatch(entries));
    match.word = "На ринг!";
    match.wordTime = 1;
    if (initial) receive(initial,true);
    playSound("bell");
  }

  function showResult() {
    mode = "result";
    touch.hidden = true;
    $("result").hidden = false;
    $("resultMethod").textContent = match.method;
    $("winner").textContent = match.winner === -1 ? "Ничья" : match.actors[match.winner].nickname + " побеждает!";
    $("rematch").hidden = Boolean(network && !network.host);
    playSound("bell");
  }

  function quit() {
    const leave = network?.leave;
    showMenu();
    leave?.();
  }

  function direction(slot, control) {
    const [left,right,up,down] = controls[control];
    let x = Number(pressedKeys.has(right)) - Number(pressedKeys.has(left));
    let y = Number(pressedKeys.has(down)) - Number(pressedKeys.has(up));
    if (control === 0) {
      const moves = new Set(touchMoves.values());
      x += Number(moves.has("right")) - Number(moves.has("left"));
      y += Number(moves.has("down")) - Number(moves.has("up"));
    }
    const pad = pads[control];
    if (pad) {
      const axis = (i, positive, negative) => Math.abs(pad.axes[i] || 0) > .28
        ? Math.sign(pad.axes[i]) : Number(Boolean(pad.buttons[positive]?.pressed)) - Number(Boolean(pad.buttons[negative]?.pressed));
      x += axis(0,15,14);
      y += axis(1,13,12);
    }
    inputs[slot].x = Math.sign(x);
    inputs[slot].y = Math.sign(y);
  }

  let pads = [];
  function pollPads() {
    pads = Array.from(navigator.getGamepads?.() || []).filter(Boolean);
    const mapping = [0,2,1,3];
    pads.forEach((pad, index) => {
      const previousButtons = gamepadButtons.get(pad.index) || [];
      const now = mapping.map(button => Boolean(pad.buttons[button]?.pressed));
      gamepadButtons.set(pad.index, now);
      if (mode !== "match" || index >= colors.length || (network && index !== 0)) return;
      const slot = network ? network.slot : index;
      now.forEach((pressed, key) => {
        if (pressed && !previousButtons[key]) tap(slot,key);
      });
    });
    for (const index of gamepadButtons.keys()) {
      if (!pads.some(pad => pad.index === index)) gamepadButtons.delete(index);
    }
  }

  function tap(slot, action) {
    if (match.actors[slot] && !match.actors[slot].bot) {
      inputs[slot].taps[action] = Math.min(9, inputs[slot].taps[action] + 1);
    }
  }

  function readInput(slot) {
    direction(slot, network ? 0 : slot);
    const input = inputs[slot];
    const packet = {x:input.x,y:input.y,taps:input.taps.slice()};
    input.taps.fill(0);
    return packet;
  }

  function playSound(kind) {
    if (!sound || sound.state !== "running" || audioToggle.getAttribute("aria-pressed") !== "true") return;
    const bell = kind === "bell";
    const slam = kind === "slam";
    const rope = kind === "rope";
    const now = sound.currentTime;
    const osc = sound.createOscillator();
    const gain = sound.createGain();
    osc.type = bell || rope ? "triangle" : "square";
    osc.frequency.setValueAtTime(bell ? 768 : rope ? 224 : slam ? 81 : 148,now);
    osc.frequency.exponentialRampToValueAtTime(bell ? 481 : rope ? 136 : 48,now + .14);
    gain.gain.setValueAtTime(slam ? .11 : .075,now);
    gain.gain.exponentialRampToValueAtTime(.001,now + (bell ? .26 : slam ? .17 : .115));
    osc.connect(gain).connect(sound.destination);
    osc.start(now);
    osc.stop(now + .28);
  }

  function polygon(points, fill, stroke, width = 1) {
    ctx.beginPath();
    points.forEach(([x,y],i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
  }

  function line(ax,ay,bx,by,color,width) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(ax,ay);
    ctx.lineTo(bx,by);
    ctx.stroke();
  }

  function point(x,y) {
    const depth = y / bounds.bottom;
    return [550 + (x - 550) * (.735 + depth * .30), 185 + y * 1.01, .77 + depth * .30];
  }

  function ropes(front) {
    const [a,b,c,d] = corner;
    ctx.save();
    if (front) ctx.globalAlpha = .72;
    const sides = front ? [[d,c]] : [[a,b],[a,d],[b,c]];
    for (const [start,end] of sides) {
      const edge = start === a && end === d ? bounds.left : start === b ? bounds.right : null;
      const shock = edge === null || reduced ? null : match.effects.find(effect => effect.kind === "rope" && effect.x === edge);
      const flex = shock ? Math.sin(shock.time * 43) * shock.time * 29 : 0;
      for (const height of [64,45,27]) {
        for (const [offset, color, size] of [[2,"#362531",6],[0,"#bd432e",4],[-1,"#fb9766",1]]) {
          ctx.beginPath();
          ctx.moveTo(start[0],start[1]-height+offset);
          ctx.quadraticCurveTo((start[0]+end[0])/2+flex,(start[1]+end[1])/2-height+offset,
            end[0],end[1]-height+offset);
          ctx.lineWidth = size;
          ctx.strokeStyle = color;
          ctx.stroke();
        }
      }
    }
    for (const [x,y] of front ? [c,d] : [a,b]) {
      const size = front ? 18 : 13;
      ctx.fillStyle = "#251d2a";
      ctx.fillRect(x-size/2,y-78,size,85);
      ctx.fillStyle = "#785266";
      ctx.fillRect(x-size/2,y-78,3,84);
      for (const height of [63,44,26]) {
        ctx.fillStyle = "#3e2936";
        ctx.fillRect(x-size*.7,y-height-5,size*1.4,11);
        ctx.fillStyle = "#ac5848";
        ctx.fillRect(x-size*.65,y-height-3,size*1.3,3);
      }
    }
    ctx.restore();
  }

  function ringBase() {
    ctx.fillStyle = "#231823";
    ctx.fillRect(0,0,1100,540);
    if (crowd.complete && crowd.naturalWidth) ctx.drawImage(crowd,0,-84,1100,624);
    const shade = ctx.createLinearGradient(0,0,0,540);
    shade.addColorStop(0,"#15101b08");
    shade.addColorStop(.63,"#17142125");
    shade.addColorStop(1,"#0d0b16df");
    ctx.fillStyle = shade;
    ctx.fillRect(0,0,1100,540);
    const [a,b,c,d] = corner;
    polygon([a,d,[74,493],[229,226]], "#392c40","#150f1b",3);
    polygon([b,c,[1026,493],[871,226]], "#2e2036","#150f1b",3);
    polygon([d,c,[1027,493],[73,493]],"#422a3a","#180f1b",3);
    line(79,449,1021,449,"#9c605a",2);
    line(79,485,1021,485,"#281724",5);
    for (let x = 99; x < 1010; x += 31) line(x,453,x-3,482,"#503143",2);
    const mat = ctx.createLinearGradient(0,187,0,437);
    mat.addColorStop(0,"#847f9a");
    mat.addColorStop(.57,"#bbc0cd");
    mat.addColorStop(1,"#8f9baa");
    polygon(corner,mat,"#e1c3ad",3);
    polygon([[260,202],[840,202],[990,419],[110,419]],null,"#e0d4cd94",2);
    for (let i=1;i<8;i++) {
      const y = 185 + i * 31;
      line(229-i*19,y,871+i*19,y,"#3333441d",1);
    }
    ctx.save();
    ctx.translate(552,321);
    ctx.transform(1,0,-.21,.55,0,0);
    ctx.textAlign = "center";
    ctx.fillStyle = "#79394372";
    ctx.font = "900 50px Arial, sans-serif";
    ctx.fillText("ВАХАХАМАНИЯ",0,0);
    ctx.restore();
    ropes(false);
  }

  function figure(actor) {
    if (!actor || (actor.out && (actor.leaving ?? 1) > .72)) return;
    const position = positions[actor.slot] || actor;
    const [x,y,scale] = point(position.x,position.y);
    const pin = match.pins.find(hold => hold.a === actor.slot || hold.b === actor.slot);
    const grapple = match.grapples.find(hold => hold.a === actor.slot || hold.b === actor.slot);
    const fall = actor.fall;
    const airborne = fall && fall.age < fall.air;
    const onTop = pin?.a === actor.slot;
    const pinned = pin?.b === actor.slot;
    const down = actor.down > 0 || pinned || actor.out;
    const rising = down && !pinned && !actor.out && !airborne && actor.down < riseTime;
    const catalog = byFighter[actor.fighter];
    const attack = actor.attack;
    const gait = Math.floor((actor.gait || 0) * 4) % 4;
    const attackPose = attack?.type === "special" ? "special"
      : attack?.type === "throw" ? (attack.age < .15 ? "knee" : "punch")
      : attack?.type === "strike" ? (attack.age < .07 ? "block" : "punch")
      : attack?.type === "grab" ? (attack.age < .13 ? "block" : "punch") : "idle";
    const pose = airborne ? (fall.age < fall.air * .52 ? "block" : "knee")
      : grapple ? (grapple.b === actor.slot ? "block" : "punch")
      : onTop ? "knee" : attackPose;
    const image = loaded[actor.fighter][pose];
    let motionPose;
    if (rising) motionPose = "rise";
    else if (down && !airborne) motionPose = "floor";
    else if (!airborne && !attack && !grapple && !onTop && actor.pace) {
      if (actor.running) motionPose = gait % 2 === 0 ? "stride" : "sprint";
      else if (gait % 2 === 0) motionPose = "stride";
    }
    const heightInAir = airborne ? Math.sin(Math.PI * fall.age / fall.air) * (fall.air > .3 ? 50 : 24) : 0;
    const bounce = reduced || down || attack || grapple || onTop ? 0 : actor.pace
      ? Math.abs(Math.sin((actor.gait || 0) * Math.PI * 2)) * (actor.running ? 5 : 2)
      : Math.sin(elapsed * 4 + actor.slot) * 1.4;
    const struggle = reduced ? 0 : grapple ? Math.sin(grapple.age * 32) * (grapple.b === actor.slot ? 7 : 3) : 0;
    ctx.save();
    if (actor.out) ctx.globalAlpha = Math.max(0,1 - (actor.leaving || 0) / .72);
    ctx.fillStyle = "#24233269";
    ctx.beginPath();
    ctx.ellipse(x,y+1,down && !airborne && !rising ? 55*scale : 35*scale,8*scale,0,0,Math.PI*2);
    ctx.fill();
    const fallDirection = fall?.direction || -actor.face;
    if (motionPose && motion.complete && motion.naturalWidth) {
      const tile = 192;
      const row = roster.indexOf(catalog);
      const dimension = catalog.height * scale / 184;
      const face = motionPose === "floor" ? -fallDirection : actor.face;
      const lift = rising ? (1 - actor.down / riseTime) * 8 * scale : 0;
      ctx.translate(x,y-bounce-lift);
      ctx.scale(face,1);
      if (actor.pace && !actor.running && motionPose === "stride") ctx.scale(.79,1);
      ctx.drawImage(motion,motionColumns[motionPose]*tile,row*208,tile,208,
        -tile*dimension/2,-203*dimension,tile*dimension,208*dimension);
    } else if (image.complete && image.naturalWidth) {
      const height = catalog.height * scale * (onTop ? .61 : 1);
      const width = height * image.naturalWidth / image.naturalHeight;
      ctx.translate(x+struggle,y-bounce-heightInAir);
      if (airborne) {
        const progress = fall.age / fall.air;
        ctx.translate(0,-height*.36);
        ctx.rotate(fallDirection*(.26+progress*1.35));
        ctx.translate(0,height*.36);
      } else if (down && !rising) {
        ctx.translate(-fallDirection*42*scale,-2);
        ctx.rotate(fallDirection*1.48);
      } else if (onTop) ctx.rotate(.48*actor.face);
      else if (grapple) ctx.rotate(grapple.b === actor.slot ? -.13*actor.face : .2*actor.face);
      else if (attack?.type === "throw") ctx.rotate(actor.face * Math.sin(Math.PI * attack.age / attack.end) * .48);
      else if (actor.lock && !attack) ctx.rotate(-actor.face*.17);
      else if (actor.pace) ctx.rotate(actor.face*.07);
      ctx.scale(actor.face*catalog.facing,1);
      ctx.drawImage(image,-width*(pose === "punch" ? .38 : .5),-height,width,height);
    } else {
      ctx.fillStyle = colors[actor.slot];
      ctx.fillRect(x-18,y-90,36,90);
    }
    ctx.restore();
    if (!actor.out && (mode !== "menu" || !down)) {
      ctx.save();
      const labelY = airborne ? y-90*scale-heightInAir : rising ? y-104*scale :
        down ? y-33 : onTop ? y-78 : y-145*scale;
      ctx.fillStyle = "#231521";
      ctx.fillRect(x-15,labelY,30,17);
      ctx.fillStyle = colors[actor.slot];
      ctx.font = "800 12px Arial";
      ctx.textAlign = "center";
      ctx.fillText("P" + (actor.slot + 1),x,labelY+12);
      ctx.restore();
    }
  }

  function drawItems() {
    for (const item of match.items) {
      const progress = Math.min(1,item.age/.45);
      const [x,y] = point(item.x+(item.endX-item.x)*progress,item.y+(item.endY-item.y)*progress);
      const elevation = 64*(1-progress) + Math.sin(progress*Math.PI)*47;
      ctx.save();
      ctx.translate(x,y-10-elevation);
      if (!reduced && progress < 1) ctx.rotate(progress * Math.PI * 4);
      if (item.kind === "die") {
        polygon([[0,-13],[12,-7],[12,7],[0,13],[-12,7],[-12,-7]],"#a34737","#ffdb9e",2);
        polygon([[0,-8],[9,7],[-9,7]],"#d67a48","#ffbf87");
        ctx.fillStyle = "#fff0c0";
        ctx.font = "800 11px Arial";
        ctx.textAlign = "center";
        if (progress === 1) ctx.fillText(String(item.roll),0,6);
      } else {
        polygon([[-20,-8],[-9,0],[-20,8]],"#ce77e4");
        polygon([[20,-8],[9,0],[20,8]],"#ce77e4");
        ctx.fillStyle = "#a854b7";
        ctx.strokeStyle = "#f7c8f7";
        ctx.beginPath();
        ctx.ellipse(0,0,12,8,0,0,Math.PI*2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function drawEffects() {
    for (const effect of match.effects) {
      const [x,y] = point(effect.x,effect.y);
      const rate = 1-effect.time/.32;
      const radius = 8+rate*42;
      const low = effect.kind !== "hit";
      const center = low ? y-10 : y-75;
      ctx.save();
      ctx.globalAlpha = 1-rate;
      ctx.lineWidth = 2;
      if (low) {
        ctx.strokeStyle = effect.kind === "rope" ? "#ff8360" : "#ffdca1";
        ctx.beginPath();
        ctx.ellipse(x,center,radius,Math.max(2,radius*.22),0,0,Math.PI*2);
        ctx.stroke();
      }
      for (let index=0;index<7;index++) {
        const angle = index * 2*Math.PI/7;
        const spread = low ? radius*.34 : radius;
        line(x+Math.cos(angle)*radius*.6,center+Math.sin(angle)*spread*.6,
          x+Math.cos(angle)*radius,center+Math.sin(angle)*spread,effect.kind === "rope" ? "#ff8360" : "#ffdb86",2);
      }
      ctx.restore();
    }
  }

  function render() {
    ringBase();
    const actors = match.actors.filter(Boolean).sort((a,b) => a.y-b.y);
    for (const actor of actors) {
      const position = positions[actor.slot];
      position.x += (actor.x-position.x) * .39;
      position.y += (actor.y-position.y) * .39;
      figure(actor);
    }
    drawItems();
    drawEffects();
    ropes(true);
    for (const hold of [...match.pins,...match.grapples]) {
      const target = positions[hold.b] || match.actors[hold.b];
      const [x,y] = point(target.x,target.y);
      const top = y + 13;
      ctx.fillStyle = "#2c1d2a";
      ctx.fillRect(x-34,top-2,68,12);
      ctx.fillStyle = colors[hold.b];
      ctx.fillRect(x-32,top,64*Math.min(1,hold.escape/hold.required),4);
      ctx.fillStyle = "#f8bc86";
      const timeLeft = hold.age === undefined ? 1-hold.elapsed/3 : 1-hold.age/grappleTime;
      ctx.fillRect(x-32,top+6,64*Math.max(0,timeLeft),2);
    }
  }

  function frame(now) {
    const dt = previous ? Math.min(.12,(now-previous)/1000) : 0;
    previous = now;
    elapsed += dt;
    pollPads();
    if (mode === "match" && (!network || network.host)) {
      backlog += dt;
      while (backlog >= 1/30 && match.winner === null) {
        const packet = network ? network.inputs() : inputs.map((_,slot) => readInput(slot));
        if (network) packet[network.slot] = readInput(network.slot);
        step(match,packet);
        backlog -= 1/30;
      }
      if (match.winner !== null) showResult();
    } else backlog = 0;
    const effect = match.effects.at(-1);
    const noise = effect ? effect.kind + ":" + effect.x + ":" + effect.y : "";
    if (noise && lastNoise !== noise) playSound(effect.kind);
    lastNoise = noise;
    updateHud();
    render();
    requestAnimationFrame(frame);
  }

  function receive(state,resuming = false) {
    if (!network || (network.host && !resuming) || !state || state.version !== 1 || state.tick < match.tick ||
        !Number.isFinite(state.time) || !Array.isArray(state.actors) || state.actors.length !== 4 ||
        !state.actors.every((actor,slot) => actor === null ? match.actors[slot] === null :
          match.actors[slot]?.fighter === actor.fighter && actor.slot === slot &&
          [actor.x,actor.y,actor.hp,actor.power,actor.face].every(Number.isFinite)) ||
        !Array.isArray(state.items) || !Array.isArray(state.effects) || !Array.isArray(state.pins) ||
        (state.grapples !== undefined && (!Array.isArray(state.grapples) || state.grapples.length > 2 ||
          state.grapples.some(hold => !hold || !state.actors[hold.a] || !state.actors[hold.b] ||
            ![hold.age,hold.escape,hold.required].every(Number.isFinite) || hold.required <= 0)))) return;
    match = restore(state);
    if (mode === "match" && match.winner !== null) showResult();
  }

  addEventListener("keydown", event => {
    if (mode !== "match" || event.altKey || event.ctrlKey || event.metaKey || !mappedKeys.has(event.code)) return;
    if (event.target.closest?.("button,input,select,a")) return;
    event.preventDefault();
    if (pressedKeys.has(event.code)) return;
    pressedKeys.add(event.code);
    const rows = network ? [controls[0]] : controls;
    for (const [slot, control] of rows.entries()) {
      const index = control.indexOf(event.code) - 4;
      if (index >= 0) tap(network ? network.slot : slot,index);
    }
  });
  addEventListener("keyup",event => pressedKeys.delete(event.code));
  addEventListener("blur",() => { pressedKeys.clear(); touchMoves.clear(); });
  document.addEventListener("visibilitychange",() => {
    if (document.hidden) { pressedKeys.clear(); touchMoves.clear(); }
  });
  for (const button of touch.querySelectorAll("button")) {
    button.addEventListener("pointerdown",event => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      if (button.dataset.move) touchMoves.set(event.pointerId,button.dataset.move);
      else if (mode === "match") tap(network?.slot || 0,actions.indexOf(button.dataset.act));
    });
    for (const event of ["pointerup","pointercancel","lostpointercapture"])
      button.addEventListener(event,e => touchMoves.delete(e.pointerId));
  }

  audioToggle.addEventListener("click",async () => {
    const enabled = audioToggle.getAttribute("aria-pressed") === "false";
    if (enabled) {
      sound ??= new AudioContext();
      await sound.resume();
    }
    audioToggle.setAttribute("aria-pressed",String(enabled));
    audioToggle.textContent = enabled ? "Звук вкл." : "Звук выкл.";
  });
  localCount.addEventListener("change",() => { localRoster(); preview(); });
  $("start").addEventListener("click",() => start(settings()));
  $("exit").addEventListener("click",quit);
  $("resultMenu").addEventListener("click",quit);
  $("rematch").addEventListener("click",() => network ? network.rematch() : start(settings()));

  window.wrestling = { start, receive, showMenu, readInput, preferred: () => chosen[0],
    snapshot: () => match, status(message) {
      const node = $("networkStatus");
      if (node.textContent !== message) node.textContent = message;
      node.hidden = !message;
    } };
  localRoster();
  showMenu();
  requestAnimationFrame(frame);
})();
