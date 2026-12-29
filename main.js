(() => {
  "use strict";

  // --- Configuration ---
  const CONFIG = {
    maxDt: 0.05,
    baseCruiseSpeed: 120,
    maxSpeed: 340,
    boostSpeedBonus: 140,
    thrustAccel: 260,
    waterDrag: 1.4,
    pitchSpeed: 1.85,
    maxPitchRad: (55 * Math.PI) / 180,
    particleCount: 55,
    trenchSegments: 48,
  };

  // --- DOM Elements ---
  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");
  const overlay = document.getElementById("overlay");
  const startButton = document.getElementById("startButton");
  const resetButton = document.getElementById("resetButton");
  const depthValue = document.getElementById("depthValue");
  const pitchValue = document.getElementById("pitchValue");
  const speedValue = document.getElementById("speedValue");
  const statusText = document.getElementById("statusText");

  // --- Viewport State ---
  const viewport = {
    width: window.innerWidth,
    height: window.innerHeight,
    dpr: Math.min(window.devicePixelRatio || 1, 2),
  };

  // --- Input State ---
  const input = {
    thrust: false,
    pitchUp: false,
    pitchDown: false,
    boost: false,
  };

  // --- Game State ---
  const state = {
    mode: "ready", // "ready" | "running"
    elapsed: 0,
    scrollX: 0,
    depth: 120,
    vessel: {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      pitch: 0, // radians; negative = nose up, positive = nose down
      speed: 0,
    },
    particles: [],
  };

  function createParticles() {
    state.particles = Array.from({ length: CONFIG.particleCount }, () => ({
      x: Math.random() * viewport.width,
      y: Math.random() * viewport.height,
      radius: 0.8 + Math.random() * 2.2,
      speedFactor: 0.2 + Math.random() * 0.65,
      alpha: 0.15 + Math.random() * 0.45,
      hue: Math.random() > 0.25 ? 192 : 165,
    }));
  }

  function resetVessel() {
    state.elapsed = 0;
    state.scrollX = 0;
    state.depth = 120;
    state.vessel.x = viewport.width * 0.24;
    state.vessel.y = viewport.height * 0.48;
    state.vessel.vx = 0;
    state.vessel.vy = 0;
    state.vessel.pitch = 0;
    state.vessel.speed = 0;
    updateHud();
  }

  function resizeCanvas() {
    viewport.width = window.innerWidth;
    viewport.height = window.innerHeight;
    viewport.dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.floor(viewport.width * viewport.dpr);
    canvas.height = Math.floor(viewport.height * viewport.dpr);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;

    ctx.setTransform(viewport.dpr, 0, 0, viewport.dpr, 0, 0);

    // Keep vessel proportionally positioned on resize
    state.vessel.x = Math.min(
      Math.max(viewport.width * 0.24, 90),
      viewport.width - 90
    );
    state.vessel.y = Math.min(
      Math.max(state.vessel.y || viewport.height * 0.48, 80),
      viewport.height - 90
    );

    if (state.particles.length === 0) {
      createParticles();
    }
  }

  function startGame() {
    state.mode = "running";
    overlay.classList.add("hidden");
    resetButton.hidden = false;
    statusText.textContent = "DIVE ACTIVE — BALANCE INCLINATION IN THE TRENCH";
  }

  function resetGame() {
    state.mode = "ready";
    resetVessel();
    overlay.classList.remove("hidden");
    resetButton.hidden = true;
    statusText.textContent = "SYSTEMS READY — PRESS LAUNCH";
  }

  // --- Input Handling ---
  function setKey(code, isDown) {
    switch (code) {
      case "ArrowUp":
      case "KeyW":
        input.thrust = isDown;
        break;
      case "ArrowLeft":
      case "KeyA":
        input.pitchUp = isDown;
        break;
      case "ArrowRight":
      case "KeyD":
        input.pitchDown = isDown;
        break;
      case "Space":
        input.boost = isDown;
        break;
      default:
        break;
    }
  }

  window.addEventListener("keydown", (event) => {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(event.code)) {
      event.preventDefault();
    }
    if (event.code === "Enter" && state.mode === "ready") {
      startGame();
    }
    setKey(event.code, true);
  });

  window.addEventListener("keyup", (event) => {
    setKey(event.code, false);
  });

  startButton.addEventListener("click", startGame);
  resetButton.addEventListener("click", resetGame);
  window.addEventListener("resize", resizeCanvas);

  // --- Simulation ---
  function update(dt) {
    state.elapsed += dt;

    const v = state.vessel;
    if (state.mode === "running") {
      const pitchInput = (input.pitchDown ? 1 : 0) - (input.pitchUp ? 1 : 0);
      v.pitch += pitchInput * CONFIG.pitchSpeed * dt;
      v.pitch = Math.max(-CONFIG.maxPitchRad, Math.min(CONFIG.maxPitchRad, v.pitch));

      const targetBase = CONFIG.baseCruiseSpeed + (input.boost ? CONFIG.boostSpeedBonus : 0);
      const accel = input.thrust ? CONFIG.thrustAccel : 0;
      v.speed += (targetBase - v.speed) * CONFIG.waterDrag * dt + accel * dt;
      v.speed = Math.max(0, Math.min(CONFIG.maxSpeed + CONFIG.boostSpeedBonus, v.speed));

      state.scrollX += Math.cos(v.pitch) * v.speed * dt;
      const verticalVel = Math.sin(v.pitch) * v.speed;
      v.y += verticalVel * dt * 0.55;
      state.depth = Math.max(0, state.depth + verticalVel * dt * 0.35);

      const minY = 92;
      const maxY = viewport.height - 96;
      if (v.y < minY) {
        v.y = minY;
        v.pitch = Math.max(v.pitch, 0);
      } else if (v.y > maxY) {
        v.y = maxY;
        v.pitch = Math.min(v.pitch, 0);
      }
    } else {
      // Gentle idle hover in ready mode
      state.scrollX += 42 * dt;
      v.y = viewport.height * 0.48 + Math.sin(state.elapsed * 1.6) * 8;
      v.pitch = Math.sin(state.elapsed * 1.1) * 0.05;
      v.speed = 0;
    }

    // Update abyssal marine snow / bioluminescent particles
    const driftSpeed = state.mode === "running" ? Math.max(60, v.speed * 0.85) : 35;
    for (const p of state.particles) {
      p.x -= driftSpeed * p.speedFactor * dt;
      if (p.x < -10) {
        p.x = viewport.width + 10;
        p.y = Math.random() * viewport.height;
      }
    }

    updateHud();
  }

  function updateHud() {
    const pitchDeg = (state.vessel.pitch * 180) / Math.PI;
    const knots = state.vessel.speed / 18;
    depthValue.textContent = `${Math.round(state.depth)} m`;
    pitchValue.textContent = `${pitchDeg >= 0 ? "+" : ""}${pitchDeg.toFixed(1)}°`;
    speedValue.textContent = `${knots.toFixed(1)} kt`;
  }

  // --- Rendering ---
  function getTrenchFloorY(worldX) {
    const base = viewport.height * 0.82;
    return (
      base +
      Math.sin(worldX * 0.0042) * 34 +
      Math.sin(worldX * 0.011 + 1.4) * 16 +
      Math.cos(worldX * 0.0019) * 24
    );
  }

  function getTrenchCeilingY(worldX) {
    const base = viewport.height * 0.14;
    return (
      base +
      Math.sin(worldX * 0.0036 + 0.8) * 22 +
      Math.cos(worldX * 0.0095) * 10
    );
  }

  function drawBackground() {
    const { width, height } = viewport;
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, "#082942");
    grad.addColorStop(0.45, "#031424");
    grad.addColorStop(1, "#01070e");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Subtle sonar depth grid lines
    ctx.strokeStyle = "rgba(74, 214, 255, 0.06)";
    ctx.lineWidth = 1;
    const gridSpacing = 80;
    const offsetX = -(state.scrollX % gridSpacing);
    ctx.beginPath();
    for (let x = offsetX; x < width; x += gridSpacing) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = gridSpacing; y < height; y += gridSpacing) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
  }

  function drawTrenchWalls() {
    const { width, height } = viewport;
    const step = width / CONFIG.trenchSegments;

    // Distant ridge parallax
    ctx.fillStyle = "rgba(3, 18, 30, 0.72)";
    ctx.beginPath();
    ctx.moveTo(0, height);
    for (let i = 0; i <= CONFIG.trenchSegments; i += 1) {
      const sx = i * step;
      const wx = sx + state.scrollX * 0.35;
      const y = height * 0.72 + Math.sin(wx * 0.0032) * 42 + Math.cos(wx * 0.0075) * 18;
      ctx.lineTo(sx, y);
    }
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fill();

    // Foreground ceiling ridge
    ctx.fillStyle = "#020b14";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    for (let i = 0; i <= CONFIG.trenchSegments; i += 1) {
      const sx = i * step;
      const y = getTrenchCeilingY(sx + state.scrollX);
      ctx.lineTo(sx, y);
    }
    ctx.lineTo(width, 0);
    ctx.closePath();
    ctx.fill();

    // Foreground floor ridge
    ctx.fillStyle = "#010810";
    ctx.strokeStyle = "rgba(74, 214, 255, 0.25)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, height);
    for (let i = 0; i <= CONFIG.trenchSegments; i += 1) {
      const sx = i * step;
      const y = getTrenchFloorY(sx + state.scrollX);
      ctx.lineTo(sx, y);
    }
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  function drawParticles() {
    for (const p of state.particles) {
      ctx.fillStyle = `hsla(${p.hue}, 90%, 72%, ${p.alpha})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawInclinometerArc(x, y, pitch) {
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = "rgba(74, 214, 255, 0.22)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, 48, -Math.PI * 0.35, Math.PI * 0.35);
    ctx.stroke();

    // Horizon tick
    ctx.strokeStyle = "rgba(255, 190, 77, 0.45)";
    ctx.beginPath();
    ctx.moveTo(42, 0);
    ctx.lineTo(54, 0);
    ctx.stroke();

    // Active pitch marker
    const mx = Math.cos(pitch) * 48;
    const my = Math.sin(pitch) * 48;
    ctx.fillStyle = "#4ad6ff";
    ctx.beginPath();
    ctx.arc(mx, my, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawNautilus() {
    const v = state.vessel;

    drawInclinometerArc(v.x, v.y, v.pitch);

    ctx.save();
    ctx.translate(v.x, v.y);
    ctx.rotate(v.pitch);

    // Headlamp cone
    const beam = ctx.createLinearGradient(22, 0, 220, 0);
    beam.addColorStop(0, "rgba(130, 232, 255, 0.32)");
    beam.addColorStop(1, "rgba(130, 232, 255, 0)");
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(22, -4);
    ctx.lineTo(220, -48);
    ctx.lineTo(220, 48);
    ctx.lineTo(22, 4);
    ctx.closePath();
    ctx.fill();

    // Hull shadow/body
    const hullGrad = ctx.createLinearGradient(0, -14, 0, 14);
    hullGrad.addColorStop(0, "#1c4b68");
    hullGrad.addColorStop(0.5, "#0d2a3d");
    hullGrad.addColorStop(1, "#061520");
    ctx.fillStyle = hullGrad;
    ctx.strokeStyle = "#4ad6ff";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(30, 0);
    ctx.quadraticCurveTo(18, -14, -18, -11);
    ctx.lineTo(-30, -5);
    ctx.lineTo(-30, 5);
    ctx.lineTo(-18, 11);
    ctx.quadraticCurveTo(18, 14, 30, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Conning tower
    ctx.fillStyle = "#0e3147";
    ctx.beginPath();
    ctx.moveTo(-8, -11);
    ctx.lineTo(-3, -19);
    ctx.lineTo(8, -19);
    ctx.lineTo(12, -11);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Cockpit viewport
    ctx.fillStyle = "#ffbe4d";
    ctx.beginPath();
    ctx.arc(16, -2, 4, 0, Math.PI * 2);
    ctx.fill();

    // Thruster glow
    if (state.mode === "running" && (input.thrust || input.boost)) {
      const flareLen = input.boost ? 28 : 16;
      const flareGrad = ctx.createLinearGradient(-30, 0, -30 - flareLen, 0);
      flareGrad.addColorStop(0, "#4ad6ff");
      flareGrad.addColorStop(1, "rgba(74, 214, 255, 0)");
      ctx.fillStyle = flareGrad;
      ctx.beginPath();
      ctx.moveTo(-30, -4);
      ctx.lineTo(-30 - flareLen, 0);
      ctx.lineTo(-30, 4);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  function render() {
    drawBackground();
    drawParticles();
    drawTrenchWalls();
    drawNautilus();
  }

  // --- Main Loop ---
  let lastTime = performance.now();
  function loop(now) {
    const dt = Math.min((now - lastTime) / 1000, CONFIG.maxDt);
    lastTime = now;

    update(dt);
    render();
    requestAnimationFrame(loop);
  }

  // --- Boot ---
  resizeCanvas();
  resetVessel();
  requestAnimationFrame(loop);
})();
