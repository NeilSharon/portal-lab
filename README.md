# PortalTab (2-Window Edition) — Cross-Window Physics Handoff

A pure Vanilla HTML, CSS, and JavaScript two-window physics sandbox where a moving ball seamlessly travels horizontally between two separate browser windows placed side-by-side on the screen using the `BroadcastChannel` API.

## Features
- **Automatic Peer Discovery:** Two windows opened to the same URL automatically discover each other via `BroadcastChannel('portaltab-sync')` and display their unique Window ID (`crypto.randomUUID()`) and live connection status in the HUD.
- **Delta-Time Physics & Click-and-Flick:** Smooth `requestAnimationFrame` loop with clamped delta time (`dt <= 0.05s`). Click and drag anywhere to aim and flick the ball with custom speed and direction.
- **Horizontal Portal Handoff:** Maps local viewport coordinates to shared desktop coordinates (accounting for browser chrome height via `window.outerHeight - window.innerHeight`) so the ball crosses between side-by-side windows preserving vertical alignment, velocity, and angle.
- **Visual Portal Edge Glow:** Highlights the active shared edge (`left` or `right`) with a glowing border so you can immediately see which wall acts as a portal.
- **Heartbeat Timeout & Clean Teardown:** Windows broadcast their bounding box every `300ms`. If a peer closes unexpectedly, the remaining window times out after `1400ms` (within the 1–2s requirement) and reverts the portal edge back to a solid wall. Also sends an immediate `PEER_LEAVE` message on `beforeunload`.
- **Reset / Spawn Ball:** Includes a button to respawn the ball inside the current window and clear it from the peer window.

## How to Run (Side-by-Side Setup)
1. Open the deployed live URL (or local `index.html` via Live Server) in **Browser Window A**.
2. Open the **exact same URL** in a **second separate browser window (Window B)** and place the two windows side-by-side (left and right).
3. Both windows automatically connect via `BroadcastChannel('portaltab-sync')`—check the HUD in each window to verify status changes from `Waiting for peer...` to `Connected (<peer-id>)`.
4. The shared inner edge on both windows will glow blue/purple. Click and drag to flick the ball toward the glowing edge to watch it pass into the other window.
5. Close either window and watch the remaining window revert its portal edge to a solid wall within ~1.4 seconds.

## Screenshots / Demo
![Two Safari browser windows placed side by side on a macOS desktop, demonstrating PortalTab 2-Window Edition. The left window has a yellow ball near the glowing blue and purple shared edge, and its HUD shows Window ID 754c0fd7, status Connected ab599d... and Portal Edge RIGHT. The right window has a matching LEFT portal edge HUD with Window ID ab599cba. Both windows feature dark blue canvas areas and Reset / Spawn Ball buttons. The live, technical demo appears in a split-screen desktop environment with the macOS dock visible along the bottom.](./demo.png)


## Required Questions

### Question 01
> *What exact values are you sending over BroadcastChannel when the ball crosses over? If Window B is placed slightly lower than Window A on my screen, show me where you adjust the ball's y position so it lines up.*

When the ball crosses the active portal edge in `handoffBallToPeer(exitSide)`, Window A sends this exact object over `BroadcastChannel`:

```javascript
channel.postMessage({
  type: "BALL_HANDOFF",
  fromId: myId,
  toId: activePeerId,
  entrySide: exitSide === "right" ? "left" : "right",
  screenY,     // Calculated as: myBounds.y + ball.y
  vx: ball.vx,
  vy: ball.vy,
  radius: ball.radius,
  color: ball.color,
});
```

Here, `screenY` is the ball's position in shared desktop screen space (`window.screenY + (window.outerHeight - window.innerHeight) + ball.y`).

If **Window B is placed slightly lower than Window A**, Window B's `myBounds.y` is larger. In `receiveBallFromPeer(msg)`, we convert `screenY` back into Window B's local viewport coordinates by subtracting Window B's own `myBounds.y` and clamping it inside the viewport bounds:

```javascript
const myBounds = getWindowBounds(myId);
// Convert shared desktop Y into this window's local viewport Y
let localY = msg.screenY - myBounds.y;
// Clamp inside viewport so it never spawns off-screen if windows differ in height
localY = Math.max(msg.radius, Math.min(canvas.height - msg.radius, localY));
```

Subtracting Window B's larger `myBounds.y` shifts `localY` upward in Window B's viewport so the ball stays aligned at the exact same physical height on your monitor.

### Question 02
> *Walk me through the exact frame where the ball hits the portal edge. How do you stop the first window from sending multiple handoff messages and spawning duplicate balls?*

On the exact `requestAnimationFrame` frame where the ball reaches the active portal edge (for example, `ball.x + ball.radius > canvas.width` while `activePortalSide === "right"` and `ball.vx > 0`):

1. `updatePhysics(dt)` calls `handoffBallToPeer("right")` and immediately executes `return;` so no wall-bounce or position logic runs after the handoff on that frame.
2. Inside `handoffBallToPeer()`, Window A sends **one** `BALL_HANDOFF` message over `BroadcastChannel`.
3. Immediately on the next line—synchronously within the same frame, before the next `requestAnimationFrame` tick can fire—Window A sets `ball = null;`.
4. On every following frame, the guard clause `if (!ball || isDragging) return;` at the top of `updatePhysics(dt)` exits immediately, making it impossible for Window A to send duplicate handoff messages or spawn extra balls.
5. Simultaneously, Window B receives the single `BALL_HANDOFF` message in `channel.onmessage`, checks `msg.toId === myId`, and creates its local `ball` just inside its opposite edge (`msg.radius + 4` for left entry, or `canvas.width - msg.radius - 4` for right entry).

## Tech Stack
- **HTML5:** `<canvas>` rendering surface, semantic `<aside>` HUD, and edge indicator elements.
- **CSS3:** Full-viewport zero-overflow layout with glowing portal edge transitions.
- **JavaScript (ES6+):** `BroadcastChannel` API, `requestAnimationFrame` with delta time, `window.screenX`/`window.screenY`/`outerHeight`/`innerHeight`, `crypto.randomUUID()`, and `beforeunload` teardown.

## Live Demo & Repository
- **Live Site:** `https://neilsharon.github.io/portal-tab/`
- **GitHub Repo:** `https://github.com/NeilSharon/portal-tab`
