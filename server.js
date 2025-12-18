const express = require("express");
const path = require("path");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 4;
const ARENA_W = 900, ARENA_H = 520;
const TICK_MS = 33; // ~30 FPS
const WINS_TO_TAKE_GAME = 3;

// ===== QUICK SETUP (customization) =====
const LOCK_NAMES = true;
const PRESET_NAMES = ["Pedro", "Alexis", "Victor", "Quentin"];

app.use(express.static(path.join(__dirname, "public")));

// rooms[code] = { players:{id:{...}}, hostId, state, round, attacks:[] }
const rooms = {};

function getRoom(code) {
  if (!rooms[code]) rooms[code] = { players: {}, hostId: null, state: "lobby", round: 0, attacks: [] };
  return rooms[code];
}
function playerCount(room) {
  return Object.keys(room.players).length;
}

function broadcastRoom(code) {
  const r = rooms[code];
  if (!r) return;
  io.to(code).emit("room:update", {
    state: r.state,
    round: r.round,
    hostId: r.hostId,
    players: Object.entries(r.players).map(([id, p]) => ({
      id,
      name: p.name,
      color: p.color,
      hat: p.hat,
      hp: p.hp,
      score: p.score,
      x: p.x,
      y: p.y,
      facing: p.facing,
    })),
  });
}

function spawnPos(index) {
  const pads = [
    [100, 100],
    [ARENA_W - 140, 100],
    [100, ARENA_H - 140],
    [ARENA_W - 140, ARENA_H - 140],
  ];
  return pads[index % pads.length];
}

function rectsOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

io.on("connection", (socket) => {
  socket.on("room:join", ({ roomCode, name, color, hat }) => {
    const code = (roomCode || "TEAM").toUpperCase().slice(0, 12);
    const room = getRoom(code);

    if (room.state !== "lobby") {
      socket.emit("error:msg", "La partida ya empezó.");
      return;
    }
    if (playerCount(room) >= MAX_PLAYERS) {
      socket.emit("error:msg", "Sala llena (máx. 4).");
      return;
    }

    socket.join(code);
    const idx = playerCount(room);
    const [sx, sy] = spawnPos(idx);

    let finalName = (name || "Jugador").trim().slice(0, 16);
    if (LOCK_NAMES) finalName = PRESET_NAMES[idx] || finalName;

    room.players[socket.id] = {
      name: finalName,
      color: color || ["#3b82f6", "#10b981", "#f59e0b", "#ef4444"][idx % 4],
      hat: hat || ["🎩", "🧢", "👑", "🎧"][idx % 4],
      x: sx,
      y: sy,
      w: 36,
      h: 36,
      speed: 4,
      vx: 0,
      vy: 0,
      facing: 1, // 1 right, -1 left
      hp: 100,
      score: 0,
      keys: { up: false, down: false, left: false, right: false },
      attackCd: 0,
    };

    if (!room.hostId) room.hostId = socket.id;
    socket.data.roomCode = code;
    broadcastRoom(code);
  });

  socket.on("host:start", () => {
    const code = socket.data.roomCode;
    if (!code) return;
    const room = rooms[code];
    if (!room || socket.id !== room.hostId) return;

    if (playerCount(room) < 2) {
      io.to(socket.id).emit("error:msg", "Mínimo 2 jugadores.");
      return;
    }
    room.state = "playing";
    room.round = 1;

    for (const p of Object.values(room.players)) {
      p.hp = 100;
      p.score = 0;
      p.attackCd = 0;
    }
    broadcastRoom(code);
  });

  socket.on("host:restart", () => {
    const code = socket.data.roomCode;
    if (!code) return;
    const room = rooms[code];
    if (!room || socket.id !== room.hostId) return;

    room.state = "lobby";
    room.round = 0;

    const ids = Object.keys(room.players);
    ids.forEach((pid, i) => {
      const p = room.players[pid];
      const [sx, sy] = spawnPos(i);
      p.x = sx;
      p.y = sy;
      p.hp = 100;
      p.score = 0;
      p.attackCd = 0;
      p.keys = { up: false, down: false, left: false, right: false };
    });

    broadcastRoom(code);
  });

  socket.on("player:keys", (keys) => {
    const code = socket.data.roomCode;
    if (!code) return;
    const room = rooms[code];
    const p = room?.players?.[socket.id];
    if (!p || room.state !== "playing") return;
    p.keys = keys;
  });

  socket.on("player:attack", () => {
    const code = socket.data.roomCode;
    if (!code) return;
    const room = rooms[code];
    const p = room?.players?.[socket.id];
    if (!p || room.state !== "playing") return;
    if (p.attackCd > 0) return;

    const range = 30;
    const hb = {
      x: p.x + (p.facing > 0 ? p.w : -range),
      y: p.y,
      w: range,
      h: p.h,
      owner: socket.id,
      ttl: 120,
    };
    room.attacks.push(hb);
    p.attackCd = 400;
  });

  socket.on("disconnect", () => {
    const code = socket.data.roomCode;
    if (!code) return;
    const room = rooms[code];
    if (!room) return;

    delete room.players[socket.id];
    if (socket.id === room.hostId) room.hostId = Object.keys(room.players)[0] || null;

    if (playerCount(room) === 0) delete rooms[code];
    else broadcastRoom(code);
  });
});

// ===== Game loop =====
setInterval(() => {
  for (const [code, room] of Object.entries(rooms)) {
    if (room.state !== "playing") continue;

    // move players
    for (const p of Object.values(room.players)) {
      const { left, right, up, down } = p.keys;
      p.vx = (right ? 1 : 0) - (left ? 1 : 0);
      p.vy = (down ? 1 : 0) - (up ? 1 : 0);

      if (p.vx !== 0 || p.vy !== 0) p.facing = p.vx >= 0 ? 1 : -1;

      p.x = Math.max(0, Math.min(ARENA_W - p.w, p.x + p.vx * p.speed));
      p.y = Math.max(0, Math.min(ARENA_H - p.h, p.y + p.vy * p.speed));

      if (p.attackCd > 0) p.attackCd -= TICK_MS;
    }

    // process attacks
    for (const hb of room.attacks) hb.ttl -= TICK_MS;
    room.attacks = room.attacks.filter((a) => a.ttl > 0);

    for (const hb of room.attacks) {
      for (const [id, pl] of Object.entries(room.players)) {
        if (id === hb.owner || pl.hp <= 0) continue;

        if (
          rectsOverlap(
            { x: hb.x, y: hb.y, w: hb.w, h: hb.h },
            { x: pl.x, y: pl.y, w: pl.w, h: pl.h }
          )
        ) {
          pl.hp -= 25;
          hb.ttl = 0;

          if (pl.hp <= 0) {
            const atk = room.players[hb.owner];
            if (atk) atk.score += 1;

            // respawn victim (position according to order in room)
            const victimIndex = Object.keys(room.players).indexOf(id);
            const [sx, sy] = spawnPos(victimIndex >= 0 ? victimIndex : 0);
            pl.x = sx;
            pl.y = sy;
            pl.hp = 100;

            // check champion
            const champ = Object.entries(room.players).find(([_, pp]) => pp.score >= WINS_TO_TAKE_GAME);
            if (champ) {
              room.state = "results";
              io.to(code).emit("game:champion", { id: champ[0], name: champ[1].name });
            }
          }
        }
      }
    }

    // lightweight snapshot
    io.to(code).emit("game:snapshot", {
      players: Object.entries(room.players).map(([id, p]) => ({
        id,
        x: p.x,
        y: p.y,
        hp: p.hp,
        score: p.score,
        facing: p.facing,
        attackCd: Math.max(0, p.attackCd),
        name: p.name,
        color: p.color,
        hat: p.hat,
      })),
      attacks: room.attacks.map((a) => ({ x: a.x, y: a.y, w: a.w, h: a.h, ttl: a.ttl })),
    });
  }
}, TICK_MS);

server.listen(PORT, () => console.log(`Brawler Party en http://localhost:${PORT}`));
