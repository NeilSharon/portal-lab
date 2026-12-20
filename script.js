const CHANNEL_NAME = "portaltab-sync";
const HEARTBEAT_INTERVAL_MS = 300;
const PEER_TIMEOUT_MS = 1400; // Reverts edge to solid wall within ~1.4s
const BALL_RADIUS = 18;
const MAX_SPEED = 1400; // px/s

// DOM Elements
const canvas = document.getElementById("scene");
const ctx = canvas.getContext("2d");
const portalLeftEl = document.getElementById("portal-left");
const portalRightEl = document.getElementById("portal-right");
const windowIdEl = document.getElementById("window-id");
const peerStatusEl = document.getElementById("peer-status");
const portalSideEl = document.getElementById("portal-side");
const btnSpawn = document.getElementById("btn-spawn");

// Window identity
const myId = crypto.randomUUID
  ? crypto.randomUUID().slice(0, 8)
  : Math.random().toString(36).slice(2, 10);
windowIdEl.textContent = myId;

// BroadcastChannel
const channel = new BroadcastChannel(CHANNEL_NAME);

// Peer tracking (supports 2-window side-by-side cleanly)
const peers = new Map(); // id -> bounds + timestamp
let activePortalSide = null; // "left" | "right" | null
let activePeerId = null;

// Ball state (null when ball is currently in the peer window)
let ball = {
  x: 0,
  y: 0,
  vx: 360,
  vy: 220,
  radius: BALL_RADIUS,
  color: "#facc15",
};

// Flick / drag state
let isDragging = false;
let dragStart = null;
let dragCurrent = null;

// Animation loop state
let lastTime = performance.now();
let rafId = null;
let heartbeatId = null;

// --- Canvas Sizing ---
function resizeCanvas() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  broadcastHeartbeat();
}

// --- Screen-space Bounds ---
function getWindowBounds(id) {
  const chromeOffsetY = window.outerHeight - window.innerHeight;
  return {
    id,
    x: window.screenX,
    y: window.screenY + chromeOffsetY,
    width: window.innerWidth,
    height: window.innerHeight,
    timestamp: Date.now(),
  };
}

function broadcastHeartbeat() {
  channel.postMessage({
    type: "HEARTBEAT",
    bounds: getWindowBounds(myId),
  });
}

// --- Peer & Portal Edge Detection ---
function updatePortalState() {
  const now = Date.now();
  for (const [id, info] of peers.entries()) {
    if (now - info.timestamp > PEER_TIMEOUT_MS) {
      peers.delete(id);
    }
  }

  activePortalSide = null;
  activePeerId = null;

  if (peers.size > 0) {
    const myBounds = getWindowBounds(myId);
    const myCenterX = myBounds.x + myBounds.width / 2;

    // Pick closest peer horizontally
    let closestPeer = null;
    let minDx = Infinity;
    for (const peer of peers.values()) {
      const peerCenterX = peer.x + peer.width / 2;
      const dx = Math.abs(peerCenterX - myCenterX);
      if (dx < minDx) {
        minDx = dx;
        closestPeer = peer;
      }
    }

    if (closestPeer) {
      activePeerId = closestPeer.id;
      const peerCenterX = closestPeer.x + closestPeer.width / 2;
      activePortalSide = peerCenterX >= myCenterX ? "right" : "left";
    }
  }

  // Update visual portal glow & HUD
  portalLeftEl.classList.toggle("active", activePortalSide === "left");
  portalRightEl.classList.toggle("active", activePortalSide === "right");

  if (activePeerId) {
    peerStatusEl.textContent = `Connected (${activePeerId})`;
    peerStatusEl.className = "status-connected";
    portalSideEl.textContent = activePortalSide.toUpperCase();
  } else {
    peerStatusEl.textContent = "Waiting for peer...";
    peerStatusEl.className = "status-solo";
    portalSideEl.textContent = "None (Solid Walls)";
  }
}

// --- Handoff & Incoming Ball ---
function handoffBallToPeer(exitSide) {
  if (!activePeerId || !ball) return;

  const myBounds = getWindowBounds(myId);
  const screenY = myBounds.y + ball.y; // Shared desktop Y coordinate

  channel.postMessage({
    type: "BALL_HANDOFF",
    fromId: myId,
    toId: activePeerId,
    entrySide: exitSide === "right" ? "left" : "right",
    screenY,
    vx: ball.vx,
    vy: ball.vy,
    radius: ball.radius,
    color: ball.color,
  });

  // Immediately clear local ball so subsequent frames cannot send duplicates
  ball = null;
}

function receiveBallFromPeer(msg) {
  const myBounds = getWindowBounds(myId);
  // Convert shared desktop Y into this window's local viewport Y
  let localY = msg.screenY - myBounds.y;
  // Clamp inside viewport so it never spawns off-screen if windows differ in height
  localY = Math.max(msg.radius, Math.min(canvas.height - msg.radius, localY));

  const spawnX =
    msg.entrySide === "left"
      ? msg.radius + 4
      : canvas.width - msg.radius - 4;

  ball = {
    x: spawnX,
    y: localY,
    vx: msg.vx,
    vy: msg.vy,
    radius: msg.radius,
    color: msg.color || "#facc15",
  };
}

function spawnBall() {
  ball = {
    x: canvas.width / 2,
    y: canvas.height / 2,
    vx: (Math.random() > 0.5 ? 1 : -1) * (280 + Math.random() * 180),
    vy: (Math.random() > 0.5 ? 1 : -1) * (160 + Math.random() * 180),
    radius: BALL_RADIUS,
    color: "#facc15",
  };
  // Tell peer to clear its ball so only one ball exists across both windows
  channel.postMessage({ type: "CLEAR_BALL", fromId: myId });
}

// --- Physics Step ---
function updatePhysics(dt) {
  if (!ball || isDragging) return;

  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;

  // Top & bottom walls (always solid)
  if (ball.y - ball.radius < 0) {
    ball.y = ball.radius;
    ball.vy = Math.abs(ball.vy);
  } else if (ball.y + ball.radius > canvas.height) {
    ball.y = canvas.height - ball.radius;
    ball.vy = -Math.abs(ball.vy);
  }

  // Left edge: portal handoff OR solid wall
  if (ball.x - ball.radius < 0) {
    if (activePortalSide === "left" && ball.vx < 0) {
      handoffBallToPeer("left");
      return;
    }
    ball.x = ball.radius;
    ball.vx = Math.abs(ball.vx);
  }

  // Right edge: portal handoff OR solid wall
  if (ball.x + ball.radius > canvas.width) {
    if (activePortalSide === "right" && ball.vx > 0) {
      handoffBallToPeer("right");
      return;
    }
    ball.x = canvas.width - ball.radius;
    ball.vx = -Math.abs(ball.vx);
  }
}

// --- Rendering ---
function render() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Subtle background grid
  ctx.strokeStyle = "rgba(42, 47, 58, 0.35)";
  ctx.lineWidth = 1;
  const step = 40;
  for (let x = 0; x < canvas.width; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, canvas.height);
    ctx.stroke();
  }
  for (let y = 0; y < canvas.height; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }

  // Draw drag/flick aim vector
  if (isDragging && dragStart && dragCurrent) {
    ctx.save();
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(dragStart.x, dragStart.y);
    ctx.lineTo(dragCurrent.x, dragCurrent.y);
    ctx.stroke();
    ctx.restore();
  }

  // Draw ball
  if (ball) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, ball.radius, 0, Math.PI * 2);
    ctx.fillStyle = ball.color;
    ctx.shadowColor = ball.color;
    ctx.shadowBlur = 18;
    ctx.fill();
    ctx.restore();
  }
}

function loop(now) {
  const dt = Math.min(0.05, (now - lastTime) / 1000); // Clamp dt to prevent huge jumps
  lastTime = now;

  updatePortalState();
  updatePhysics(dt);
  render();

  rafId = requestAnimationFrame(loop);
}

// --- BroadcastChannel Messages ---
channel.onmessage = (e) => {
  const msg = e.data;
  if (!msg || !msg.type) return;

  if (msg.type === "HEARTBEAT" && msg.bounds && msg.bounds.id !== myId) {
    peers.set(msg.bounds.id, msg.bounds);
  } else if (msg.type === "PEER_LEAVE" && msg.id !== myId) {
    peers.delete(msg.id);
    updatePortalState();
  } else if (msg.type === "BALL_HANDOFF" && msg.toId === myId) {
    receiveBallFromPeer(msg);
  } else if (msg.type === "CLEAR_BALL" && msg.fromId !== myId) {
    ball = null;
  }
};

// --- Click-and-Flick Controls ---
canvas.addEventListener("pointerdown", (e) => {
  isDragging = true;
  dragStart = { x: e.clientX, y: e.clientY };
  dragCurrent = { x: e.clientX, y: e.clientY };
  // Spawn ball at drag origin if this window doesn't currently own it
  if (!ball) {
    ball = {
      x: e.clientX,
      y: e.clientY,
      vx: 0,
      vy: 0,
      radius: BALL_RADIUS,
      color: "#facc15",
    };
    channel.postMessage({ type: "CLEAR_BALL", fromId: myId });
  } else {
    ball.x = e.clientX;
    ball.y = e.clientY;
    ball.vx = 0;
    ball.vy = 0;
  }
});

canvas.addEventListener("pointermove", (e) => {
  if (!isDragging) return;
  dragCurrent = { x: e.clientX, y: e.clientY };
});

window.addEventListener("pointerup", () => {
  if (!isDragging || !dragStart || !dragCurrent) return;
  isDragging = false;

  const dx = dragCurrent.x - dragStart.x;
  const dy = dragCurrent.y - dragStart.y;
  const scale = 4.2;

  let vx = dx * scale;
  let vy = dy * scale;

  // Give a default gentle launch on simple click
  if (Math.hypot(vx, vy) < 30) {
    vx = 380;
    vy = 180;
  }

  // Clamp max speed
  const speed = Math.hypot(vx, vy);
  if (speed > MAX_SPEED) {
    vx = (vx / speed) * MAX_SPEED;
    vy = (vy / speed) * MAX_SPEED;
  }

  if (ball) {
    ball.vx = vx;
    ball.vy = vy;
  }

  dragStart = null;
  dragCurrent = null;
});

btnSpawn.addEventListener("click", spawnBall);
window.addEventListener("resize", resizeCanvas);

// Clean teardown when closing the window
window.addEventListener("beforeunload", () => {
  channel.postMessage({ type: "PEER_LEAVE", id: myId });
  clearInterval(heartbeatId);
  if (rafId) cancelAnimationFrame(rafId);
  channel.close();
});

// --- Initialize ---
resizeCanvas();
spawnBall();
broadcastHeartbeat();
heartbeatId = setInterval(broadcastHeartbeat, HEARTBEAT_INTERVAL_MS);
rafId = requestAnimationFrame(loop);
