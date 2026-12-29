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
  // 1B. PROCEDURAL WEB AUDIO SOUND ENGINE
  // =========================================================================
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.muted = false;
      this._lastWarn = 0;
    }

    unlock() {
      if (this.muted) return;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
    }

    toggleMute() {
      this.muted = !this.muted;
      return this.muted;
    }

    _tone(freqStart, freqEnd, duration, type = "sine", gainPeak = 0.08) {
      if (this.muted || !this.ctx || this.ctx.state !== "running") return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    playDash() {
      this._tone(160, 420, 0.18, "triangle", 0.06);
    }

    playImpact() {
      this._tone(110, 42, 0.22, "sawtooth", 0.07);
    }

    playWarning() {
      const now = performance.now();
      if (now - this._lastWarn < 900) return;
      this._lastWarn = now;
      this._tone(520, 440, 0.12, "sine", 0.045);
    }

    playLevelComplete() {
      this._tone(330, 440, 0.18, "triangle", 0.07);
      setTimeout(() => this._tone(440, 660, 0.28, "triangle", 0.07), 120);
    }

    playFail() {
      this._tone(190, 58, 0.42, "sawtooth", 0.08);
    }
  }

  // =========================================================================
  // 2. INPUT HANDLER (Keyboard + Mouse)
  // =========================================================================
  class InputController {
    constructor(canvas, onStart, onReset, onToggleLevel) {
      this.canvas = canvas;
      this.keys = {
        thrust: false,
        brake: false,
        pitchUp: false,
        pitchDown: false,
        boost: false,
        mouseTrim: null, // -1..1 when actively dragging mouse
        mouseTrimHold: 0,
      };
      this._dragging = false;
      this._dragStartX = 0;
      this._onStart = onStart;
      this._onReset = onReset;
      this._onToggleLevel = onToggleLevel;

      this._handleKeyDown = this._handleKeyDown.bind(this);
      this._handleKeyUp = this._handleKeyUp.bind(this);
      this._handleMouseDown = this._handleMouseDown.bind(this);
      this._handleMouseMove = this._handleMouseMove.bind(this);
      this._handleMouseUp = this._handleMouseUp.bind(this);
      this._handleWheel = this._handleWheel.bind(this);
      this._handleContextMenu = (e) => e.preventDefault();
    }

    attach() {
      window.addEventListener("keydown", this._handleKeyDown);
      window.addEventListener("keyup", this._handleKeyUp);
      this.canvas.addEventListener("mousedown", this._handleMouseDown);
      window.addEventListener("mousemove", this._handleMouseMove);
      window.addEventListener("mouseup", this._handleMouseUp);
      this.canvas.addEventListener("wheel", this._handleWheel, { passive: false });
      this.canvas.addEventListener("contextmenu", this._handleContextMenu);
    }

    detach() {
      window.removeEventListener("keydown", this._handleKeyDown);
      window.removeEventListener("keyup", this._handleKeyUp);
      this.canvas.removeEventListener("mousedown", this._handleMouseDown);
      window.removeEventListener("mousemove", this._handleMouseMove);
      window.removeEventListener("mouseup", this._handleMouseUp);
      this.canvas.removeEventListener("wheel", this._handleWheel);
      this.canvas.removeEventListener("contextmenu", this._handleContextMenu);
    }

    _setKey(code, isDown) {
      switch (code) {
        case "ArrowUp":
        case "KeyW":
          this.keys.thrust = isDown;
          break;
        case "ArrowDown":
        case "KeyS":
          this.keys.brake = isDown;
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
      } else if (event.code === "KeyL" && this._onToggleLevel) {
        this._onToggleLevel();
      }
      this._setKey(event.code, true);
    }

    _handleKeyUp(event) {
      this._setKey(event.code, false);
    }

    _handleMouseDown(event) {
      if (event.button === 2) {
        this.keys.brake = true;
      } else if (event.button === 0) {
        this._dragging = true;
        this._dragStartX = event.clientX;
        this.keys.mouseTrim = 0;
      }
    }

    _handleMouseMove(event) {
      if (!this._dragging) return;
      const dx = event.clientX - this._dragStartX;
      this.keys.mouseTrim = Math.max(-1, Math.min(1, dx / 120));
    }

    _handleMouseUp(event) {
      if (event.button === 2) {
        this.keys.brake = false;
      } else if (event.button === 0) {
        this._dragging = false;
        this.keys.mouseTrim = null;
      }
    }

    _handleWheel(event) {
      event.preventDefault();
      const step = event.deltaY > 0 ? 0.14 : -0.14;
      this.keys.mouseTrimHold = Math.max(-1, Math.min(1, this.keys.mouseTrimHold + step));
      this.keys.mouseTrim = this.keys.mouseTrimHold;
    }
  }

  // =========================================================================
  // 3. GAME STATE MANAGEMENT
  // =========================================================================
  class GameState {
    constructor(width, height) {
      this.mode = "ready"; // "ready" | "running"
      this.level = 1;
      this.crushingDepthActive = false; // Inactive throughout Level 1 intro
      this.crushingDepthY = 0;          // Normalized 0..1 depth hazard line (Level 2+)
      this.elapsed = 0;
      this.depth = 3820;
      this.viewport = {
        width,
        height,
        dpr: Math.min(window.devicePixelRatio || 1, CONFIG.maxDpr),
      };
      this.vessel = {
        x: width * 0.14,
        y: height * 0.24 - 16,
        vx: 0,
        tierIndex: 0,
        pitch: 0,
        speed: 0,
        ballastTrim: 0,      // -1 (aft heavy / nose up) to +1 (fore heavy / nose down)
        requiredTrim: 0,     // slope-matched ideal ballast trim
        tiltOffset: 0,       // extra roll/tilt caused by ballast imbalance
        stability: 100,      // 0..100 stability percentage
        balanceState: "balanced", // "balanced" | "caution" | "critical"
        plumbAngle: 0,       // pendulum angle relative to rig frame
        plumbVel: 0,
        nodes: {
          aft: { angle: 0, vel: 0, state: "balanced" },
          midA: { angle: 0, vel: 0, state: "balanced" },
          midF: { angle: 0, vel: 0, state: "balanced" },
          fore: { angle: 0, vel: 0, state: "balanced" },
        },
        airborne: false,
        vy: 0,
        batteries: { port: 100, stbd: 100 }, // Independent dual battery cells (0..100)
        dashActive: false,
        collisionCooldown: 0,
        impactFlash: 0,
        lastAlert: "",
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
      this.level = 1;
      this.crushingDepthActive = false;
      this.crushingDepthY = 0;
      this.elapsed = 0;
      this.depth = 3820;
      this.vessel.tierIndex = 0;
      this.vessel.x = this.px(0.14);
      this.vessel.y = this.py(0.24) - 16;
      this.vessel.vx = 0;
      this.vessel.vy = 0;
      this.vessel.pitch = 0;
      this.vessel.speed = 0;
      this.vessel.ballastTrim = 0;
      this.vessel.requiredTrim = 0;
      this.vessel.tiltOffset = 0;
      this.vessel.stability = 100;
      this.vessel.balanceState = "balanced";
      this.vessel.plumbAngle = 0;
      this.vessel.plumbVel = 0;
      this.vessel.nodes.aft.angle = 0;
      this.vessel.nodes.aft.vel = 0;
      this.vessel.nodes.aft.state = "balanced";
      this.vessel.nodes.midA.angle = 0;
      this.vessel.nodes.midA.vel = 0;
      this.vessel.nodes.midA.state = "balanced";
      this.vessel.nodes.midF.angle = 0;
      this.vessel.nodes.midF.vel = 0;
      this.vessel.nodes.midF.state = "balanced";
      this.vessel.nodes.fore.angle = 0;
      this.vessel.nodes.fore.vel = 0;
      this.vessel.nodes.fore.state = "balanced";
      this.vessel.airborne = false;
      this.vessel.batteries.port = 100;
      this.vessel.batteries.stbd = 100;
      this.vessel.dashActive = false;
      this.vessel.collisionCooldown = 0;
      this.vessel.impactFlash = 0;
      this.vessel.lastAlert = "";
    }

    toggleLevel() {
      this.state.level = this.state.level === 1 ? 2 : 1;
      this.state.crushingDepthActive = this.state.level >= 2;
      this.state.crushingDepthY = this.state.level >= 2 ? 0.08 : 0;
      this.updateHud();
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
    sampleTierSurface(state, tierIndex, worldX) {
      const tier = SWITCHBACK_TIERS[tierIndex];
      if (!tier) return null;
      const edge = tier.edge;
      const nx = worldX / state.viewport.width;

      // Sort edge segments left-to-right for interpolation
      const pts = edge[0][0] <= edge[edge.length - 1][0] ? edge : [...edge].reverse();
      const minX = pts[0][0];
      const maxX = pts[pts.length - 1][0];
      if (nx < minX || nx > maxX) return null;

      for (let i = 0; i < pts.length - 1; i += 1) {
        const [x0, y0] = pts[i];
        const [x1, y1] = pts[i + 1];
        if (nx >= x0 && nx <= x1) {
          const t = (nx - x0) / Math.max(0.0001, x1 - x0);
          const y = state.py(y0 + (y1 - y0) * t);
          const slope = Math.atan2(state.py(y1 - y0), state.px(x1 - x0));
          return { y, slope, dir: tierIndex % 2 === 0 ? 1 : -1 };
        }
      }
      return null;
    }

    step(state, input, dt) {
      state.elapsed += dt;
      this._updateVessel(state, input, dt);
      this._updateParticles(state, dt);
      this._updatePlumes(state, dt);
    }

    _updateVessel(state, input, dt) {
      const v = state.vessel;
      const tierDir = v.tierIndex % 2 === 0 ? 1 : -1;

      if (v.collisionCooldown > 0) v.collisionCooldown = Math.max(0, v.collisionCooldown - dt);
      if (v.impactFlash > 0) v.impactFlash = Math.max(0, v.impactFlash - dt * 2.5);

      if (state.mode === "running") {
        // Ballast trim control: keyboard overrides mouse drag smoothly
        const keyTrim = (input.pitchDown ? 1 : 0) - (input.pitchUp ? 1 : 0);
        const targetTrim = keyTrim !== 0
          ? keyTrim
          : (input.mouseTrim !== null ? input.mouseTrim : 0);
        v.ballastTrim += (targetTrim - v.ballastTrim) * Math.min(1, dt * 6);

        // Dual battery dash logic (independent cells, clamped to >= 0)
        // Level 2 increases dash demand slightly to reward tactical bursts
        const hasEnergy = v.batteries.port > 0 || v.batteries.stbd > 0;
        v.dashActive = input.boost && hasEnergy;
        const portDrain = state.level >= 2 ? 30 : 26;
        const stbdDrain = state.level >= 2 ? 25 : 21;
        if (v.dashActive) {
          v.batteries.port = Math.max(0, v.batteries.port - portDrain * dt);
          v.batteries.stbd = Math.max(0, v.batteries.stbd - stbdDrain * dt);
        } else {
          v.batteries.port = Math.min(100, v.batteries.port + 8 * dt);
          v.batteries.stbd = Math.min(100, v.batteries.stbd + 9 * dt);
        }

        // Drive speed along the switchback direction with accel, brake & dash
        const targetBase = CONFIG.baseCruiseSpeed + (v.dashActive ? CONFIG.boostSpeedBonus : 0);
        const accel = input.thrust ? CONFIG.thrustAccel : 0;
        const brake = input.brake ? -280 : 0;
        const slopeAssist = Math.sin(v.pitch) * tierDir * 120;
        v.speed += (targetBase - v.speed) * CONFIG.waterDrag * dt + (accel + brake + slopeAssist) * dt;
        const minSpeed = input.brake ? 0 : 20;
        v.speed = Math.max(minSpeed, Math.min(CONFIG.maxSpeed + CONFIG.boostSpeedBonus, v.speed));

        v.vx = tierDir * v.speed;
        v.x += v.vx * dt * 0.65;

        const surface = this.sampleTierSurface(state, v.tierIndex, v.x);
        if (surface) {
          // Calculate ideal counter-ballast for current terrain slope
          v.requiredTrim = Math.max(-1, Math.min(1, -surface.slope * 2.8));
          const balanceError = Math.abs(v.ballastTrim - v.requiredTrim);

          // Update stability & balance state
          if (balanceError < 0.32) {
            v.stability = Math.min(100, v.stability + 22 * dt);
            v.balanceState = "balanced";
          } else if (balanceError < 0.68) {
            v.stability = Math.max(0, v.stability - 8 * dt);
            v.balanceState = "caution";
          } else {
            v.stability = Math.max(0, v.stability - 22 * dt);
            v.balanceState = "critical";
          }

          // Imbalance adds extra tilt and slight wobble
          const wobble = v.balanceState === "critical" ? Math.sin(state.elapsed * 16) * 0.05 : 0;
          const targetTilt = (v.ballastTrim - v.requiredTrim) * 0.22 + wobble;
          v.tiltOffset += (targetTilt - v.tiltOffset) * Math.min(1, dt * 8);

          // Stability affects grip and speed efficiency on steep switchbacks
          const stabilityFactor = 0.55 + 0.45 * (v.stability / 100);
          v.speed *= (0.996 + 0.004 * stabilityFactor);

          const targetY = surface.y - 16;
          if (!v.airborne) {
            // Hard-ground rig to terrain surface to prevent floating or penetration
            v.y = targetY;
            v.vy = 0;
            const targetPitch = surface.slope + v.tiltOffset;
            v.pitch += (targetPitch - v.pitch) * Math.min(1, dt * 12);
          } else {
            v.vy += 460 * dt;
            v.y += v.vy * dt;
            if (v.y >= targetY) {
              const impactSpeed = v.vy;
              const angleError = Math.abs(v.pitch - surface.slope);
              v.y = targetY;
              v.vy = 0;
              v.airborne = false;

              // Unsafe landing check (with cooldown to prevent duplicate triggers)
              if (v.collisionCooldown <= 0 && (impactSpeed > 220 || angleError > 0.35)) {
                v.stability = Math.max(0, v.stability - 14);
                v.speed *= 0.72;
                v.impactFlash = 0.7;
                v.collisionCooldown = 0.65;
                v.lastAlert = "UNSAFE LANDING — STABILIZE RIG";
              }
            }
          }
        } else {
        // Transition to the next switchback tier below (or complete the level)
          v.airborne = true;
          v.vy += 460 * dt;
          v.y += v.vy * dt;

          const nextTier = v.tierIndex + 1;
          if (v.tierIndex === SWITCHBACK_TIERS.length - 1) {
            v.vy = 0;
            v.airborne = false;
            v.speed = 0;
            if (state.level === 1) {
              state.mode = "level1_complete";
            } else {
              state.mode = "complete";
            }
          } else {
            const nextSurf = this.sampleTierSurface(state, nextTier, v.x);
            if (nextSurf && v.y >= nextSurf.y - 16) {
              v.tierIndex = nextTier;
              v.y = nextSurf.y - 16;
              v.vy = 0;
              v.airborne = false;
            }
          }
        }

        // Clamp within framing trench walls
        const minX = state.px(0.09);
        const maxX = state.px(0.91);
        v.x = Math.max(minX, Math.min(maxX, v.x));

        // Check collisions against hydrothermal vent chimneys (with cooldown)
        if (v.collisionCooldown <= 0) {
          for (const vent of VENT_DEFS) {
            const vx = state.px(vent.x);
            const vyTop = state.py(vent.y) - vent.h;
            const vyBot = state.py(vent.y);
            const hitX = Math.abs(v.x - vx) < vent.w * 0.65 + 22;
            const hitY = v.y + 12 > vyTop && v.y - 12 < vyBot;
            if (hitX && hitY) {
              v.speed *= 0.62;
              v.stability = Math.max(0, v.stability - 12);
              v.impactFlash = 0.65;
              v.collisionCooldown = 0.7;
              v.lastAlert = "VENT CONTACT — TRIM CLEARANCE";
              break;
            }
          }
        }

        // Active crushing depth gradient hazard (Level 2+ ONLY)
        if (state.level >= 2 && state.crushingDepthActive) {
          state.crushingDepthY = Math.min(0.76, state.crushingDepthY + 0.018 * dt);
          const hazardLinePx = state.py(state.crushingDepthY);
          if (v.y < hazardLinePx + 14) {
            v.stability = Math.max(0, v.stability - 18 * dt);
            v.speed *= 0.992;
            v.impactFlash = Math.max(v.impactFlash, 0.35);
            v.lastAlert = "CRUSHING PRESSURE — DESCEND NOW";
          }
          if (v.stability <= 0) {
            v.stability = 0;
            v.speed = 0;
            v.vy = 0;
            v.dashActive = false;
            v.lastAlert = "LOAD TIPPED — PRESS R TO RETRY";
            state.mode = "failed";
          }
        } else {
          state.crushingDepthY = 0;
          if (v.stability <= 0) {
            v.stability = 0;
            v.speed = 0;
            v.vy = 0;
            v.dashActive = false;
            v.lastAlert = "HULL DESTABILIZED — PRESS R TO RETRY";
            state.mode = "failed";
          }
        }

        state.depth = 3700 + (v.y / state.viewport.height) * 420;
      } else {
        // Idle parked on the upper switchback ledge
        v.tierIndex = 0;
        v.x = state.px(0.14);
        const surf = this.sampleTierSurface(state, 0, v.x);
        v.y = (surf ? surf.y : state.py(0.24)) - 16 + Math.sin(state.elapsed * 2) * 1.5;
        v.pitch = (surf ? surf.slope : 0) + Math.sin(state.elapsed * 1.2) * 0.025;
        v.ballastTrim = Math.sin(state.elapsed * 0.9) * 0.25;
        v.speed = 0;
      }

      // Damped pendulum physics for the central plumb-bob inclinometer
      const targetPlumb = -v.pitch + v.ballastTrim * 0.12;
      const stiffness = 24;
      const damping = 5.5;
      const accelPlumb = (targetPlumb - v.plumbAngle) * stiffness - v.plumbVel * damping;
      v.plumbVel += accelPlumb * dt;
      v.plumbAngle += v.plumbVel * dt;

      // Multi-node inclinometer physics (Level 1: 2 nodes, Level 2: 4 nodes)
      const trimDelta = v.ballastTrim - v.requiredTrim;
      const aftTarget = Math.max(-0.85, Math.min(0.85, -trimDelta * 0.72 + v.pitch * 0.45));
      const foreTarget = Math.max(-0.85, Math.min(0.85, trimDelta * 0.72 + v.pitch * 0.45));

      this._stepNode(v.nodes.aft, aftTarget, dt);
      this._stepNode(v.nodes.fore, foreTarget, dt);

      if (state.level >= 2) {
        const midATarget = Math.max(-0.85, Math.min(0.85, -trimDelta * 0.48 + Math.sin(state.elapsed * 2.2) * 0.08 + v.pitch * 0.38));
        const midFTarget = Math.max(-0.85, Math.min(0.85, trimDelta * 0.48 - Math.sin(state.elapsed * 2.0) * 0.08 + v.pitch * 0.38));
        this._stepNode(v.nodes.midA, midATarget, dt);
        this._stepNode(v.nodes.midF, midFTarget, dt);
      }
    }

    _stepNode(node, targetAngle, dt) {
      const stiffness = 28;
      const damping = 6.0;
      const accel = (targetAngle - node.angle) * stiffness - node.vel * damping;
      node.vel += accel * dt;
      node.angle += node.vel * dt;

      const absA = Math.abs(node.angle);
      if (absA < 0.24) {
        node.state = "balanced";
      } else if (absA < 0.48) {
        node.state = "caution";
      } else {
        node.state = "critical";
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
      this._drawCrushingDepth(state);
      this._drawTwoNodeInclinometer(state);
      this._drawInstabilityPulse(state);
    }

    _drawCrushingDepth(state) {
      if (state.level < 2 || !state.crushingDepthActive || state.crushingDepthY <= 0) return;

      const ctx = this.ctx;
      const { width } = state.viewport;
      const lineY = state.py(state.crushingDepthY);

      ctx.save();
      const grad = ctx.createLinearGradient(0, 0, 0, lineY + 24);
      grad.addColorStop(0, "rgba(18, 4, 14, 0.88)");
      grad.addColorStop(0.75, "rgba(120, 22, 42, 0.42)");
      grad.addColorStop(1, "rgba(255, 70, 80, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, lineY + 24);

      // Dashed pressure threshold line
      ctx.strokeStyle = "rgba(255, 93, 93, 0.78)";
      ctx.lineWidth = 2;
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.moveTo(0, lineY);
      ctx.lineTo(width, lineY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = "#ff8585";
      ctx.font = "700 10px ui-monospace, Consolas, monospace";
      ctx.textAlign = "right";
      ctx.fillText("CRUSHING DEPTH FRONT", width - 24, Math.max(18, lineY - 6));
      ctx.restore();
    }

    _stateColor(balanceState) {
      if (balanceState === "critical") return "#ff5d5d";
      if (balanceState === "caution") return "#ffbe4d";
      return "#4ad6ff";
    }

    _drawTwoNodeInclinometer(state) {
      const ctx = this.ctx;
      const { width, height } = state.viewport;
      const { aft, midA, midF, fore } = state.vessel.nodes;
      const isMulti = state.level >= 2;

      const nodeList = isMulti
        ? [
            { node: aft, label: "AFT" },
            { node: midA, label: "MID-A" },
            { node: midF, label: "MID-F" },
            { node: fore, label: "FORE" },
          ]
        : [
            { node: aft, label: "AFT NODE" },
            { node: fore, label: "FORE NODE" },
          ];

      const panelW = isMulti ? 360 : 244;
      const panelH = 84;
      const px = (width - panelW) / 2;
      const py = height - panelH - 42;

      ctx.save();
      ctx.fillStyle = "rgba(4, 18, 32, 0.78)";
      ctx.strokeStyle = "rgba(74, 214, 255, 0.28)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(px, py, panelW, panelH, 10);
      ctx.fill();
      ctx.stroke();

      // Bridge connector line between nodes
      ctx.strokeStyle = "rgba(74, 214, 255, 0.3)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px + 52, py + 46);
      ctx.lineTo(px + panelW - 52, py + 46);
      ctx.stroke();

      // Level label
      ctx.fillStyle = "rgba(138, 176, 199, 0.85)";
      ctx.font = "600 9px ui-monospace, Consolas, monospace";
      ctx.textAlign = "center";
      ctx.fillText(
        isMulti ? "LVL 2 QUAD-NODE INCLINOMETER" : "LVL 1 DUAL-NODE INCLINOMETER",
        px + panelW / 2,
        py + 14
      );

      const spacing = isMulti
        ? (panelW - 104) / (nodeList.length - 1)
        : panelW - 104;
      nodeList.forEach((item, idx) => {
        const cx = px + 52 + idx * spacing;
        this._drawSingleNodeGauge(ctx, cx, py + 46, item.node, item.label, state.elapsed);
      });
      ctx.restore();
    }

    _drawSingleNodeGauge(ctx, cx, cy, node, label, elapsed) {
      const r = 24;
      const color = this._stateColor(node.state);

      // Pulsing warning halo when unstable
      if (node.state === "critical") {
        const pulse = 0.22 + 0.16 * Math.sin(elapsed * 12);
        ctx.fillStyle = `rgba(255, 93, 93, ${pulse})`;
        ctx.beginPath();
        ctx.arc(cx, cy, r + 6, 0, Math.PI * 2);
        ctx.fill();
      }

      // Outer node ring
      ctx.fillStyle = "#061420";
      ctx.strokeStyle = color;
      ctx.lineWidth = node.state === "critical" ? 2.4 : 1.7;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Safe center balance zone tick
      ctx.strokeStyle = "rgba(74, 214, 255, 0.45)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, r - 4, Math.PI * 0.42, Math.PI * 0.58);
      ctx.stroke();

      // Plumb-bob pendulum
      ctx.save();
      ctx.translate(cx, cy - r + 7);
      ctx.rotate(node.angle);
      ctx.strokeStyle = "rgba(255, 224, 150, 0.85)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, r + 5);
      ctx.stroke();

      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(-3.5, r + 3);
      ctx.lineTo(3.5, r + 3);
      ctx.lineTo(0, r + 9.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Label
      ctx.fillStyle = "rgba(230, 246, 255, 0.8)";
      ctx.font = "600 8px ui-monospace, Consolas, monospace";
      ctx.textAlign = "center";
      ctx.fillText(label, cx, cy + r + 11);
    }

    _drawInstabilityPulse(state) {
      const { aft, fore } = state.vessel.nodes;
      if (state.mode !== "running") return;
      if (aft.state !== "critical" && fore.state !== "critical") return;

      const { width, height } = state.viewport;
      const pulse = 0.08 + 0.06 * Math.sin(state.elapsed * 10);
      const grad = this.ctx.createRadialGradient(
        width / 2, height / 2, Math.min(width, height) * 0.34,
        width / 2, height / 2, Math.max(width, height) * 0.65
      );
      grad.addColorStop(0, "rgba(255, 70, 70, 0)");
      grad.addColorStop(1, `rgba(255, 70, 70, ${pulse})`);
      this.ctx.fillStyle = grad;
      this.ctx.fillRect(0, 0, width, height);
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

    _drawBallastChamber(ctx, x, y, w, h, fillRatio) {
      // Pressurized chamber glass housing
      ctx.fillStyle = "rgba(4, 16, 26, 0.9)";
      ctx.strokeStyle = "rgba(92, 225, 255, 0.55)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - h / 2, w, h, 3);
      ctx.fill();
      ctx.stroke();

      // Dynamic ballast fluid level
      const clamped = Math.max(0.15, Math.min(0.92, fillRatio));
      const fluidH = (h - 2) * clamped;
      const fluidY = y + h / 2 - 1 - fluidH;
      const fluidGrad = ctx.createLinearGradient(x, fluidY, x, y + h / 2);
      fluidGrad.addColorStop(0, "#70ecff");
      fluidGrad.addColorStop(1, "#1a8db8");
      ctx.fillStyle = fluidGrad;
      ctx.fillRect(x - w / 2 + 1, fluidY, w - 2, fluidH);
    }

    _drawNautilus(state, input) {
      const v = state.vessel;
      const ctx = this.ctx;
      const facing = v.tierIndex % 2 === 0 ? 1 : -1;

      this._drawInclinometerArc(v.x, v.y, v.pitch);

      ctx.save();
      ctx.translate(v.x, v.y);
      ctx.rotate(v.pitch);
      ctx.scale(facing, 1);

      // Headlamp beam
      const beam = ctx.createLinearGradient(28, -2, 185, -2);
      beam.addColorStop(0, "rgba(130, 232, 255, 0.34)");
      beam.addColorStop(1, "rgba(130, 232, 255, 0)");
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(28, -5);
      ctx.lineTo(185, -36);
      ctx.lineTo(185, 34);
      ctx.lineTo(28, 3);
      ctx.closePath();
      ctx.fill();

      // Dual terrain contact skids / wheels
      ctx.fillStyle = "#0a1c29";
      ctx.strokeStyle = "rgba(74, 214, 255, 0.45)";
      ctx.lineWidth = 1.2;
      for (const wx of [-17, 17]) {
        ctx.beginPath();
        ctx.arc(wx, 13, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Main rig chassis
      const hullGrad = ctx.createLinearGradient(0, -14, 0, 12);
      hullGrad.addColorStop(0, "#1f5370");
      hullGrad.addColorStop(0.55, "#0d2a3d");
      hullGrad.addColorStop(1, "#061520");
      ctx.fillStyle = hullGrad;
      ctx.strokeStyle = "#4ad6ff";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(-30, -12, 60, 22, 7);
      ctx.fill();
      ctx.stroke();

      // Aft & Fore visible ballast chambers (fluid shifts with ballastTrim)
      const aftFill = 0.52 - v.ballastTrim * 0.35;
      const foreFill = 0.52 + v.ballastTrim * 0.35;
      this._drawBallastChamber(ctx, -18, -1, 13, 14, aftFill);
      this._drawBallastChamber(ctx, 18, -1, 13, 14, foreFill);

      // Central Plumb-Bob Inclinometer Housing (color reflects stability state)
      const gaugeColor =
        v.balanceState === "critical"
          ? "#ff5d5d"
          : v.balanceState === "caution"
            ? "#ffbe4d"
            : "#4ad6ff";

      ctx.fillStyle = "#071622";
      ctx.strokeStyle = gaugeColor;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, -2, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Live stability ring arc around plumb-bob housing
      const stabFrac = Math.max(0, Math.min(1, v.stability / 100));
      ctx.strokeStyle = gaugeColor;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, -2, 12.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * stabFrac);
      ctx.stroke();

      // Swinging plumb-bob pendulum inside central gauge
      ctx.save();
      ctx.translate(0, -9);
      ctx.rotate(v.plumbAngle * facing);
      ctx.strokeStyle = "rgba(255, 214, 130, 0.85)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 10);
      ctx.stroke();
      ctx.fillStyle = "#ffbe4d";
      ctx.beginPath();
      ctx.moveTo(-2.5, 9);
      ctx.lineTo(2.5, 9);
      ctx.lineTo(0, 13.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Rear thruster flare (elongated & brighter during active dash)
      if (state.mode === "running" && (input.thrust || v.dashActive)) {
        const flareLen = v.dashActive ? 38 : 16;
        const flareGrad = ctx.createLinearGradient(-30, -1, -30 - flareLen, -1);
        flareGrad.addColorStop(0, v.dashActive ? "#ffbe4d" : "#4ad6ff");
        flareGrad.addColorStop(0.45, "#4ad6ff");
        flareGrad.addColorStop(1, "rgba(74, 214, 255, 0)");
        ctx.fillStyle = flareGrad;
        ctx.beginPath();
        ctx.moveTo(-30, -5);
        ctx.lineTo(-30 - flareLen, -1);
        ctx.lineTo(-30, 3);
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
      this.overlayEyebrow = this.overlay.querySelector(".eyebrow");
      this.overlayTitle = this.overlay.querySelector("h2");
      this.overlaySubtitle = this.overlay.querySelector(".subtitle");
      this.startButton = document.getElementById("startButton");
      this.resetButton = document.getElementById("resetButton");
      this.progressValue = document.getElementById("progressValue");
      this.stabilityValue = document.getElementById("stabilityValue");
      this.plumbValue = document.getElementById("plumbValue");
      this.depthValue = document.getElementById("depthValue");
      this.pitchValue = document.getElementById("pitchValue");
      this.batteryValue = document.getElementById("batteryValue");
      this.speedValue = document.getElementById("speedValue");
      this.statusText = document.getElementById("statusText");

      this.state = new GameState(window.innerWidth, window.innerHeight);
      this.physics = new PhysicsEngine();
      this.renderer = new Renderer(this.canvas);
      this.sound = new SoundEngine();
      this._wasDash = false;
      this._wasImpact = false;
      this._lastMode = "ready";
      this.input = new InputController(
        this.canvas,
        () => {
          if (this.state.mode === "ready") this.start();
        },
        () => this.reset(),
        () => this.toggleLevel()
      );

      this.rafId = null;
      this.lastTime = 0;
      this.accumulator = 0;

      this._loop = this._loop.bind(this);
      this._handleResize = this._handleResize.bind(this);
    }

    init() {
      this.input.attach();
      window.addEventListener("keydown", (e) => {
        this.sound.unlock();
        if (e.code === "KeyM") {
          const muted = this.sound.toggleMute();
          this.statusText.textContent = muted ? "AUDIO MUTED (M TO UNMUTE)" : "AUDIO ENABLED";
        }
      });
      this.startButton.addEventListener("click", () => {
        this.sound.unlock();
        if (this.state.mode === "level1_complete") {
          this.startLevel(2);
        } else if (this.state.mode === "failed") {
          this.startLevel(this.state.level);
        } else if (this.state.mode === "complete") {
          this.reset();
        } else {
          this.startLevel(1);
        }
      });
      this.resetButton.addEventListener("click", () => this.reset());
      window.addEventListener("resize", this._handleResize);

      this._handleResize();
      this.updateHud();
      this.lastTime = performance.now();
      this.rafId = requestAnimationFrame(this._loop);
    }

    toggleLevel() {
      const next = this.state.level === 1 ? 2 : 1;
      this.startLevel(next);
    }

    startLevel(levelNum) {
      this.state.reset();
      this.state.level = levelNum;
      this.state.crushingDepthActive = levelNum >= 2;
      this.state.crushingDepthY = levelNum >= 2 ? 0.08 : 0;
      this.state.start();
      this.overlay.classList.add("hidden");
      this.resetButton.hidden = false;
      this.statusText.textContent =
        levelNum >= 2
          ? "LVL 2 ACTIVE — QUAD-NODE & CRUSHING DEPTH"
          : "LVL 1 ACTIVE — DUAL-NODE INTRO";
      this.updateHud();
    }

    start() {
      this.startLevel(this.state.level);
    }

    reset() {
      this.state.reset();
      this._showOverlay(
        "ABYSSAL TRENCH RACING",
        'Nautilus Inclinometer <span>G0562</span>',
        "Pilot the Nautilus through the abyssal trench. Balance your inclination, hold your line, and race to the deepest basin.",
        "Launch Dive"
      );
      this.resetButton.hidden = true;
      this.statusText.textContent = "SYSTEMS READY — PRESS LAUNCH";
      this.updateHud();
    }

    _showOverlay(eyebrow, titleHtml, subtitle, buttonLabel) {
      if (this.overlayEyebrow) this.overlayEyebrow.textContent = eyebrow;
      if (this.overlayTitle) this.overlayTitle.innerHTML = titleHtml;
      if (this.overlaySubtitle) this.overlaySubtitle.textContent = subtitle;
      this.startButton.textContent = buttonLabel;
      this.overlay.classList.remove("hidden");
    }

    _handleResize() {
      this.state.resize(window.innerWidth, window.innerHeight);
      this.renderer.resize(this.state);
    }

    updateHud() {
      const v = this.state.vessel;
      const pitchDeg = (v.pitch * 180) / Math.PI;
      const plumbDeg = (v.plumbAngle * 180) / Math.PI;
      const knots = v.speed / 18;
      const stab = Math.round(v.stability);

      // Compute switchback progress across the 4 tiers
      const tierPct = v.tierIndex % 2 === 0
        ? Math.max(0, Math.min(1, v.x / this.state.viewport.width))
        : Math.max(0, Math.min(1, 1 - v.x / this.state.viewport.width));
      const overallPct = Math.round(((v.tierIndex + tierPct) / SWITCHBACK_TIERS.length) * 100);

      if (this.progressValue) {
        this.progressValue.textContent = `T${v.tierIndex + 1} • ${overallPct}%`;
      }
      if (this.stabilityValue) {
        this.stabilityValue.textContent = `${stab}%`;
        this.stabilityValue.style.color =
          v.balanceState === "critical"
            ? "#ff5d5d"
            : v.balanceState === "caution"
              ? "#ffbe4d"
              : "#4ad6ff";
      }
      if (this.plumbValue) {
        this.plumbValue.textContent = `${plumbDeg >= 0 ? "+" : ""}${plumbDeg.toFixed(1)}°`;
      }
      if (this.batteryValue) {
        const batA = Math.round(v.batteries.port);
        const batB = Math.round(v.batteries.stbd);
        this.batteryValue.textContent = `${batA}% | ${batB}%`;
        const minBat = Math.min(batA, batB);
        this.batteryValue.style.color =
          minBat <= 20 ? "#ff5d5d" : minBat <= 45 ? "#ffbe4d" : "#4ad6ff";
      }
      this.depthValue.textContent = `${Math.round(this.state.depth)} m`;
      this.pitchValue.textContent = `${pitchDeg >= 0 ? "+" : ""}${pitchDeg.toFixed(1)}°`;
      this.speedValue.textContent = `${knots.toFixed(1)} kt`;

      if (this.state.mode === "running") {
        const stab = Math.round(v.stability);
        if (v.impactFlash > 0.1 && v.lastAlert) {
          this.statusText.textContent = `LVL ${this.state.level} • ${v.lastAlert}`;
        } else if (v.balanceState === "critical") {
          this.statusText.textContent = `LVL ${this.state.level} • CRITICAL TILT (${stab}% STAB) — COUNTER-TRIM BALLAST`;
        } else if (v.balanceState === "caution") {
          this.statusText.textContent = `LVL ${this.state.level} • ADJUST BALLAST (${stab}% STAB) — A/D OR ←/→`;
        } else if (this.state.level >= 2) {
          this.statusText.textContent = `LVL 2 • BALANCED (${stab}% STAB) — OUTRUN CRUSHING DEPTH`;
        } else {
          this.statusText.textContent = `LVL ${this.state.level} • BALANCED (${stab}% STAB) — CRUSHING GRADIENTS INACTIVE`;
        }
      }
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

      // Trigger edge-detected sound effects
      const v = this.state.vessel;
      if (v.dashActive && !this._wasDash) this.sound.playDash();
      this._wasDash = v.dashActive;

      const isImpact = v.impactFlash > 0.5;
      if (isImpact && !this._wasImpact) this.sound.playImpact();
      this._wasImpact = isImpact;

      if (this.state.mode === "running" && v.balanceState === "critical") {
        this.sound.playWarning();
      }

      if (this.state.mode !== this._lastMode) {
        if (this.state.mode === "level1_complete" || this.state.mode === "complete") {
          this.sound.playLevelComplete();
        } else if (this.state.mode === "failed") {
          this.sound.playFail();
        }
        this._lastMode = this.state.mode;
      }

      // Render current state
      this.renderer.render(this.state, this.input.keys);
      this.updateHud();

      // Sync progression overlay on level completion / game completion
      if (this.state.mode === "level1_complete" && this.overlay.classList.contains("hidden")) {
        this._showOverlay(
          "STAGE CLEARED",
          "Level 1 <span>Complete</span>",
          "Dual-node balance mastered. Prepare for Level 2: quad-node inclinometer and active crushing depth gradients.",
          "Start Level 2"
        );
        this.statusText.textContent = "LEVEL 1 COMPLETE — READY FOR LEVEL 2";
      } else if (this.state.mode === "failed" && this.overlay.classList.contains("hidden")) {
        this._showOverlay(
          "DIVE FAILED",
          `Level ${this.state.level} <span>Destabilized</span>`,
          this.state.vessel.lastAlert || "Vehicle stability reached 0%. Rebalance your ballast chambers and retry.",
          `Retry Level ${this.state.level}`
        );
        this.statusText.textContent = `LEVEL ${this.state.level} FAILED — PRESS R TO RETRY`;
      } else if (this.state.mode === "complete" && this.overlay.classList.contains("hidden")) {
        this._showOverlay(
          "MISSION COMPLETE",
          "Abyssal Basin <span>Reached</span>",
          "You cleared both switchback levels and outran the crushing depth front with the Nautilus G0562 intact.",
          "Play Again"
        );
        this.statusText.textContent = "MISSION COMPLETE — PRESS PLAY AGAIN";
      }

      this.rafId = requestAnimationFrame(this._loop);
    }
  }

  // --- Boot ---
  const engine = new GameEngine();
  engine.init();
})();
