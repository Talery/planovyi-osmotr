"use strict";

globalThis.wrestlingCore = (() => {
  const roster = [
    { id: "lenin", name: "Ленин", special: "Плановый бросок", color: "#ff7e55", facing: 1, height: 138 },
    { id: "malyshev", name: "Малышев", special: "Конфетка", color: "#6bd3ee", facing: 1, height: 136 },
    { id: "plod", name: "Плод", special: "Кубик д20", color: "#f8cf67", facing: 1, height: 139 },
    { id: "dummy", name: "Манекен", special: "Гидропресс", color: "#a5da89", facing: -1, height: 136 }
  ];
  const bounds = { left: 118, right: 982, top: 24, bottom: 244 };
  const actions = ["strike", "grab", "pin", "special"];
  const colors = roster.map(fighter => fighter.color);
  const timeLimit = 180;
  const grappleTime = 1.08;
  const runTime = .31;
  const riseTime = .26;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const gap = (a, b) => Math.hypot(a.x - b.x, (a.y - b.y) * 1.38);
  const initial = [[300,78],[800,78],[300,193],[800,193]];
  const emptyInput = () => ({ x: 0, y: 0, taps: [0,0,0,0] });

  function actor(slot, entry) {
    const [x, y] = initial[slot];
    const character = roster.find(fighter => fighter.id === entry.fighter) || roster[slot];
    return {
      slot, x, y, fighter: character.id, nickname: entry.nickname || character.name, bot: Boolean(entry.bot),
      hp: 100, power: 33, face: slot % 2 ? -1 : 1, vx: 0, vy: 0,
      down: 0, lock: 0, attack: null, out: false, pins: 0, pace: 0,
      moveX: 0, moveY: 0, runCharge: 0, running: false, gait: 0, fall: null, leaving: 0, ropeTime: 0
    };
  }

  function createMatch(entries) {
    return { version: 1, tick: 0, time: timeLimit, actors: entries.map((entry, slot) => entry ? actor(slot, entry) : null),
      pins: [], grapples: [], items: [], effects: [], word: "", wordTime: 0, winner: null, method: "" };
  }

  function restore(match) {
    match.grapples ??= [];
    for (const fighter of match.actors) {
      if (!fighter) continue;
      fighter.runCharge ??= 0;
      fighter.gait ??= 0;
      fighter.leaving ??= 0;
      fighter.ropeTime ??= 0;
    }
    return match;
  }

  function say(match, word, time = 1) {
    match.word = word;
    match.wordTime = time;
  }

  function unpin(match, pin) {
    match.pins = match.pins.filter(other => other !== pin);
    const a = match.actors[pin.a];
    const b = match.actors[pin.b];
    a.lock = .23;
    b.down = .42;
    b.lock = .18;
  }

  function grappleOf(match, slot) {
    return match.grapples.find(grapple => grapple.a === slot || grapple.b === slot);
  }

  function endGrapple(match, grapple) {
    match.grapples = match.grapples.filter(other => other !== grapple);
    const a = match.actors[grapple.a];
    const b = match.actors[grapple.b];
    a.attack = null;
    a.lock = .25;
    b.lock = .15;
    a.vx = -grapple.direction * 100;
    b.vx = grapple.direction * 125;
  }

  function hurt(match, actor, target, damage, knockdown, air = .26) {
    const pin = match.pins.find(hold => hold.a === target.slot);
    if (pin) {
      unpin(match, pin);
      say(match, "Удержание сорвано!");
    }
    const grapple = grappleOf(match,target.slot);
    if (grapple) {
      endGrapple(match,grapple);
      say(match, "Захват сорван!");
    }
    target.hp = Math.max(0, target.hp - damage);
    target.attack = null;
    target.ropeTime = 0;
    target.lock = knockdown ? .28 : .17;
    const down = Math.max(knockdown,target.hp === 0 ? 1.15 : 0);
    if (down && !target.down) {
      const direction = Math.sign(target.x - actor.x) || actor.face;
      target.fall = { age:0, air, direction };
      if (Math.abs(target.vx) < 85) target.vx = direction * 164;
    }
    target.down = Math.max(target.down,down);
    actor.power = Math.min(100, actor.power + damage * .55);
    target.power = Math.min(100, target.power + damage * .35);
    match.effects.push({ x: target.x, y: target.y, time: .28, kind: "hit" });
  }

  function nearest(match, actor, max, accepts) {
    let chosen;
    let distance = max;
    for (const target of match.actors) {
      if (!target || target === actor || target.out || !accepts(target)) continue;
      const next = gap(actor, target);
      if (next > distance) continue;
      distance = next;
      chosen = target;
    }
    return chosen;
  }

  function protectedTarget(match, actor) {
    return match.pins.some(pin => pin.b === actor.slot);
  }

  function startPin(match, actor) {
    const opponent = nearest(match, actor, 82, target => target.down > .12 &&
      (!target.fall || target.fall.age >= target.fall.air) &&
      !match.pins.some(pin => pin.a === target.slot || pin.b === target.slot));
    if (!opponent) return;
    const direction = actor.x <= opponent.x ? -1 : 1;
    actor.x = clamp(opponent.x + direction * 33, bounds.left, bounds.right);
    actor.y = clamp(opponent.y + 4, bounds.top, bounds.bottom);
    actor.face = -direction;
    actor.vx = actor.vy = 0;
    opponent.vx = opponent.vy = 0;
    match.pins.push({ a: actor.slot, b: opponent.slot, elapsed: 0, escape: 0, required: Math.ceil(7 + opponent.hp / 8) });
    say(match, "Удержание!", .68);
  }

  function startGrapple(match, actor, target) {
    const direction = actor.face;
    const middle = clamp((actor.x + target.x) / 2,bounds.left+31,bounds.right-31);
    actor.x = middle - direction * 31;
    target.x = middle + direction * 31;
    actor.y = target.y = (actor.y + target.y) / 2;
    target.face = -direction;
    actor.vx = actor.vy = target.vx = target.vy = 0;
    actor.attack = target.attack = null;
    match.grapples.push({ a:actor.slot,b:target.slot,direction,age:0,escape:0,required:target.hp > 45 ? 4 : 5 });
    say(match,"Захват!",.64);
  }

  function advanceGrapples(match,dt) {
    for (const grapple of match.grapples.slice()) {
      grapple.age += dt;
      if (grapple.escape >= grapple.required) {
        endGrapple(match,grapple);
        say(match,"Вырвался из захвата!",.9);
      } else if (grapple.age >= grappleTime) {
        const actor = match.actors[grapple.a];
        const target = match.actors[grapple.b];
        endGrapple(match,grapple);
        actor.lock = 0;
        actor.vx = 0;
        actor.attack = { type:"throw", age:0, end:.4, hit:true };
        target.vx = grapple.direction * 424;
        hurt(match,actor,target,19,1.67,.43);
        say(match,"Бросок!",.68);
      }
    }
  }

  function resolveAttack(match, actor, attack) {
    const {type, running} = attack;
    const canHit = target => !protectedTarget(match, target);
    const target = nearest(match, actor, type === "strike" ? (running ? 118 : 100) : 82,
      type === "grab" ? target => canHit(target) && !target.down &&
        !grappleOf(match,target.slot) && !match.pins.some(pin => pin.a === target.slot) : canHit);
    if (target) actor.face = Math.sign(target.x - actor.x) || actor.face;
    if (type === "strike") {
      if (target) hurt(match,actor,target,running ? 13 : 9,running || target.hp <= 66 ? 1.16 : 0);
      return;
    }
    if (type === "grab") {
      if (target) startGrapple(match,actor,target);
      return;
    }
    const spec = roster.find(fighter => fighter.id === actor.fighter);
    say(match, spec.special, .85);
    if (actor.fighter === "malyshev" || actor.fighter === "plod") {
      const victim = nearest(match, actor, 320, canHit);
      const direction = victim ? Math.sign(victim.x - actor.x) || actor.face : actor.face;
      const end = victim || { x: actor.x + actor.face * 207, y: actor.y };
      match.items.push({ owner: actor.slot, kind: actor.fighter === "plod" ? "die" : "candy",
        x: actor.x + direction * 32, y: actor.y, endX: clamp(end.x, bounds.left, bounds.right), endY: end.y,
        roll: 1 + Math.floor(Math.random() * 20), age: 0, spent: false });
      return;
    }
    const targets = actor.fighter === "dummy" ? match.actors.filter(other =>
      other && other !== actor && !other.out && canHit(other) && gap(actor, other) <= 112) : target ? [target] : [];
    for (const other of targets) {
      other.vx = (Math.sign(other.x - actor.x) || actor.face) * 280;
      hurt(match, actor, other, 28, 2);
    }
  }

  function botInput(match, actor) {
    const input = emptyInput();
    const grapple = grappleOf(match,actor.slot);
    if (grapple) {
      const interval = actor.hp > 45 ? 8 : 12;
      if (grapple.b === actor.slot && grapple.age > .10 && (match.tick + actor.slot) % interval === 0) input.taps[0] = 1;
      return input;
    }
    const held = match.pins.find(pin => pin.b === actor.slot);
    if (held) {
      if (match.tick % (actor.hp > 48 ? 6 : 12) === 0) input.taps[0] = 1;
      return input;
    }
    const target = nearest(match, actor, Infinity, other => !protectedTarget(match, other));
    if (!target) return input;
    const distance = gap(actor, target);
    input.x = distance > 68 ? Math.sign(target.x - actor.x) : 0;
    input.y = Math.abs(target.y - actor.y) > 20 ? Math.sign(target.y - actor.y) : 0;
    if (target.down > .20 && distance < 75 && target.hp <= 56) input.taps[2] = 1;
    else if (match.tick % 11 === actor.slot * 2 && !actor.attack && !actor.lock) {
      const ranged = actor.fighter === "plod" || actor.fighter === "malyshev";
      if (actor.power >= 65 && distance < (ranged ? 235 : 84)) input.taps[3] = 1;
      else if (distance < 87) input.taps[!target.down && distance < 75 && Math.random() > .48 ? 1 : 0] = 1;
    }
    return input;
  }

  function moveActor(match, actor, input, dt) {
    if (actor.out) {
      actor.leaving += dt;
      return;
    }
    actor.lock = Math.max(0, actor.lock - dt);
    actor.ropeTime = Math.max(0, actor.ropeTime - dt);
    actor.power = Math.min(100, actor.power + dt * 1.8);
    const grapple = grappleOf(match,actor.slot);
    if (grapple) {
      actor.pace = 0;
      actor.runCharge = 0;
      actor.running = false;
      actor.ropeTime = 0;
      if (grapple.b === actor.slot) grapple.escape += input.taps[0];
      return;
    }
    const held = match.pins.find(pin => pin.b === actor.slot);
    if (held) {
      held.escape += input.taps[0] + input.taps[1] + input.taps[2] + input.taps[3];
      return;
    }
    if (match.pins.some(pin => pin.a === actor.slot)) return;
    const wasDown = actor.down > 0;
    actor.down = Math.max(0,actor.down - dt);
    if (actor.fall) {
      const { age, air } = actor.fall;
      actor.fall.age += dt;
      if (age < air && actor.fall.age >= air) {
        match.effects.push({ x:actor.x,y:actor.y,time:.32,kind:"slam" });
      }
      if (!actor.down) actor.fall = null;
    }
    actor.x = clamp(actor.x + actor.vx * dt, bounds.left, bounds.right);
    actor.y = clamp(actor.y + actor.vy * dt, bounds.top, bounds.bottom);
    if (Math.abs(actor.vx) > 140 && (actor.x === bounds.left || actor.x === bounds.right)) {
      actor.vx *= -.44;
      actor.down = Math.max(actor.down, .7);
      match.effects.push({ x: actor.x, y: actor.y, time: .28, kind: "rope" });
    }
    actor.vx *= Math.pow(.025, dt);
    actor.vy *= Math.pow(.025, dt);
    actor.pace = 0;
    if (wasDown || actor.down || actor.lock) {
      actor.runCharge = 0;
      actor.running = false;
      actor.ropeTime = 0;
      return;
    }
    if (actor.attack) {
      const attack = actor.attack;
      attack.age += dt;
      if (attack.running && attack.age < attack.contact) {
        actor.x = clamp(actor.x + actor.moveX * 168 * dt,bounds.left,bounds.right);
        actor.y = clamp(actor.y + actor.moveY * 105 * dt,bounds.top,bounds.bottom);
      }
      if (!attack.hit && attack.age >= attack.contact) {
        attack.hit = true;
        resolveAttack(match,actor,attack);
      }
      if (actor.attack === attack && attack.age >= attack.end) actor.attack = null;
      return;
    }
    const [strike, grab, pin, special] = input.taps;
    const wasRunning = actor.running;
    actor.running = false;
    if (special && actor.power >= 65) {
      actor.power -= 65;
      actor.attack = { type: "special", age: 0, contact: .21, end: .55, hit: false };
    } else if (pin) startPin(match, actor);
    else if (grab) actor.attack = { type: "grab", age: 0, contact: .23, end: .53, hit: false };
    else if (strike) actor.attack = { type: "strike", age: 0, contact: .11, end: wasRunning ? .39 : .32, hit: false, running:wasRunning };
    else {
      const dx = actor.ropeTime ? actor.face : input.x;
      const continuing = dx * actor.moveX + input.y * actor.moveY > 0;
      const moving = Boolean(dx || input.y);
      actor.runCharge = moving ? Math.min(.56,(continuing ? actor.runCharge : 0) + dt) : 0;
      actor.moveX = dx;
      actor.moveY = input.y;
      const speed = (196 + 154 * clamp((actor.runCharge - .18) / .32,0,1)) / (dx && input.y ? Math.SQRT2 : 1);
      const x = actor.x;
      const y = actor.y;
      actor.x = clamp(actor.x + dx * speed * dt, bounds.left, bounds.right);
      actor.y = clamp(actor.y + input.y * speed * .67 * dt, bounds.top, bounds.bottom);
      if (dx) actor.face = Math.sign(dx);
      if (!actor.ropeTime && actor.runCharge >= runTime &&
          (dx < 0 && actor.x === bounds.left || dx > 0 && actor.x === bounds.right)) {
        match.effects.push({ x:actor.x, y:actor.y, time:.32, kind:"rope" });
        actor.ropeTime = .34;
        actor.face = actor.moveX = -Math.sign(dx);
        actor.x += actor.face * 3;
      }
      if (actor.x !== x || actor.y !== y) {
        actor.pace = 1;
        actor.running = actor.runCharge >= runTime;
        actor.gait += dt * (actor.running ? 3.85 : 2.35);
      }
      if (!moving || !actor.pace) actor.runCharge = 0;
      return;
    }
    actor.runCharge = 0;
    actor.ropeTime = 0;
  }

  function separate(match) {
    const locked = new Set([...match.pins,...match.grapples].flatMap(hold => [hold.a,hold.b]));
    for (const a of match.actors) {
      if (!a || a.out || a.down || locked.has(a.slot)) continue;
      for (const b of match.actors.slice(a.slot + 1)) {
        if (!b || b.out || b.down || locked.has(b.slot) || gap(a, b) > 39) continue;
        const direction = a.x <= b.x ? -1 : 1;
        a.x = clamp(a.x + direction * 8, bounds.left, bounds.right);
        b.x = clamp(b.x - direction * 8, bounds.left, bounds.right);
      }
    }
  }

  function advanceItems(match, dt) {
    match.items = match.items.filter(item => {
      item.age += dt;
      if (item.age >= 1.38) return false;
      if (item.age < .45 || item.spent) return true;
      const owner = match.actors[item.owner];
      const victim = nearest(match, { x: item.endX, y: item.endY }, 49, target =>
        target !== owner && !protectedTarget(match, target));
      if (victim) {
        hurt(match, owner, victim, item.kind === "die" ? item.roll : 20, 1.35);
        if (item.kind === "die") say(match, "Д20 · " + item.roll, .7);
        item.spent = true;
      }
      return true;
    });
  }

  function advancePins(match, dt) {
    for (const pin of match.pins.slice()) {
      const before = Math.floor(pin.elapsed);
      pin.elapsed += dt;
      const a = match.actors[pin.a];
      const b = match.actors[pin.b];
      if (pin.escape >= pin.required) {
        unpin(match, pin);
        say(match, "Вырвался!", .67);
      } else if (pin.elapsed >= 3) {
        unpin(match, pin);
        b.out = true;
        b.vx = b.vy = 0;
        a.pins++;
        say(match, "Три! " + b.nickname + " выбывает", 1.17);
      } else if (Math.floor(pin.elapsed) > before) say(match, Math.floor(pin.elapsed) === 1 ? "Раз!" : "Два!", .76);
    }
  }

  function step(match, inputs, dt = 1 / 30) {
    if (match.winner !== null) return match;
    match.tick++;
    match.time = Math.max(0, match.time - dt);
    match.wordTime = Math.max(0, match.wordTime - dt);
    for (const effect of match.effects) effect.time -= dt;
    match.effects = match.effects.filter(effect => effect.time > 0);
    for (const actor of match.actors) {
      if (!actor) continue;
      moveActor(match, actor, actor.bot ? botInput(match, actor) : inputs[actor.slot] || emptyInput(), dt);
    }
    separate(match);
    advanceItems(match, dt);
    advanceGrapples(match,dt);
    advancePins(match, dt);
    const survivors = match.actors.filter(actor => actor && !actor.out);
    if (survivors.length === 1 || !match.time) {
      survivors.sort((a,b) => b.hp - a.hp || b.pins - a.pins || b.power - a.power);
      const tied = survivors.length > 1 && survivors[0].hp === survivors[1].hp && survivors[0].pins === survivors[1].pins;
      match.winner = tied ? -1 : survivors[0].slot;
      match.method = survivors.length === 1 ? "ПОБЕДА УДЕРЖАНИЕМ" : tied ? "ВРЕМЯ ВЫШЛО" : "ПОБЕДА ПО ЗДОРОВЬЮ";
    }
    return match;
  }

  return { roster, colors, bounds, actions, grappleTime, riseTime, emptyInput, createMatch, restore, step };
})();
