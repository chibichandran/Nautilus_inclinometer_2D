(() => {
  "use strict";

  // =========================================================================
  // 1. CONFIGURATION
  // =========================================================================
  const CONFIG = {
    fixedDt: 1 / 60,
    maxFrameDt: 0.05,
    maxDpr: 2,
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

  // Single-screen switchback geometry (normalized 0..1 coordinates)
  const SWITCHBACK_TIERS = [
    {
      points: [
        [0.0, 0.24], [0.22, 0.26], [0.38, 0.34], [0.46, 0.36],
        [0.44, 0.41], [0.16, 0.35], [0.0, 0.34],
      ],
      edge: [[0.0, 0.24], [0.22, 0.26], [0.38, 0.34], [0.46, 0.36]],
      fill: "#0a2030",
      stroke: "rgba(92, 225, 255, 0.36)",
    },
    {
      points: [
        [1.0, 0.38], [0.76, 0.41], [0.58, 0.49], [0.48, 0.52],
        [0.50, 0.57], [0.78, 0.50], [1.0, 0.48],
      ],
      edge: [[1.0, 0.38], [0.76, 0.41], [0.58, 0.49], [0.48, 0.52]],
      fill: "#081b2a",
      stroke: "rgba(74, 214, 255, 0.32)",
    },
    {
      points: [
        [0.0, 0.58], [0.24, 0.60], [0.44, 0.69], [0.58, 0.72],
        [0.56, 0.78], [0.26, 0.71], [0.0, 0.69],
      ],
      edge: [[0.0, 0.58], [0.24, 0.60], [0.44, 0.69], [0.58, 0.72]],
      fill: "#061522",
      stroke: "rgba(74, 214, 255, 0.28)",
    },
    {
      points: [
        [1.0, 0.74], [0.76, 0.76], [0.62, 0.84], [0.34, 0.88],
        [0.0, 0.86], [0.0, 1.0], [1.0, 1.0],
      ],
      edge: [[0.0, 0.86], [0.34, 0.88], [0.62, 0.84], [0.76, 0.76], [1.0, 0.74]],
      fill: "#040f19",
      stroke: "rgba(74, 214, 255, 0.24)",
    },
  ];

  // Hydrothermal vent chimney definitions
  const VENT_DEFS = [
    { x: 0.16, y: 0.255, h: 42, w: 22, heat: 0.8 },
    { x: 0.82, y: 0.405, h: 52, w: 26, heat: 0.9 },
    { x: 0.19, y: 0.595, h: 48, w: 24, heat: 0.85 },
    { x: 0.48, y: 0.865, h: 68, w: 34, heat: 1.0 },
    { x: 0.66, y: 0.82, h: 54, w: 28, heat: 0.95 },
    { x: 0.86, y: 0.755, h: 46, w: 24, heat: 0.75 },
  ];

  // =========================================================================
  // 2. INPUT HANDLER
  // =========================================================================
  class InputController {
    constructor(onStart, onReset) {
      this.keys = {
        thrust: false,
        pitchUp: false,
        pitchDown: false,
        boost: false,
      };
      this._onStart = onStart;
      this._onReset = onReset;
      this._handleKeyDown = this._handleKeyDown.bind(this);
      this._handleKeyUp = this._handleKeyUp.bind(this);
    }

    attach() {
      window.addEventListener("keydown", this._handleKeyDown);
      window.addEventListener("keyup", this._handleKeyUp);
    }

    detach() {
      window.removeEventListener("keydown", this._handleKeyDown);
      window.removeEventListener("keyup", this._handleKeyUp);
    }

    _setKey(code, isDown) {
      switch (code) {
        case "ArrowUp":
        case "KeyW":
          this.keys.thrust = isDown;
          break;
        case "ArrowLeft":
        case "KeyA":
          this.keys.pitchUp = isDown;
          break;
        case "ArrowRight":
        case "KeyD":
          this.keys.pitchDown = isDown;
          break;
        case "Space":
          this.keys.boost = isDown;
          break;
        default:
          break;
      }
    }

    _handleKeyDown(event) {
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(event.code)) {
        event.preventDefault();
      }
      if (event.code === "Enter" && this._onStart) {
        this._onStart();
      } else if (event.code === "KeyR" && this._onReset) {
        this._onReset();
      }
      this._setKey(event.code, true);
    }

    _handleKeyUp(event) {
      this._setKey(event.code, false);
    }
  }

  // =========================================================================
  // 3. GAME STATE MANAGEMENT
  // =========================================================================
  class GameState {
    constructor(width, height) {
      this.mode = "ready"; // "ready" | "running"
      this.elapsed = 0;
      this.depth = 3820;
      this.viewport = {
        width,
        height,
        dpr: Math.min(window.devicePixelRatio || 1, CONFIG.maxDpr),
      };
      this.vessel = {
        x: width * 0.18,
        y: height * 0.18,
        pitch: 0.08,
        speed: 0,
      };
      this.particles = [];
      this.plumes = [];
      this.initEffects();
    }

    px(nx) {
      return nx * this.viewport.width;
    }

    py(ny) {
      return ny * this.viewport.height;
    }

    reset() {
      this.mode = "ready";
      this.elapsed = 0;
      this.depth = 3820;
      this.vessel.x = this.px(0.18);
      this.vessel.y = this.py(0.18);
      this.vessel.pitch = 0.08;
      this.vessel.speed = 0;
    }

    start() {
      this.mode = "running";
    }

    resize(width, height) {
      this.viewport.width = width;
      this.viewport.height = height;
      this.viewport.dpr = Math.min(window.devicePixelRatio || 1, CONFIG.maxDpr);
      this.vessel.x = Math.min(Math.max(this.vessel.x || this.px(0.18), 80), width - 80);
      this.vessel.y = Math.min(Math.max(this.vessel.y || this.py(0.18), 80), height - 90);
      this.initEffects();
    }

    initEffects() {
      const { width, height } = this.viewport;
      this.particles = Array.from({ length: CONFIG.particleCount }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        radius: 0.7 + Math.random() * 1.9,
        driftX: -8 - Math.random() * 14,
        driftY: 6 + Math.random() * 14,
        alpha: 0.14 + Math.random() * 0.4,
        hue: Math.random() > 0.22 ? 192 : 168,
      }));

      this.plumes = [];
      for (let i = 0; i < CONFIG.bubbleCount; i += 1) {
        const vent = VENT_DEFS[i % VENT_DEFS.length];
        this.plumes.push(this.createPlumeParticle(vent, true));
      }
    }

    createPlumeParticle(vent, randomAge = false) {
      const baseX = this.px(vent.x);
      const baseY = this.py(vent.y) - vent.h;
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
  }

  // =========================================================================
  // 4. PHYSICS & SIMULATION ENGINE
  // =========================================================================
  class PhysicsEngine {
    step(state, input, dt) {
      state.elapsed += dt;
      this._updateVessel(state, input, dt);
      this._updateParticles(state, dt);
      this._updatePlumes(state, dt);
    }

    _updateVessel(state, input, dt) {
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

        const minX = state.px(0.11);
        const maxX = state.px(0.89);
        const minY = state.py(0.10);
        const maxY = state.py(0.82);

        if (v.x < minX) v.x = maxX;
        if (v.x > maxX) v.x = minX;
        v.y = Math.max(minY, Math.min(maxY, v.y));

        state.depth = 3700 + (v.y / state.viewport.height) * 420;
      } else {
        v.x = state.px(0.18);
        v.y = state.py(0.18) + Math.sin(state.elapsed * 1.5) * 6;
        v.pitch = 0.08 + Math.sin(state.elapsed * 1.1) * 0.04;
        v.speed = 0;
      }
    }

    _updateParticles(state, dt) {
      const { width, height } = state.viewport;
      for (const p of state.particles) {
        p.x += p.driftX * dt;
        p.y += p.driftY * dt;
        if (p.x < -6) p.x = width + 6;
        if (p.y > height + 6) p.y = -6;
      }
    }

    _updatePlumes(state, dt) {
      for (let i = 0; i < state.plumes.length; i += 1) {
        const b = state.plumes[i];
        b.age += dt;
        if (b.age >= b.life) {
          state.plumes[i] = state.createPlumeParticle(b.vent, false);
          continue;
        }
        b.x += (b.vx + Math.sin(state.elapsed * 2 + i) * 10) * dt;
        b.y += b.vy * dt;
        b.size += dt * (b.isSpark ? -1.1 : 6.5);
      }
    }
  }

  // =========================================================================
  // 5. HTML5 CANVAS RENDERING ENGINE
  // =========================================================================
  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.envCache = document.createElement("canvas");
      this.envCtx = this.envCache.getContext("2d");
    }

    resize(state) {
      const { width, height, dpr } = state.viewport;
      this.canvas.width = Math.floor(width * dpr);
      this.canvas.height = Math.floor(height * dpr);
      this.canvas.style.width = `${width}px`;
      this.canvas.style.height = `${height}px`;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      this.bakeEnvironment(state);
    }

    bakeEnvironment(state) {
      const { width, height, dpr } = state.viewport;
      const ectx = this.envCtx;
      this.envCache.width = Math.floor(width * dpr);
      this.envCache.height = Math.floor(height * dpr);
      ectx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Deep abyssal gradient
      const waterGrad = ectx.createLinearGradient(0, 0, 0, height);
      waterGrad.addColorStop(0, "#0b314e");
      waterGrad.addColorStop(0.28, "#062137");
      waterGrad.addColorStop(0.62, "#031220");
      waterGrad.addColorStop(1, "#01070d");
      ectx.fillStyle = waterGrad;
      ectx.fillRect(0, 0, width, height);

      // Ambient top trench light
      const topGlow = ectx.createRadialGradient(
        width * 0.5, -height * 0.1, 20,
        width * 0.5, height * 0.15, Math.max(width, height) * 0.72
      );
      topGlow.addColorStop(0, "rgba(86, 210, 255, 0.22)");
      topGlow.addColorStop(0.5, "rgba(32, 118, 168, 0.08)");
      topGlow.addColorStop(1, "rgba(2, 12, 22, 0)");
      ectx.fillStyle = topGlow;
      ectx.fillRect(0, 0, width, height);

      // Sonar depth grid
      ectx.strokeStyle = "rgba(74, 214, 255, 0.055)";
      ectx.lineWidth = 1;
      const step = 76;
      ectx.beginPath();
      for (let x = step; x < width; x += step) {
        ectx.moveTo(x, 0);
        ectx.lineTo(x, height);
      }
      for (let y = step; y < height; y += step) {
        ectx.moveTo(0, y);
        ectx.lineTo(width, y);
      }
      ectx.stroke();

      // Far canyon silhouette
      ectx.fillStyle = "rgba(4, 20, 34, 0.68)";
      ectx.beginPath();
      ectx.moveTo(0, height);
      ectx.lineTo(0, state.py(0.32));
      ectx.lineTo(state.px(0.18), state.py(0.28));
      ectx.lineTo(state.px(0.32), state.py(0.52));
      ectx.lineTo(state.px(0.45), state.py(0.60));
      ectx.lineTo(state.px(0.55), state.py(0.48));
      ectx.lineTo(state.px(0.68), state.py(0.26));
      ectx.lineTo(state.px(0.84), state.py(0.22));
      ectx.lineTo(width, state.py(0.30));
      ectx.lineTo(width, height);
      ectx.closePath();
      ectx.fill();

      // Framing trench walls
      this._drawRockPolygon(
        ectx,
        state,
        [
          [0, 0], [0.11, 0], [0.09, 0.14], [0.06, 0.28],
          [0.08, 0.45], [0.05, 0.62], [0.09, 0.80], [0.07, 1.0], [0, 1.0],
        ],
        "#030e18",
        "rgba(74, 214, 255, 0.2)"
      );
      this._drawRockPolygon(
        ectx,
        state,
        [
          [1, 0], [0.89, 0], [0.91, 0.16], [0.94, 0.32],
          [0.92, 0.48], [0.95, 0.65], [0.91, 0.82], [0.93, 1.0], [1, 1.0],
        ],
        "#030e18",
        "rgba(74, 214, 255, 0.2)"
      );

      // Steep switchback terrain tiers
      for (const tier of SWITCHBACK_TIERS) {
        ectx.save();
        ectx.translate(0, 10);
        this._drawRockPolygon(ectx, state, tier.points, "rgba(1, 6, 12, 0.55)", null);
        ectx.restore();

        this._drawRockPolygon(ectx, state, tier.points, tier.fill, null);

        ectx.strokeStyle = tier.stroke;
        ectx.lineWidth = 2;
        ectx.beginPath();
        tier.edge.forEach(([nx, ny], idx) => {
          if (idx === 0) ectx.moveTo(state.px(nx), state.py(ny));
          else ectx.lineTo(state.px(nx), state.py(ny));
        });
        ectx.stroke();
      }

      // Hydrothermal vent structures
      for (const vent of VENT_DEFS) {
        this._drawVentStructure(ectx, state, vent);
      }

      // Depth vignette
      const vignette = ectx.createRadialGradient(
        width * 0.5, height * 0.5, Math.min(width, height) * 0.32,
        width * 0.5, height * 0.5, Math.max(width, height) * 0.72
      );
      vignette.addColorStop(0, "rgba(0, 0, 0, 0)");
      vignette.addColorStop(1, "rgba(1, 5, 10, 0.58)");
      ectx.fillStyle = vignette;
      ectx.fillRect(0, 0, width, height);
    }

    _drawRockPolygon(targetCtx, state, normPoints, fillStyle, strokeStyle) {
      targetCtx.beginPath();
      normPoints.forEach(([nx, ny], idx) => {
        if (idx === 0) targetCtx.moveTo(state.px(nx), state.py(ny));
        else targetCtx.lineTo(state.px(nx), state.py(ny));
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

    _drawVentStructure(targetCtx, state, vent) {
      const cx = state.px(vent.x);
      const by = state.py(vent.y);
      const { h, w, heat } = vent;

      const glow = targetCtx.createRadialGradient(cx, by - h, 4, cx, by - h * 0.7, h * 1.45);
      glow.addColorStop(0, `rgba(255, 152, 56, ${0.32 * heat})`);
      glow.addColorStop(0.5, `rgba(255, 106, 36, ${0.12 * heat})`);
      glow.addColorStop(1, "rgba(255, 90, 20, 0)");
      targetCtx.fillStyle = glow;
      targetCtx.beginPath();
      targetCtx.arc(cx, by - h * 0.7, h * 1.45, 0, Math.PI * 2);
      targetCtx.fill();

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

      targetCtx.strokeStyle = `rgba(255, 190, 77, ${0.72 * heat})`;
      targetCtx.lineWidth = 2;
      targetCtx.beginPath();
      targetCtx.moveTo(cx - w * 0.3, by - h);
      targetCtx.lineTo(cx + w * 0.3, by - h);
      targetCtx.stroke();
    }

    render(state, input) {
      const { width, height } = state.viewport;
      this.ctx.drawImage(this.envCache, 0, 0, width, height);
      this._drawCausticRays(state);
      this._drawVentPlumes(state);
      this._drawParticles(state);
      this._drawNautilus(state, input);
    }

    _drawCausticRays(state) {
      const { width, height } = state.viewport;
      const ctx = this.ctx;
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

    _drawVentPlumes(state) {
      const ctx = this.ctx;
      for (const b of state.plumes) {
        const t = b.age / b.life;
        const alpha = (1 - t) * (b.isSpark ? 0.72 : 0.24);
        ctx.fillStyle = b.isSpark
          ? `rgba(255, 190, 92, ${alpha})`
          : `rgba(110, 150, 168, ${alpha})`;
        ctx.beginPath();
        ctx.arc(b.x, b.y, Math.max(0.8, b.size), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _drawParticles(state) {
      const ctx = this.ctx;
      for (const p of state.particles) {
        ctx.fillStyle = `hsla(${p.hue}, 88%, 74%, ${p.alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _drawInclinometerArc(x, y, pitch) {
      const ctx = this.ctx;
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

    _drawNautilus(state, input) {
      const v = state.vessel;
      const ctx = this.ctx;

      this._drawInclinometerArc(v.x, v.y, v.pitch);

      ctx.save();
      ctx.translate(v.x, v.y);
      ctx.rotate(v.pitch);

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

      ctx.fillStyle = "#0e3147";
      ctx.beginPath();
      ctx.moveTo(-8, -10);
      ctx.lineTo(-3, -18);
      ctx.lineTo(8, -18);
      ctx.lineTo(11, -10);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#ffbe4d";
      ctx.beginPath();
      ctx.arc(15, -2, 3.8, 0, Math.PI * 2);
      ctx.fill();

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
  }

  // =========================================================================
  // 6. GAME LOOP COORDINATOR
  // =========================================================================
  class GameEngine {
    constructor() {
      this.canvas = document.getElementById("gameCanvas");
      this.overlay = document.getElementById("overlay");
      this.startButton = document.getElementById("startButton");
      this.resetButton = document.getElementById("resetButton");
      this.depthValue = document.getElementById("depthValue");
      this.pitchValue = document.getElementById("pitchValue");
      this.speedValue = document.getElementById("speedValue");
      this.statusText = document.getElementById("statusText");

      this.state = new GameState(window.innerWidth, window.innerHeight);
      this.physics = new PhysicsEngine();
      this.renderer = new Renderer(this.canvas);
      this.input = new InputController(
        () => {
          if (this.state.mode === "ready") this.start();
        },
        () => this.reset()
      );

      this.rafId = null;
      this.lastTime = 0;
      this.accumulator = 0;

      this._loop = this._loop.bind(this);
      this._handleResize = this._handleResize.bind(this);
    }

    init() {
      this.input.attach();
      this.startButton.addEventListener("click", () => this.start());
      this.resetButton.addEventListener("click", () => this.reset());
      window.addEventListener("resize", this._handleResize);

      this._handleResize();
      this.updateHud();
      this.lastTime = performance.now();
      this.rafId = requestAnimationFrame(this._loop);
    }

    start() {
      this.state.start();
      this.overlay.classList.add("hidden");
      this.resetButton.hidden = false;
      this.statusText.textContent = "DIVE ACTIVE — NAVIGATE THE ABYSSAL SWITCHBACKS";
    }

    reset() {
      this.state.reset();
      this.overlay.classList.remove("hidden");
      this.resetButton.hidden = true;
      this.statusText.textContent = "SYSTEMS READY — PRESS LAUNCH";
      this.updateHud();
    }

    _handleResize() {
      this.state.resize(window.innerWidth, window.innerHeight);
      this.renderer.resize(this.state);
    }

    updateHud() {
      const pitchDeg = (this.state.vessel.pitch * 180) / Math.PI;
      const knots = this.state.vessel.speed / 18;
      this.depthValue.textContent = `${Math.round(this.state.depth)} m`;
      this.pitchValue.textContent = `${pitchDeg >= 0 ? "+" : ""}${pitchDeg.toFixed(1)}°`;
      this.speedValue.textContent = `${knots.toFixed(1)} kt`;
    }

    _loop(now) {
      const frameDt = Math.min((now - this.lastTime) / 1000, CONFIG.maxFrameDt);
      this.lastTime = now;

      // Fixed-timestep physics update
      this.accumulator += frameDt;
      while (this.accumulator >= CONFIG.fixedDt) {
        this.physics.step(this.state, this.input.keys, CONFIG.fixedDt);
        this.accumulator -= CONFIG.fixedDt;
      }

      // Render current state
      this.renderer.render(this.state, this.input.keys);
      this.updateHud();

      this.rafId = requestAnimationFrame(this._loop);
    }
  }

  // --- Boot ---
  const engine = new GameEngine();
  engine.init();
})();
