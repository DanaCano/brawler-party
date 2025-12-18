const socket = io();

// ===== Audio (original, included in /public/assets/audio)  =====
const sounds = {
  music: new Audio("/assets/audio/music.mp3"),
  hit: new Audio("/assets/audio/hit.mp3"),
  win: new Audio("/assets/audio/win.wav"),
  join: new Audio("/assets/audio/join.wav"),
};

sounds.music.loop = true;
sounds.music.volume = 0.35;
sounds.hit.volume = 0.55;
sounds.win.volume = 0.60;
sounds.join.volume = 0.40;

let audioEnabled = true;
function setAudioEnabled(on){
  audioEnabled = on;
  const btn = document.getElementById("btn-audio");
  if(btn){
    btn.classList.toggle("isMuted", !on);
    btn.textContent = on ? "🔊 Audio" : "🔇 Mute";
  }
  if(!on){
    sounds.music.pause();
    sounds.music.currentTime = 0;
  }
}
function safePlay(a){
  if(!audioEnabled) return;
  try { a.currentTime = 0; a.play().catch(()=>{}); } catch {}
}

// ===== Volume (slider) =====
const volEl = document.getElementById("vol");
function applyVolume(scale){
  const s = Math.max(0, Math.min(1, scale));
  // base volume * scale
  sounds.music.volume = 0.35 * s;
  sounds.hit.volume   = 0.55 * s;
  sounds.win.volume   = 0.60 * s;
  sounds.join.volume  = 0.40 * s;
}
if (volEl) {
  applyVolume((Number(volEl.value) || 35) / 100);
  volEl.addEventListener("input", () => applyVolume(Number(volEl.value) / 100));
} else {
  applyVolume(0.35); // fallback
}



const $ = (s) => document.querySelector(s);

const inputRoom = $("#room"),
  inputName = $("#name"),
  inputColor = $("#color"),
  inputHat = $("#hat");

const playersDiv = $("#players"),
  roomLabel = $("#roomLabel"),
  scoreboardDiv = $("#scoreboard");

const btnJoin = $("#btn-join"),
  btnStart = $("#btn-start"),
  btnRestart = $("#btn-restart");

const btnAudio = document.getElementById("btn-audio");
btnAudio?.addEventListener("click", () => setAudioEnabled(!audioEnabled));
setAudioEnabled(true);


let meId = null,
  hostId = null,
  state = "lobby";

btnJoin.addEventListener("click", () => {
  safePlay(sounds.join);

  const room = (inputRoom.value || "TEAM").toUpperCase();
  const name = inputName.value || "Jugador";
  const color = inputColor.value || "#3b82f6";
  const hat = inputHat.value || "🎩";
  socket.emit("room:join", { roomCode: room, name, color, hat });
  roomLabel.textContent = room;
});

btnStart?.addEventListener("click", () => socket.emit("host:start"));
btnRestart?.addEventListener("click", () => socket.emit("host:restart"));

socket.on("connect", () => {
  meId = socket.id;
});

socket.on("error:msg", (m) => alert(m));

socket.on("room:update", (data) => {
  state = data.state;
  hostId = data.hostId;
  const isHost = hostId === meId;

  // music only during the game
  if (data.state === "playing") {
    if (audioEnabled && sounds.music.paused) sounds.music.play().catch(()=>{});
  } else {
    sounds.music.pause();
    sounds.music.currentTime = 0;
  }

  $("#join").classList.add("hidden");
  $("#lobby").classList.toggle("hidden", data.state !== "lobby");
  $("#game").classList.toggle("hidden", data.state !== "playing");
  $("#results").classList.toggle("hidden", data.state !== "results");

  $("#hostControls")?.classList.toggle("hidden", !isHost);
  $("#hostControls2")?.classList.toggle("hidden", !isHost);

  playersDiv.innerHTML = "";
  data.players.forEach((p) => {
    const el = document.createElement("div");
    el.className = "player";
    el.innerHTML = `
      <div class="badge">
        <span class="avatar" style="background:${p.color}">${p.hat}</span>
        <strong>${p.name}</strong> ${p.id === hostId ? "👑" : ""}
      </div>
      <div>HP: ${p.hp} • KOs: ${p.score}</div>
    `;
    playersDiv.appendChild(el);
  });

  scoreboardDiv.innerHTML = data.players
    .slice()
    .sort((a, b) => b.score - a.score)
    .map((p) => `<div>🏅 <strong>${p.name}</strong> — ${p.score} KOs</div>`)
    .join("");
});

// ===== Canvas =====
const cv = document.getElementById("cv");
const ctx = cv.getContext("2d");
let snapshot = { players: [], attacks: [] };
let hitFlash = 0; // 0..1

// ===== Winner FX (professional celebration, geometric) =====
let winnerFX = { active: false, t: 0, name: "", parts: [] };

function startWinnerFX(name) {
  winnerFX.active = true;
  winnerFX.t = 0;
  winnerFX.name = name || "";
  winnerFX.parts = [];

  for (let i = 0; i < 140; i++) {
    winnerFX.parts.push({
      x: Math.random() * cv.width,
      y: -20 - Math.random() * cv.height * 0.6,
      vx: (Math.random() - 0.5) * 1.5,
      vy: 1.5 + Math.random() * 2.5,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.15,
      s: 3 + Math.random() * 6,
      kind: Math.random() < 0.5 ? "rect" : "tri"
    });
  }
}


// entrance
const keys = { up: false, down: false, left: false, right: false };

window.addEventListener("keydown", (e) => {
  if (state !== "playing") return;

  if (["KeyW", "ArrowUp"].includes(e.code)) keys.up = true;
  if (["KeyS", "ArrowDown"].includes(e.code)) keys.down = true;
  if (["KeyA", "ArrowLeft"].includes(e.code)) keys.left = true;
  if (["KeyD", "ArrowRight"].includes(e.code)) keys.right = true;

  if (e.code === "Space") {
    safePlay(sounds.hit);
    socket.emit("player:attack");
  }
  socket.emit("player:keys", keys);
});

window.addEventListener("keyup", (e) => {
  if (["KeyW", "ArrowUp"].includes(e.code)) keys.up = false;
  if (["KeyS", "ArrowDown"].includes(e.code)) keys.down = false;
  if (["KeyA", "ArrowLeft"].includes(e.code)) keys.left = false;
  if (["KeyD", "ArrowRight"].includes(e.code)) keys.right = false;
  socket.emit("player:keys", keys);
});

socket.on("game:snapshot", (snap) => {
  // if there have been recent attacks, small flash (visual feedback)
  const had = (snapshot.attacks?.length || 0);
  const now = (snap.attacks?.length || 0);
  if (had > 0 && now === 0) hitFlash = 0.25;
  snapshot = snap;
});

socket.on("game:champion", ({ name }) => {
  sounds.music.pause();
  sounds.music.currentTime = 0;
  safePlay(sounds.win);

  state = "results";
  $("#results").classList.remove("hidden");
  $("#game").classList.add("hidden");
  scoreboardDiv.insertAdjacentHTML(
    "afterbegin",
    `<div style="margin-bottom:8px;">🏆 Campeón: <strong>${name}</strong></div>`
  );
});

function draw() {
  ctx.clearRect(0, 0, cv.width, cv.height);

  // background
  ctx.fillStyle = "#0a0e20";
  ctx.fillRect(0, 0, cv.width, cv.height);

  // grill
  ctx.globalAlpha = 0.2;
  ctx.strokeStyle = "#334";
  for (let x = 0; x < cv.width; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, cv.height);
    ctx.stroke();
  }
  for (let y = 0; y < cv.height; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(cv.width, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // flash overlay
  if (hitFlash > 0) {
    ctx.fillStyle = `rgba(255,255,255,${hitFlash})`;
    ctx.fillRect(0,0,cv.width,cv.height);
    hitFlash = Math.max(0, hitFlash - 0.015);
  }

  // attacks
  snapshot.attacks.forEach((a) => {
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(a.x, a.y, a.w, a.h);
    ctx.globalAlpha = 1;
  });

  // players (squares)
  snapshot.players.forEach((p) => {
    ctx.lineWidth = 2;

    // body
    ctx.fillStyle = "#1f2937";
    ctx.strokeStyle = "#222";
    ctx.fillRect(p.x, p.y, 36, 36);
    ctx.strokeRect(p.x, p.y, 36, 36);

    // HP
    const hpw = Math.max(0, (p.hp / 100) * 36);
    ctx.fillStyle = "#10b981";
    ctx.fillRect(p.x, p.y - 8, hpw, 6);
    ctx.strokeStyle = "#111";
    ctx.strokeRect(p.x, p.y - 8, 36, 6);

    // eyes/mouth
    ctx.fillStyle = "#e5e7eb";
    ctx.fillRect(p.x + 10, p.y + 10, 4, 4);
    ctx.fillRect(p.x + 22, p.y + 10, 4, 4);
    ctx.fillRect(p.x + 12, p.y + 22, 12, 2);
  });

  // ===== Winner FX =====
  if (winnerFX.active) {
    winnerFX.t += 1;

    // geometric particles
    ctx.save();
    ctx.globalAlpha = 0.95;
    const colors = ["#ef4444", "#3b82f6", "#10b981", "#f59e0b", "#b8c1ec"];
    for (const p of winnerFX.parts) {
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;

      if (p.y > cv.height + 30) {
        p.y = -20;
        p.x = Math.random() * cv.width;
      }

      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = colors[(Math.random() * colors.length) | 0];

      if (p.kind === "rect") {
        ctx.fillRect(-p.s / 2, -p.s / 2, p.s, p.s * 0.7);
      } else {
        ctx.beginPath();
        ctx.moveTo(0, -p.s / 2);
        ctx.lineTo(p.s / 2, p.s / 2);
        ctx.lineTo(-p.s / 2, p.s / 2);
        ctx.closePath();
        ctx.fill();
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    ctx.restore();

    // overlay + poster WINNER
    const pulse = 1 + Math.sin(winnerFX.t * 0.12) * 0.03;
    const fade = Math.min(1, winnerFX.t / 30);

    ctx.save();
    ctx.globalAlpha = 0.75 * fade;
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(cv.width / 2, cv.height / 2);
    ctx.scale(pulse, pulse);

    ctx.textAlign = "center";
    ctx.fillStyle = "#f2f5ff";
    ctx.font = "800 52px system-ui, -apple-system, Segoe UI, Roboto, Arial";
    ctx.fillText("WINNER", 0, -18);

    ctx.globalAlpha = 0.95 * fade * (0.7 + 0.3 * Math.sin(winnerFX.t * 0.25));
    ctx.fillStyle = "#b8c1ec";
    ctx.font = "700 26px system-ui, -apple-system, Segoe UI, Roboto, Arial";
    ctx.fillText(winnerFX.name, 0, 22);

    ctx.restore();
  }

  requestAnimationFrame(draw);
}

requestAnimationFrame(draw);
