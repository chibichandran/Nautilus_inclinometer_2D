(() => {
  "use strict";

  // --- Configuration ---
  const CONFIG = {
    maxDt: 0.05,
    baseCruiseSpeed: 105,
    maxSpeed: 300,
    boostSpeedBonus: 130,
    thrustAccel: 240,
    waterDrag: 1.5,
    pitchSpeed: 1.9,
    maxPitchRad: (55 * Math.PI) / 180,
    particleCount: 64,
    bubbleCount: 42,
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

  // --- Offscreen Static Environment Cache ---
  const envCache = document.createElement("canvas");
  const envCtx = envCache.getContext("2d");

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

  // --- Environment Geometry (Normalized 0..1 coordinates for single-screen responsiveness) ---
  // Steep switchback ledges descending from upper-left to bottom-right basin
  const SWITCHBACK_TIERS = [
    {
      points: [
        [0.0, 0.24], [0.22, 0.26], [0.38, 0.34], [0.46, 0.36],
        [0.44, 0.41], [0.16, 0.35], [0.0, 0.34],
      ],
      edge: [
        [0.0, 0.24], [0.22, 0.26], [0.38, 0.34], [0.46, 0.36],
      ],
      fill: "#0a2030",
      stroke: "rgba(92, 225, 255, 0.36)",
    },
    {
      points: [
        [1.0, 0.38], [0.76, 0.41], [0.58, 0.49], [0.48, 0.52],
        [0.50, 0.57], [0.78, 0.50], [1.0, 0.48],
      ],
      edge: [
        [1.0, 0.38], [0.76, 0.41], [0.58, 0.49], [0.48, 0.52],
      ],
      fill: "#081b2a",
      stroke: "rgba(74, 214, 255, 0.32)",
    },
    {
      points: [
        [0.0, 0.58], [0.24, 0.60], [0.44, 0.69], [0.58, 0.72],
        [0.56, 0.78], [0.26, 0.71], [0.0, 0.69],
      ],
      edge: [
        [0.0, 0.58], [0.24, 0.60], [0.44, 0.69], [0.58, 0.72],
      ],
      fill: "#061522",
      stroke: "rgba(74, 214, 255, 0.28)",
    },
    {
      points: [
        [1.0, 0.74], [0.76, 0.76], [0.62, 0.84], [0.34, 0.88],
        [0.0, 0.86], [0.0, 1.0], [1.0, 1.0],
      ],
      edge: [
        [0.0, 0.86], [0.34, 0.88], [0.62, 0.84], [0.76, 0.76], [1.0, 0.74],
      ],
      fill: "#040f19",
      stroke: "rgba(74, 214, 255, 0.24)",
    },
  ];

  // Hydrothermal vent chimneys anchored on the switchback terrain & trench floor
  const VENT_DEFS = [
    { x: 0.16, y: 0.255, h: 42, w: 22, heat: 0.8 },
    { x: 0.82, y: 0.405, h: 52, w: 26, heat: 0.9 },
    { x: 0.19, y: 0.595, h: 48, w: 24, heat: 0.85 },
    { x: 0.48, y: 0.865, h: 68, w: 34, heat: 1.0 },
    { x: 0.66, y: 0.82, h: 54, w: 28, heat: 0.95 },
    { x: 0.86, y: 0.755, h: 46, w: 24, heat: 0.75 },
  ];

  // --- Game State ---
  const state = {
    mode: "ready", // "ready" | "running"
    elapsed: 0,
    depth: 3820,
    vessel: {
      x: 0,
      y: 0,
      pitch: 0,
      speed: 0,
    },
    particles: [],
    plumes: [],
  };

  function px(nx) {
    return nx * viewport.width;
  }

  function py(ny) {
    return ny * viewport.height;
  }

  function createParticles() {
    state.particles = Array.from({ length: CONFIG.particleCount }, () => ({
      x: Math.random() * viewport.width,
      y: Math.random() * viewport.height,
      radius: 0.7 + Math.random() * 1.9,
      driftX: -8 - Math.random() * 14,
      driftY: 6 + Math.random() * 14,
      alpha: 0.14 + Math.random() * 0.4,
      hue: Math.random() > 0.22 ? 192 : 168,
    }));

    state.plumes = [];
    for (let i = 0; i < CONFIG.bubbleCount; i += 1) {
      const vent = VENT_DEFS[i % VENT_DEFS.length];
      state.plumes.push(makePlumeParticle(vent, true));
    }
  }

  function makePlumeParticle(vent, randomAge = false) {
    const baseX = px(vent.x);
    const baseY = py(vent.y) - vent.h;
    const life = 1.8 + Math.random() * 2.2;
    return {
      vent,
      x: baseX + (Math.random() - 0.5) * vent.w * 0.55,
      y: baseY - (randomAge ? Math.random() * 140 : 0),
      vx: (Math.random() - 0.5) * 14,
      vy: -(28 + Math.random() * 34) * vent.heat,
      size: 4 + Math.random() * 8,
      age: randomAge ? Math.random() * life : 0,
      life,
      isSpark: Math.random() < 0.28,
    };
  }

  // --- Static Environment Baker (runs only on init/resize for high FPS) ---
  function bakeEnvironment() {
    const { width, height, dpr } = viewport;
    envCache.width = Math.floor(width * dpr);
    envCache.height = Math.floor(height * dpr);
    envCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Deep Abyssal Water Gradient
    const waterGrad = envCtx.createLinearGradient(0, 0, 0, height);
    waterGrad.addColorStop(0, "#0b314e");
    waterGrad.addColorStop(0.28, "#062137");
    waterGrad.addColorStop(0.62, "#031220");
    waterGrad.addColorStop(1, "#01070d");
    envCtx.fillStyle = waterGrad;
    envCtx.fillRect(0, 0, width, height);

    // 2. Subtle Radial Ambient Light from Trench Opening
    const topGlow = envCtx.createRadialGradient(
      width * 0.5, -height * 0.1, 20,
      width * 0.5, height * 0.15, Math.max(width, height) * 0.72
    );
    topGlow.addColorStop(0, "rgba(86, 210, 255, 0.22)");
    topGlow.addColorStop(0.5, "rgba(32, 118, 168, 0.08)");
    topGlow.addColorStop(1, "rgba(2, 12, 22, 0)");
    envCtx.fillStyle = topGlow;
    envCtx.fillRect(0, 0, width, height);

    // 3. Distant Sonar Depth Grid
    envCtx.strokeStyle = "rgba(74, 214, 255, 0.055)";
    envCtx.lineWidth = 1;
    const step = 76;
    envCtx.beginPath();
    for (let x = step; x < width; x += step) {
      envCtx.moveTo(x, 0);
      envCtx.lineTo(x, height);
    }
    for (let y = step; y < height; y += step) {
      envCtx.moveTo(0, y);
      envCtx.lineTo(width, y);
    }
    envCtx.stroke();

    // 4. Far Canyon Silhouette Ridges (Atmospheric Depth)
    envCtx.fillStyle = "rgba(4, 20, 34, 0.68)";
    envCtx.beginPath();
    envCtx.moveTo(0, height);
    envCtx.lineTo(0, py(0.32));
    envCtx.lineTo(px(0.18), py(0.28));
    envCtx.lineTo(px(0.32), py(0.52));
    envCtx.lineTo(px(0.45), py(0.60));
    envCtx.lineTo(px(0.55), py(0.48));
    envCtx.lineTo(px(0.68), py(0.26));
    envCtx.lineTo(px(0.84), py(0.22));
    envCtx.lineTo(width, py(0.30));
    envCtx.lineTo(width, height);
    envCtx.closePath();
    envCtx.fill();

    // 5. Left & Right Framing Trench Walls
    drawRockPolygon(
      envCtx,
      [
        [0, 0], [0.11, 0], [0.09, 0.14], [0.06, 0.28],
        [0.08, 0.45], [0.05, 0.62], [0.09, 0.80], [0.07, 1.0], [0, 1.0],
      ],
      "#030e18",
      "rgba(74, 214, 255, 0.2)"
    );
    drawRockPolygon(
      envCtx,
      [
        [1, 0], [0.89, 0], [0.91, 0.16], [0.94, 0.32],
        [0.92, 0.48], [0.95, 0.65], [0.91, 0.82], [0.93, 1.0], [1, 1.0],
      ],
      "#030e18",
      "rgba(74, 214, 255, 0.2)"
    );

    // 6. Steep Switchback Terrain Tiers
    for (const tier of SWITCHBACK_TIERS) {
      // Soft atmospheric shadow under ledge
      envCtx.save();
      envCtx.translate(0, 10);
      drawRockPolygon(envCtx, tier.points, "rgba(1, 6, 12, 0.55)", null);
      envCtx.restore();

      // Main rock mass
      drawRockPolygon(envCtx, tier.points, tier.fill, null);

      // Lit top ridge highlight (cyan abyssal bounce light)
      envCtx.strokeStyle = tier.stroke;
      envCtx.lineWidth = 2;
      envCtx.beginPath();
      tier.edge.forEach(([nx, ny], idx) => {
        if (idx === 0) envCtx.moveTo(px(nx), py(ny));
        else envCtx.lineTo(px(nx), py(ny));
      });
      envCtx.stroke();
    }

    // 7. Hydrothermal Vent Chimney Structures
    for (const vent of VENT_DEFS) {
      drawVentStructure(envCtx, vent);
    }

    // 8. Subtle Bottom Depth Vignette
    const vignette = envCtx.createRadialGradient(
      width * 0.5, height * 0.5, Math.min(width, height) * 0.32,
      width * 0.5, height * 0.5, Math.max(width, height) * 0.72
    );
    vignette.addColorStop(0, "rgba(0, 0, 0, 0)");
    vignette.addColorStop(1, "rgba(1, 5, 10, 0.58)");
    envCtx.fillStyle = vignette;
    envCtx.fillRect(0, 0, width, height);
  }

  function drawRockPolygon(targetCtx, normPoints, fillStyle, strokeStyle) {
    targetCtx.beginPath();
    normPoints.forEach(([nx, ny], idx) => {
      if (idx === 0) targetCtx.moveTo(px(nx), py(ny));
      else targetCtx.lineTo(px(nx), py(ny));
    });
    targetCtx.closePath();
    if (fillStyle) {
      targetCtx.fillStyle = fillStyle;
      targetCtx.fill();
    }
    if (strokeStyle) {
      targetCtx.strokeStyle = strokeStyle;
      targetCtx.lineWidth = 1.5;
      targetCtx.stroke();
    }
  }

  function drawVentStructure(targetCtx, vent) {
    const cx = px(vent.x);
    const by = py(vent.y);
    const h = vent.h;
    const w = vent.w;

    // Warm mineral glow on surrounding water/rock
    const glow = targetCtx.createRadialGradient(
      cx, by - h, 4,
      cx, by - h * 0.7, h * 1.45
    );
    glow.addColorStop(0, `rgba(255, 152, 56, ${0.32 * vent.heat})`);
    glow.addColorStop(0.5, `rgba(255, 106, 36, ${0.12 * vent.heat})`);
    glow.addColorStop(1, "rgba(255, 90, 20, 0)");
    targetCtx.fillStyle = glow;
    targetCtx.beginPath();
    targetCtx.arc(cx, by - h * 0.7, h * 1.45, 0, Math.PI * 2);
    targetCtx.fill();

    // Jagged chimney body
    const bodyGrad = targetCtx.createLinearGradient(cx, by - h, cx, by);
    bodyGrad.addColorStop(0, "#3a2c24");
    bodyGrad.addColorStop(0.45, "#192630");
    bodyGrad.addColorStop(1, "#09131c");
    targetCtx.fillStyle = bodyGrad;
    targetCtx.beginPath();
    targetCtx.moveTo(cx - w * 0.65, by + 6);
    targetCtx.lineTo(cx - w * 0.48, by - h * 0.55);
    targetCtx.lineTo(cx - w * 0.32, by - h);
    targetCtx.lineTo(cx + w * 0.32, by - h);
    targetCtx.lineTo(cx + w * 0.46, by - h * 0.58);
    targetCtx.lineTo(cx + w * 0.68, by + 6);
    targetCtx.closePath();
    targetCtx.fill();

    // Chimney rim glow
    targetCtx.strokeStyle = `rgba(255, 190, 77, ${0.72 * vent.heat})`;
    targetCtx.lineWidth = 2;
    targetCtx.beginPath();
    targetCtx.moveTo(cx - w * 0.3, by - h);
    targetCtx.lineTo(cx + w * 0.3, by - h);
    targetCtx.stroke();
  }

  function resetVessel() {
    state.elapsed = 0;
    state.depth = 3820;
    state.vessel.x = px(0.18);
    state.vessel.y = py(0.18);
    state.vessel.pitch = 0.08;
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

    bakeEnvironment();
    createParticles();

    state.vessel.x = Math.min(Math.max(state.vessel.x || px(0.18), 80), viewport.width - 80);
    state.vessel.y = Math.min(Math.max(state.vessel.y || py(0.18), 80), viewport.height - 90);
  }

  function startGame() {
    state.mode = "running";
    overlay.classList.add("hidden");
    resetButton.hidden = false;
    statusText.textContent = "DIVE ACTIVE — NAVIGATE THE ABYSSAL SWITCHBACKS";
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

      v.x += Math.cos(v.pitch) * v.speed * dt * 0.6;
      v.y += Math.sin(v.pitch) * v.speed * dt * 0.6;

      // Single-screen trench bounds
      const minX = px(0.11);
      const maxX = px(0.89);
      const minY = py(0.10);
      const maxY = py(0.82);
      if (v.x < minX) v.x = maxX;
      if (v.x > maxX) v.x = minX;
      v.y = Math.max(minY, Math.min(maxY, v.y));

      state.depth = 3700 + (v.y / viewport.height) * 420;
    } else {
      v.x = px(0.18);
      v.y = py(0.18) + Math.sin(state.elapsed * 1.5) * 6;
      v.pitch = 0.08 + Math.sin(state.elapsed * 1.1) * 0.04;
      v.speed = 0;
    }

    // Update marine snow
    for (const p of state.particles) {
      p.x += p.driftX * dt;
      p.y += p.driftY * dt;
      if (p.x < -6) p.x = viewport.width + 6;
      if (p.y > viewport.height + 6) p.y = -6;
    }

    // Update rising hydrothermal vent plumes
    for (let i = 0; i < state.plumes.length; i += 1) {
      const b = state.plumes[i];
      b.age += dt;
      if (b.age >= b.life) {
        state.plumes[i] = makePlumeParticle(b.vent, false);
        continue;
      }
      b.x += (b.vx + Math.sin(state.elapsed * 2 + i) * 10) * dt;
      b.y += b.vy * dt;
      b.size += dt * (b.isSpark ? -1.1 : 6.5);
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

  // --- Dynamic Rendering ---
  function drawCausticRays() {
    const { width, height } = viewport;
    ctx.save();
    for (let i = 0; i < 4; i += 1) {
      const sway = Math.sin(state.elapsed * 0.35 + i * 1.6) * 28;
      const topX = width * (0.24 + i * 0.18) + sway;
      const rayWidth = 90 + (i % 2) * 35;

      const grad = ctx.createLinearGradient(topX, 0, topX - 70, height * 0.85);
      grad.addColorStop(0, "rgba(110, 224, 255, 0.08)");
      grad.addColorStop(0.55, "rgba(74, 214, 255, 0.025)");
      grad.addColorStop(1, "rgba(74, 214, 255, 0)");

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(topX, 0);
      ctx.lineTo(topX + rayWidth, 0);
      ctx.lineTo(topX + rayWidth * 1.8 - 80, height * 0.85);
      ctx.lineTo(topX - 80, height * 0.85);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawVentPlumes() {
    for (const b of state.plumes) {
      const t = b.age / b.life;
      const alpha = (1 - t) * (b.isSpark ? 0.72 : 0.24);
      if (b.isSpark) {
        ctx.fillStyle = `rgba(255, 190, 92, ${alpha})`;
      } else {
        ctx.fillStyle = `rgba(110, 150, 168, ${alpha})`;
      }
      ctx.beginPath();
      ctx.arc(b.x, b.y, Math.max(0.8, b.size), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawParticles() {
    for (const p of state.particles) {
      ctx.fillStyle = `hsla(${p.hue}, 88%, 74%, ${p.alpha})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawInclinometerArc(x, y, pitch) {
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = "rgba(74, 214, 255, 0.24)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, 44, -Math.PI * 0.35, Math.PI * 0.35);
    ctx.stroke();

    ctx.strokeStyle = "rgba(255, 190, 77, 0.5)";
    ctx.beginPath();
    ctx.moveTo(39, 0);
    ctx.lineTo(50, 0);
    ctx.stroke();

    ctx.fillStyle = "#4ad6ff";
    ctx.beginPath();
    ctx.arc(Math.cos(pitch) * 44, Math.sin(pitch) * 44, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawNautilus() {
    const v = state.vessel;
    drawInclinometerArc(v.x, v.y, v.pitch);

    ctx.save();
    ctx.translate(v.x, v.y);
    ctx.rotate(v.pitch);

    // Headlamp beam
    const beam = ctx.createLinearGradient(20, 0, 190, 0);
    beam.addColorStop(0, "rgba(130, 232, 255, 0.34)");
    beam.addColorStop(1, "rgba(130, 232, 255, 0)");
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(20, -4);
    ctx.lineTo(190, -42);
    ctx.lineTo(190, 42);
    ctx.lineTo(20, 4);
    ctx.closePath();
    ctx.fill();

    // Hull
    const hullGrad = ctx.createLinearGradient(0, -13, 0, 13);
    hullGrad.addColorStop(0, "#1d5170");
    hullGrad.addColorStop(0.5, "#0d2a3d");
    hullGrad.addColorStop(1, "#061520");
    ctx.fillStyle = hullGrad;
    ctx.strokeStyle = "#4ad6ff";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(28, 0);
    ctx.quadraticCurveTo(16, -13, -17, -10);
    ctx.lineTo(-28, -5);
    ctx.lineTo(-28, 5);
    ctx.lineTo(-17, 10);
    ctx.quadraticCurveTo(16, 13, 28, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Conning tower
    ctx.fillStyle = "#0e3147";
    ctx.beginPath();
    ctx.moveTo(-8, -10);
    ctx.lineTo(-3, -18);
    ctx.lineTo(8, -18);
    ctx.lineTo(11, -10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Cockpit viewport
    ctx.fillStyle = "#ffbe4d";
    ctx.beginPath();
    ctx.arc(15, -2, 3.8, 0, Math.PI * 2);
    ctx.fill();

    // Thruster flare
    if (state.mode === "running" && (input.thrust || input.boost)) {
      const flareLen = input.boost ? 26 : 15;
      const flareGrad = ctx.createLinearGradient(-28, 0, -28 - flareLen, 0);
      flareGrad.addColorStop(0, "#4ad6ff");
      flareGrad.addColorStop(1, "rgba(74, 214, 255, 0)");
      ctx.fillStyle = flareGrad;
      ctx.beginPath();
      ctx.moveTo(-28, -4);
      ctx.lineTo(-28 - flareLen, 0);
      ctx.lineTo(-28, 4);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  function render() {
    // Draw cached static trench environment in a single blit
    ctx.drawImage(envCache, 0, 0, viewport.width, viewport.height);
    drawCausticRays();
    drawVentPlumes();
    drawParticles();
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
