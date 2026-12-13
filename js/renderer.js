// Dual-Layer HiDPI 8 Ball Pool Table Renderer
// Features: Sydney Emerald ornate Aboriginal/Gecko wood rails (matching reference screenshot),
// Tokyo Sakura Cute rails, London Chrome & Vegas Gold rails, 3D directional cushions,
// studio 3D quaternion balls with felt bounce light, cute motif cue sticks, and 3-rail ball return chute.

import {
  TABLE_W,
  TABLE_H,
  BALL_R,
  RAIL_THICK,
  HEAD_STRING_X,
  FOOT_SPOT,
  POCKETS,
  CORNER_GAP,
  SIDE_GAP,
  BALL_COLORS,
  TABLE_THEMES,
  CUE_SKINS,
  resolveCueSkinId,
} from './constants.js';
import { getBall, isValidCueBallPosition } from './physics.js';
import { getLowestBallId } from './rules.js';

export const RACK_AREA_W = 58;
export const SCENE_PAD_L = 6;
export const SCENE_PAD_T = 4;
export const SCENE_PAD_B = 4;
export const TABLE_ORIGIN_X = SCENE_PAD_L + RAIL_THICK;
export const TABLE_ORIGIN_Y = SCENE_PAD_T + RAIL_THICK;
export const SCENE_W = SCENE_PAD_L + RAIL_THICK * 2 + TABLE_W + RACK_AREA_W;
export const SCENE_H = SCENE_PAD_T + RAIL_THICK * 2 + TABLE_H + SCENE_PAD_B;

const CHUTE_X = TABLE_ORIGIN_X + TABLE_W + RAIL_THICK + 34;
const CHUTE_TOP_Y = TABLE_ORIGIN_Y + 95;
const CHUTE_BOT_Y = TABLE_ORIGIN_Y + TABLE_H - 18;
const CHUTE_BALL_R = 11.4;

export class PoolRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true });
    this.staticCanvas = document.createElement('canvas');
    this.staticCtx = this.staticCanvas.getContext('2d');
    this.dpr = 1;
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.cssW = 1000;
    this.cssH = 600;
    this.themeId = 'sydneyEmerald';
    this.watermarkLabel = '8 BALL POOL';
    this.dirtyStatic = true;
    this.particles = [];
    this.impactRings = [];
    this.shakeTimer = 0;
    this.shakeAmp = 0;
    this.trayAnimations = new Map();
    this._initBallSprites();
  }

  _initBallSprites() {
    const c = 48;
    // 1. Tight grounded contact AO + directional overhead shadow sprite (96x96 -> R=30 maps to BALL_R)
    const sh = document.createElement('canvas');
    sh.width = 96;
    sh.height = 96;
    const sctx = sh.getContext('2d');
    const gAmbient = sctx.createRadialGradient(c + 3.2, c + 4.2, 10, c + 3.2, c + 4.2, 38);
    gAmbient.addColorStop(0, 'rgba(0, 0, 0, 0.30)');
    gAmbient.addColorStop(0.55, 'rgba(0, 0, 0, 0.13)');
    gAmbient.addColorStop(1, 'rgba(0, 0, 0, 0)');
    sctx.fillStyle = gAmbient;
    sctx.beginPath();
    sctx.arc(c + 3.2, c + 4.2, 38, 0, Math.PI * 2);
    sctx.fill();

    const gContact = sctx.createRadialGradient(c + 0.4, c + 1.2, 6, c + 0.4, c + 1.2, 31.2);
    gContact.addColorStop(0, 'rgba(0, 0, 0, 0.54)');
    gContact.addColorStop(0.62, 'rgba(0, 0, 0, 0.24)');
    gContact.addColorStop(1, 'rgba(0, 0, 0, 0)');
    sctx.fillStyle = gContact;
    sctx.beginPath();
    sctx.arc(c + 0.4, c + 1.2, 31.2, 0, Math.PI * 2);
    sctx.fill();
    this.ballShadowSprite = sh;

    // 2. Phenolic gloss sprite (96x96 -> radius 45) for return tray & subtle clearcoat specular overlay
    const gl = document.createElement('canvas');
    gl.width = 96;
    gl.height = 96;
    const gctx = gl.getContext('2d');
    const R = 45;
    gctx.save();
    gctx.beginPath();
    gctx.arc(c, c, R, 0, Math.PI * 2);
    gctx.clip();

    const depthG = gctx.createRadialGradient(c - R * 0.32, c - R * 0.34, R * 0.18, c, c, R);
    depthG.addColorStop(0, 'rgba(255, 255, 255, 0.14)');
    depthG.addColorStop(0.45, 'rgba(255, 255, 255, 0)');
    depthG.addColorStop(0.76, 'rgba(0, 0, 0, 0.10)');
    depthG.addColorStop(0.93, 'rgba(0, 0, 0, 0.44)');
    depthG.addColorStop(1, 'rgba(0, 0, 0, 0.60)');
    gctx.fillStyle = depthG;
    gctx.fillRect(0, 0, 96, 96);

    const specX = c - R * 0.34;
    const specY = c - R * 0.37;
    const specG = gctx.createRadialGradient(specX, specY, 0.5, specX + 2, specY + 2, R * 0.36);
    specG.addColorStop(0, 'rgba(255, 255, 255, 0.88)');
    specG.addColorStop(0.32, 'rgba(255, 255, 255, 0.56)');
    specG.addColorStop(0.68, 'rgba(255, 255, 255, 0.12)');
    specG.addColorStop(1, 'rgba(255, 255, 255, 0)');
    gctx.save();
    gctx.translate(specX, specY);
    gctx.rotate(-0.62);
    gctx.scale(1.30, 0.78);
    gctx.translate(-specX, -specY);
    gctx.fillStyle = specG;
    gctx.beginPath();
    gctx.arc(specX, specY, R * 0.38, 0, Math.PI * 2);
    gctx.fill();
    gctx.restore();

    gctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    gctx.beginPath();
    gctx.ellipse(c - R * 0.40, c - R * 0.42, R * 0.09, R * 0.052, -0.62, 0, Math.PI * 2);
    gctx.fill();
    gctx.restore();
    this.ballGlossSprite = gl;

    // Lightweight clearcoat gleam drawn OVER vector numerals so numbers look encased under resin
    const sp = document.createElement('canvas');
    sp.width = 96;
    sp.height = 96;
    const spCtx = sp.getContext('2d');
    spCtx.save();
    spCtx.beginPath();
    spCtx.arc(c, c, R, 0, Math.PI * 2);
    spCtx.clip();
    const topGl = spCtx.createRadialGradient(specX, specY, 0.5, specX, specY, R * 0.30);
    topGl.addColorStop(0, 'rgba(255, 255, 255, 0.48)');
    topGl.addColorStop(0.55, 'rgba(255, 255, 255, 0.16)');
    topGl.addColorStop(1, 'rgba(255, 255, 255, 0)');
    spCtx.fillStyle = topGl;
    spCtx.beginPath();
    spCtx.arc(specX, specY, R * 0.30, 0, Math.PI * 2);
    spCtx.fill();
    spCtx.fillStyle = 'rgba(255, 255, 255, 0.58)';
    spCtx.beginPath();
    spCtx.ellipse(c - R * 0.39, c - R * 0.41, R * 0.085, R * 0.048, -0.62, 0, Math.PI * 2);
    spCtx.fill();
    spCtx.restore();
    this.ballSpecOverSprite = sp;

    // 3. Precompute 56x56 spherical normal & championship lighting LUT (R_LUT = 26 -> 2px AA safety margin)
    const S = 56;
    const H = 28;
    const RL = 26;
    const N = S * S;
    const nxArr = new Float32Array(N);
    const nyArr = new Float32Array(N);
    const nzArr = new Float32Array(N);
    const diffArr = new Float32Array(N);
    const specArr = new Float32Array(N);
    const bounceArr = new Float32Array(N);
    const alphaArr = new Uint8Array(N);

    const lx = -0.34, ly = -0.42, lz = 0.841427;
    const hLen = Math.hypot(lx, ly, lz + 1);
    const hx = lx / hLen, hy = ly / hLen, hz = (lz + 1) / hLen;

    for (let py = 0; py < S; py++) {
      const y = (py + 0.5 - H) / RL;
      for (let px = 0; px < S; px++) {
        const x = (px + 0.5 - H) / RL;
        const idx = py * S + px;
        const r = Math.hypot(x, y);
        const aaEdge = 1 + 0.75 / RL;
        if (r >= aaEdge) {
          alphaArr[idx] = 0;
          continue;
        }
        const aaInner = 1 - 0.55 / RL;
        alphaArr[idx] = r <= aaInner
          ? 255
          : Math.max(0, Math.min(255, Math.round(((aaEdge - r) / (aaEdge - aaInner)) * 255)));

        const invR = r > 0.998 ? 0.998 / r : 1;
        const snx = x * invR;
        const sny = y * invR;
        const snz = Math.sqrt(Math.max(0.0004, 1 - snx * snx - sny * sny));
        nxArr[idx] = snx;
        nyArr[idx] = sny;
        nzArr[idx] = snz;

        const ndotl = Math.max(0, snx * lx + sny * ly + snz * lz);
        const ndoth = Math.max(0, snx * hx + sny * hy + snz * hz);
        const limbAO = 0.44 + 0.56 * Math.pow(snz, 0.34);
        diffArr[idx] = (0.37 + 0.67 * ndotl + 0.08 * Math.max(0, ndotl + 0.25)) * limbAO;
        specArr[idx] = (Math.pow(ndoth, 115) * 0.72 + Math.pow(ndoth, 20) * 0.12) * 255;
        bounceArr[idx] = Math.max(0, 0.30 * sny + 0.14 * snx + 0.22 * (1 - snz)) * 0.21;
      }
    }
    this.ballLut = { S, H, RL, nx: nxArr, ny: nyArr, nz: nzArr, diff: diffArr, spec: specArr, bounce: bounceArr, alpha: alphaArr };

    const parseHex = (hex) => {
      const clean = (hex || '#ffffff').replace('#', '');
      const n = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };
    this.ballRgb = {};
    this.ballCaches = [];
    for (let id = 0; id <= 15; id++) {
      const info = BALL_COLORS[id] || BALL_COLORS[0];
      const baseRgb = parseHex(info.base);
      // Enrich deep black (8-ball) slightly so spherical light terminator shows depth cleanly
      if (id === 8) {
        baseRgb[0] = Math.max(baseRgb[0], 24);
        baseRgb[1] = Math.max(baseRgb[1], 27);
        baseRgb[2] = Math.max(baseRgb[2], 35);
      }
      this.ballRgb[id] = {
        rgb: baseRgb,
        stripe: Boolean(info.stripe),
      };
      const cv = document.createElement('canvas');
      cv.width = S;
      cv.height = S;
      const cctx = cv.getContext('2d');
      this.ballCaches[id] = {
        canvas: cv,
        ctx: cctx,
        imgData: cctx.createImageData(S, S),
        lastKey: '',
      };
    }
  }

  setTheme(themeId) {
    if (TABLE_THEMES[themeId] && this.themeId !== themeId) {
      this.themeId = themeId;
      this.dirtyStatic = true;
    }
  }

  setWatermark(label) {
    if (this.watermarkLabel !== label) {
      this.watermarkLabel = label;
      this.dirtyStatic = true;
    }
  }

  resize(cssWidth, cssHeight) {
    this.cssW = Math.max(120, cssWidth);
    this.cssH = Math.max(100, cssHeight);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);

    this.canvas.width = Math.round(this.cssW * this.dpr);
    this.canvas.height = Math.round(this.cssH * this.dpr);

    const scaleX = this.cssW / SCENE_W;
    const scaleY = this.cssH / SCENE_H;
    this.scale = Math.min(scaleX, scaleY);
    this.offsetX = (this.cssW - SCENE_W * this.scale) * 0.5;
    this.offsetY = (this.cssH - SCENE_H * this.scale) * 0.5;

    this.dirtyStatic = true;
  }

  screenToTable(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const localX = (clientX - rect.left) * (this.cssW / Math.max(1, rect.width));
    const localY = (clientY - rect.top) * (this.cssH / Math.max(1, rect.height));
    const sx = (localX - this.offsetX) / this.scale;
    const sy = (localY - this.offsetY) / this.scale;
    return {
      x: sx - TABLE_ORIGIN_X,
      y: sy - TABLE_ORIGIN_Y,
    };
  }

  tableToScreen(tx, ty) {
    const sx = (tx + TABLE_ORIGIN_X) * this.scale + this.offsetX;
    const sy = (ty + TABLE_ORIGIN_Y) * this.scale + this.offsetY;
    return { x: sx, y: sy };
  }

  triggerShake(amp = 5.5, duration = 0.22) {
    this.shakeAmp = amp;
    this.shakeTimer = duration;
  }

  spawnChalkDust(tx, ty, color = '#7dd3fc') {
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 28 + Math.random() * 62;
      this.particles.push({
        x: tx,
        y: ty,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.35 + Math.random() * 0.25,
        maxLife: 0.52,
        r: 2 + Math.random() * 2.5,
        color,
      });
    }
  }

  spawnImpactRing(tx, ty, intensity = 1, color = '#ffffff') {
    if (this.impactRings.length > 24) this.impactRings.shift();
    this.impactRings.push({
      x: tx,
      y: ty,
      r: BALL_R * 0.7,
      maxR: BALL_R * (1.6 + Math.min(1.4, intensity)),
      life: 0.22,
      maxLife: 0.22,
      color,
    });
  }

  notifyBallPocketedToTray(ballId) {
    if (ballId > 0) {
      this.trayAnimations.set(ballId, 0);
    }
  }

  resetTrayAnimations() {
    this.trayAnimations.clear();
    this.impactRings.length = 0;
  }

  updateEffects(dt) {
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.92;
      p.vy *= 0.92;
      p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.impactRings.length - 1; i >= 0; i--) {
      const r = this.impactRings[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.impactRings.splice(i, 1);
      } else {
        const p = 1 - r.life / r.maxLife;
        r.r = BALL_R * 0.7 + (r.maxR - BALL_R * 0.7) * (1 - (1 - p) * (1 - p));
      }
    }
    for (const [id, prog] of this.trayAnimations.entries()) {
      if (prog < 1) {
        this.trayAnimations.set(id, Math.min(1, prog + dt * 2.6));
      }
    }
  }

  _ensureStaticCache() {
    if (!this.dirtyStatic) return;
    this.dirtyStatic = false;

    const w = Math.max(1, Math.round(SCENE_W * this.scale * this.dpr));
    const h = Math.max(1, Math.round(SCENE_H * this.scale * this.dpr));
    this.staticCanvas.width = w;
    this.staticCanvas.height = h;

    const ctx = this.staticCtx;
    ctx.save();
    ctx.scale(this.scale * this.dpr, this.scale * this.dpr);

    const theme = TABLE_THEMES[this.themeId] || TABLE_THEMES.sydneyEmerald;
    const ox = TABLE_ORIGIN_X;
    const oy = TABLE_ORIGIN_Y;
    const outerX = ox - RAIL_THICK;
    const outerY = oy - RAIL_THICK;
    const outerW = TABLE_W + RAIL_THICK * 2;
    const outerH = TABLE_H + RAIL_THICK * 2;

    // 1. RIGHT-SIDE 3-RAIL METALLIC BALL RETURN RACK
    this._drawBallReturnRackFrame(ctx, ox, oy);

    // 2. DEEP ARENA DROP SHADOW
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 12;
    this._roundRect(ctx, outerX, outerY, outerW, outerH, 34);
    ctx.fillStyle = theme.railDark;
    ctx.fill();
    ctx.restore();

    // 3. OUTER WOOD RAILS WITH BEVEL & ORNATE RAIL ART
    const railGrad = ctx.createLinearGradient(outerX, outerY, outerX, outerY + outerH);
    railGrad.addColorStop(0, theme.railAccent);
    railGrad.addColorStop(0.10, theme.railTop);
    railGrad.addColorStop(0.55, theme.railMid);
    railGrad.addColorStop(1, theme.railDark);
    this._roundRect(ctx, outerX, outerY, outerW, outerH, 34);
    ctx.fillStyle = railGrad;
    ctx.fill();

    ctx.save();
    this._roundRect(ctx, outerX, outerY, outerW, outerH, 34);
    ctx.clip();

    // Subtle woodgrain
    ctx.strokeStyle = 'rgba(255, 225, 195, 0.06)';
    ctx.lineWidth = 1.6;
    for (let y = outerY; y < outerY + outerH; y += 6) {
      ctx.beginPath();
      ctx.moveTo(outerX, y);
      ctx.bezierCurveTo(outerX + outerW * 0.28, y + 3, outerX + outerW * 0.72, y - 3, outerX + outerW, y);
      ctx.stroke();
    }

    // Ornate theme rail artwork (Sydney Aboriginal/Gecko, Sakura Blossoms, or Gold Filigree)
    if (theme.railArt === 'sydney') {
      this._drawSydneyOrnateRails(ctx, ox, oy);
    } else if (theme.railArt === 'sakura') {
      this._drawSakuraOrnateRails(ctx, ox, oy);
    } else if (theme.railArt === 'crimson') {
      this._drawCrimsonFiligreeRails(ctx, ox, oy);
    }

    // Outer glossy highlight bevel
    ctx.strokeStyle = 'rgba(255, 240, 215, 0.34)';
    ctx.lineWidth = 2.6;
    this._roundRect(ctx, outerX + 3, outerY + 3, outerW - 6, outerH - 6, 31);
    ctx.stroke();

    // Dark inner rim shadow bordering felt & cushions
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.52)';
    ctx.lineWidth = 4;
    this._roundRect(ctx, ox - 20, oy - 20, TABLE_W + 40, TABLE_H + 40, 22);
    ctx.stroke();
    ctx.restore();

    // 4. FELT SURFACE + OVERHEAD STUDIO LAMP + WATERMARK + INNER SHADOWS
    // Extended cleanly into pocket throat openings so green baize meets leather cups organically
    ctx.save();
    this._roundRect(ctx, ox - 20, oy - 20, TABLE_W + 40, TABLE_H + 40, 20);
    ctx.clip();

    const feltGrad = ctx.createRadialGradient(
      ox + TABLE_W * 0.5, oy + TABLE_H * 0.48, 30,
      ox + TABLE_W * 0.5, oy + TABLE_H * 0.5, TABLE_W * 0.66
    );
    feltGrad.addColorStop(0, theme.feltCenter);
    feltGrad.addColorStop(0.52, theme.feltMid);
    feltGrad.addColorStop(1, theme.feltEdge);
    ctx.fillStyle = feltGrad;
    ctx.fillRect(ox - 24, oy - 24, TABLE_W + 48, TABLE_H + 48);

    // Bright overhead billiard lamp illumination across center cloth
    ctx.save();
    ctx.translate(ox + TABLE_W * 0.5, oy + TABLE_H * 0.49);
    ctx.scale(1.42, 0.84);
    const lampGlow = ctx.createRadialGradient(0, 0, 12, 0, 0, TABLE_H * 0.66);
    lampGlow.addColorStop(0, 'rgba(255, 255, 240, 0.28)');
    lampGlow.addColorStop(0.36, 'rgba(255, 255, 240, 0.15)');
    lampGlow.addColorStop(0.70, 'rgba(255, 255, 240, 0.04)');
    lampGlow.addColorStop(1, 'rgba(255, 255, 240, 0)');
    ctx.fillStyle = lampGlow;
    ctx.beginPath();
    ctx.arc(0, 0, TABLE_H * 0.66, 0, Math.PI * 2);
    ctx.fill();

    const lampCore = ctx.createRadialGradient(0, 0, 4, 0, 0, TABLE_H * 0.34);
    lampCore.addColorStop(0, 'rgba(255, 255, 255, 0.14)');
    lampCore.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = lampCore;
    ctx.beginPath();
    ctx.arc(0, 0, TABLE_H * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Fine baize micro-weave
    ctx.fillStyle = 'rgba(255, 255, 255, 0.022)';
    for (let x = ox; x < ox + TABLE_W; x += 5) {
      for (let y = oy; y < oy + TABLE_H; y += 5) {
        if (((x + y) & 7) === 0) ctx.fillRect(x, y, 1.3, 1.3);
      }
    }

    // Subtle felt center emblem watermark
    ctx.save();
    ctx.translate(ox + TABLE_W * 0.5, oy + TABLE_H * 0.5);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.055)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, 0, 62, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.font = '800 17px "Be Vietnam Pro", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.watermarkLabel || '8 BALL POOL', 0, 0);
    ctx.restore();

    // Inner ambient occlusion shadow cast by cushions
    const topAO = ctx.createLinearGradient(0, oy, 0, oy + 22);
    topAO.addColorStop(0, 'rgba(0, 0, 0, 0.36)');
    topAO.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = topAO;
    ctx.fillRect(ox, oy, TABLE_W, 22);

    const botAO = ctx.createLinearGradient(0, oy + TABLE_H, 0, oy + TABLE_H - 20);
    botAO.addColorStop(0, 'rgba(0, 0, 0, 0.30)');
    botAO.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = botAO;
    ctx.fillRect(ox, oy + TABLE_H - 20, TABLE_W, 20);

    const leftAO = ctx.createLinearGradient(ox, 0, ox + 20, 0);
    leftAO.addColorStop(0, 'rgba(0, 0, 0, 0.32)');
    leftAO.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = leftAO;
    ctx.fillRect(ox, oy, 20, TABLE_H);

    const rightAO = ctx.createLinearGradient(ox + TABLE_W, 0, ox + TABLE_W - 20, 0);
    rightAO.addColorStop(0, 'rgba(0, 0, 0, 0.32)');
    rightAO.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = rightAO;
    ctx.fillRect(ox + TABLE_W - 20, oy, 20, TABLE_H);

    // 5. REGULATION MARKINGS (Head String & Foot Spot)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(ox + HEAD_STRING_X, oy);
    ctx.lineTo(ox + HEAD_STRING_X, oy + TABLE_H);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
    ctx.beginPath();
    ctx.arc(ox + HEAD_STRING_X, oy + TABLE_H / 2, 4.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(ox + FOOT_SPOT.x, oy + FOOT_SPOT.y, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(ox + FOOT_SPOT.x, oy + FOOT_SPOT.y, 8.5, 0, Math.PI * 2);
    ctx.stroke();

    // Finish felt base layer before drawing pocket wells & 3D cushions
    ctx.restore();

    // 6. HARDWARE PLATES (for classic chrome style) & SCULPTED LEATHER POCKETS
    if (theme.railArt === 'classic') {
      this._drawPocketHardware(ctx, ox, oy);
    }

    this._drawPockets(ctx, ox, oy, theme);

    // 7. DIRECTIONAL 3D BEVELED MITERED CUSHIONS framing pocket jaws cleanly
    ctx.save();
    this._roundRect(ctx, ox - 20, oy - 20, TABLE_W + 40, TABLE_H + 40, 20);
    ctx.clip();
    this._drawCushionPieces(ctx, ox, oy, theme);
    ctx.restore();

    // 8. INLAID DIAMOND SIGHTS OR SYDNEY PEARL DOME STUDS
    if (theme.railArt !== 'sydney') {
      this._drawDiamondSights(ctx, ox, oy);
    } else {
      this._drawSydneySightDots(ctx, ox, oy);
    }

    ctx.restore();
  }

  _drawPearlStud(ctx, sx, sy, r = 3.2) {
    ctx.save();
    ctx.fillStyle = 'rgba(18, 6, 2, 0.72)';
    ctx.beginPath();
    ctx.arc(sx, sy, r + 1.0, 0, Math.PI * 2);
    ctx.fill();

    const g = ctx.createRadialGradient(sx - r * 0.35, sy - r * 0.35, r * 0.1, sx, sy, r);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.45, '#e2e8f0');
    g.addColorStop(0.82, '#94a3b8');
    g.addColorStop(1, '#475569');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawPockets(ctx, ox, oy, theme) {
    const isSydney = theme.railArt === 'sydney';
    // Only draw the wooden collar & specular lip along the rail-facing arc (never across green pocket mouth)
    const railArcs = [
      [Math.PI * 0.62, Math.PI * 1.88],  // 0: Top-Left
      [Math.PI * 0.96, Math.PI * 2.04],  // 1: Top-Side
      [Math.PI * 1.12, Math.PI * 2.38],  // 2: Top-Right
      [Math.PI * 0.12, Math.PI * 1.38],  // 3: Bottom-Left
      [-Math.PI * 0.04, Math.PI * 1.04], // 4: Bottom-Side
      [-Math.PI * 0.38, Math.PI * 0.88], // 5: Bottom-Right
    ];

    for (let i = 0; i < POCKETS.length; i++) {
      const p = POCKETS[i];
      const px = ox + p.x;
      const py = oy + p.y;
      const vr = p.visualR;
      const [a0, a1] = railArcs[i];

      // Sculpted outer wood/slate collar lip wrapping ONLY around the wood-facing rail arc
      ctx.save();
      const lipGrad = ctx.createLinearGradient(px - vr, py - vr, px + vr, py + vr);
      if (isSydney) {
        lipGrad.addColorStop(0, '#f3ca84');
        lipGrad.addColorStop(0.5, '#ba6d24');
        lipGrad.addColorStop(1, '#4e2107');
      } else {
        lipGrad.addColorStop(0, '#475569');
        lipGrad.addColorStop(1, '#0f172a');
      }
      ctx.beginPath();
      ctx.arc(px, py, vr + 5.2, a0, a1);
      ctx.arc(px, py, vr - 1.0, a1, a0, true);
      ctx.closePath();
      ctx.fillStyle = lipGrad;
      ctx.fill();

      // Recessed inner dark groove separating wood collar from leather cup
      ctx.beginPath();
      ctx.arc(px, py, vr + 2.0, a0, a1);
      ctx.arc(px, py, vr - 0.5, a1, a0, true);
      ctx.closePath();
      ctx.fillStyle = isSydney ? '#290704' : '#090b10';
      ctx.fill();

      // Deep burgundy/mahogany leather well transitioning cleanly into pitch-black pocket drop
      const towardCenterX = p.x < TABLE_W * 0.5 ? 1 : (p.x > TABLE_W * 0.5 ? -1 : 0);
      const towardCenterY = p.y < TABLE_H * 0.5 ? 1 : -1;
      const holeCx = px + towardCenterX * vr * 0.32;
      const holeCy = py + towardCenterY * vr * 0.32;
      const cupGrad = ctx.createRadialGradient(holeCx, holeCy, vr * 0.16, px, py, vr + 1);
      if (isSydney) {
        cupGrad.addColorStop(0, '#000000');
        cupGrad.addColorStop(0.45, '#070102');
        cupGrad.addColorStop(0.76, '#2e0406');
        cupGrad.addColorStop(1, '#580a0b');
      } else {
        cupGrad.addColorStop(0, '#000000');
        cupGrad.addColorStop(0.65, '#090b10');
        cupGrad.addColorStop(1, '#1f2430');
      }
      ctx.beginPath();
      ctx.arc(px, py, vr, 0, Math.PI * 2);
      ctx.fillStyle = cupGrad;
      ctx.fill();

      // Soft recessed shadow crescent under outer rail overhang
      ctx.clip();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.80)';
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.arc(px + towardCenterX * 2.5, py + towardCenterY * 2.5, vr - 0.4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Crisp thin outer lip highlight arc along wood trim only
      ctx.strokeStyle = isSydney ? 'rgba(255, 240, 200, 0.32)' : 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(px, py, vr + 4.8, a0, a1);
      ctx.stroke();
    }
  }

  // Ornate Sydney Emerald Rail Art (dot-art medallions + golden waves + tribal bands + lizards!)
  _drawSydneyOrnateRails(ctx, ox, oy) {
    const topBandY = oy - RAIL_THICK + 9;
    const botBandY = oy + TABLE_H + 17;
    const bandH = RAIL_THICK - 26; // ~32px high

    const drawHorizontalArtPanel = (x, y, w) => {
      ctx.save();
      this._roundRect(ctx, x, y, w, bandH, 6);
      const bg = ctx.createLinearGradient(x, y, x, y + bandH);
      bg.addColorStop(0, '#6e2112');
      bg.addColorStop(0.5, '#521509');
      bg.addColorStop(1, '#3b0e05');
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.strokeStyle = '#e7b56c';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.clip();

      // White geometric end bands
      for (const ex of [x + 4, x + w - 18]) {
        ctx.fillStyle = '#1f0b05';
        ctx.fillRect(ex, y, 14, bandH);
        ctx.strokeStyle = '#f8f2dc';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(ex + 3, y); ctx.lineTo(ex + 3, y + bandH);
        ctx.moveTo(ex + 11, y); ctx.lineTo(ex + 11, y + bandH);
        ctx.stroke();
      }

      // Golden dotted wave arc along the panel
      const waveStart = x + 22;
      const waveEnd = x + w - 22;
      for (let wx = waveStart; wx <= waveEnd; wx += 7) {
        const t = (wx - waveStart) / (waveEnd - waveStart);
        const wy1 = y + bandH * 0.5 + Math.sin(t * Math.PI * 4) * (bandH * 0.32);
        const wy2 = y + bandH * 0.5 - Math.sin(t * Math.PI * 4) * (bandH * 0.32);
        ctx.fillStyle = '#fcd34d';
        ctx.beginPath(); ctx.arc(wx, wy1, 1.3, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath(); ctx.arc(wx, wy2, 1.1, 0, Math.PI * 2); ctx.fill();
      }

      // 3 Aboriginal Concentric Dot Medallions with inlaid 3D silver-pearl studs
      for (let m = 0; m < 3; m++) {
        const mx = x + w * (0.22 + m * 0.28);
        const my = y + bandH * 0.5;
        ctx.fillStyle = '#1c0904';
        ctx.beginPath(); ctx.arc(mx, my, 13, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#b91c1c';
        ctx.beginPath(); ctx.arc(mx, my, 7.5, 0, Math.PI * 2); ctx.fill();

        // Concentric dot ring
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2;
          ctx.fillStyle = k % 2 === 0 ? '#fef3c7' : '#fb923c';
          ctx.beginPath();
          ctx.arc(mx + Math.cos(a) * 10.5, my + Math.sin(a) * 10.5, 1.3, 0, Math.PI * 2);
          ctx.fill();
        }
        this._drawPearlStud(ctx, mx, my, 3.0);
      }
      ctx.restore();
    };

    // 4 Horizontal Inlay Panels
    drawHorizontalArtPanel(ox + 48, topBandY, TABLE_W / 2 - 86);
    drawHorizontalArtPanel(ox + TABLE_W / 2 + 38, topBandY, TABLE_W / 2 - 86);
    drawHorizontalArtPanel(ox + 48, botBandY, TABLE_W / 2 - 86);
    drawHorizontalArtPanel(ox + TABLE_W / 2 + 38, botBandY, TABLE_W / 2 - 86);

    // 2 Vertical Left & Right Panels with Tribal Endcaps & Artisan Lizards!
    const drawVerticalLizardPanel = (px, py, pw, ph, facingRight) => {
      ctx.save();
      this._roundRect(ctx, px, py, pw, ph, 6);
      const bg = ctx.createLinearGradient(px, py, px + pw, py);
      bg.addColorStop(0, '#d8aa6a');
      bg.addColorStop(0.5, '#eed29d');
      bg.addColorStop(1, '#c4914e');
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.strokeStyle = '#5c2a0b';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.clip();

      // Top & bottom tribal crimson/black/white striped caps
      const drawTribalCap = (cy) => {
        ctx.fillStyle = '#290d07';
        ctx.fillRect(px, cy, pw, 42);
        ctx.fillStyle = '#b91c1c';
        ctx.fillRect(px, cy + 8, pw, 8);
        ctx.fillRect(px, cy + 26, pw, 8);
        ctx.fillStyle = '#fef3c7';
        for (let sx = px + 4; sx < px + pw - 2; sx += 7) {
          ctx.fillRect(sx, cy + 2, 3, 4);
          ctx.fillRect(sx, cy + 36, 3, 4);
        }
        // Zig-zag white divider
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let zx = px; zx <= px + pw; zx += 5) {
          const zy = cy + 21 + ((Math.round((zx - px) / 5) % 2 === 0) ? -3 : 3);
          if (zx === px) ctx.moveTo(zx, zy);
          else ctx.lineTo(zx, zy);
        }
        ctx.stroke();
      };
      drawTribalCap(py);
      drawTribalCap(py + ph - 42);

      // Stylized Artisan Gecko / Lizard centerpiece!
      const cx = px + pw * 0.5;
      const cy = py + ph * 0.5;
      ctx.save();
      ctx.translate(cx, cy);
      if (!facingRight) ctx.scale(-1, 1);

      // S-curved body & tail
      ctx.strokeStyle = '#1f120b';
      ctx.lineWidth = 7.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, -68);
      ctx.bezierCurveTo(-5, -30, 6, 10, -2, 55);
      ctx.bezierCurveTo(-8, 82, 7, 105, -3, 128);
      ctx.stroke();

      // 4 splayed legs
      ctx.lineWidth = 3.2;
      const legs = [[-4, -40, -12, -52], [4, -40, 12, -52], [-3, 16, -12, 28], [3, 16, 12, 28]];
      for (const [x1, y1, x2, y2] of legs) {
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      }

      // Lizard Head
      ctx.fillStyle = '#1f120b';
      ctx.beginPath();
      ctx.ellipse(0, -76, 6.5, 11, 0, 0, Math.PI * 2);
      ctx.fill();

      // Crimson spine & ivory Aboriginal dots
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(0, -62);
      ctx.bezierCurveTo(-4, -30, 4, 10, -2, 52);
      ctx.stroke();

      for (let dy = -78; dy <= 118; dy += 11) {
        ctx.fillStyle = dy % 22 === 0 ? '#fef3c7' : '#facc15';
        ctx.beginPath(); ctx.arc(0, dy, 1.3, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();

      ctx.restore();
    };

    const panelW = RAIL_THICK - 26;
    drawVerticalLizardPanel(ox - RAIL_THICK + 9, oy + 48, panelW, TABLE_H - 96, true);
    drawVerticalLizardPanel(ox + TABLE_W + 17, oy + 48, panelW, TABLE_H - 96, false);
  }

  _drawSydneySightDots(ctx, ox, oy) {
    const railMidOffset = RAIL_THICK * 0.56;
    const xPositions = [
      TABLE_W * 0.125, TABLE_W * 0.25, TABLE_W * 0.375,
      TABLE_W * 0.625, TABLE_W * 0.75, TABLE_W * 0.875,
    ];
    for (const xp of xPositions) {
      for (const py of [oy - railMidOffset, oy + TABLE_H + railMidOffset]) {
        this._drawPearlStud(ctx, ox + xp, py, 2.5);
      }
    }
    for (const yp of [TABLE_H * 0.22, TABLE_H * 0.78]) {
      this._drawPearlStud(ctx, ox - railMidOffset, oy + yp, 2.8);
      this._drawPearlStud(ctx, ox + TABLE_W + railMidOffset, oy + yp, 2.8);
    }
  }

  _drawSakuraOrnateRails(ctx, ox, oy) {
    const drawBlossom = (bx, by, r = 6) => {
      ctx.save();
      ctx.translate(bx, by);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        ctx.fillStyle = i % 2 === 0 ? '#fff1f2' : '#fbcfe8';
        ctx.beginPath();
        ctx.ellipse(Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55, r * 0.45, r * 0.32, a, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#fde047';
      ctx.beginPath(); ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    };
    for (let x = ox + 75; x < ox + TABLE_W - 60; x += 110) {
      if (Math.abs(x - (ox + TABLE_W / 2)) < 50) continue;
      drawBlossom(x, oy - RAIL_THICK * 0.52, 7.5);
      drawBlossom(x, oy + TABLE_H + RAIL_THICK * 0.52, 7.5);
    }
    for (let y = oy + 85; y < oy + TABLE_H - 70; y += 110) {
      drawBlossom(ox - RAIL_THICK * 0.52, y, 7.5);
      drawBlossom(ox + TABLE_W + RAIL_THICK * 0.52, y, 7.5);
    }
  }

  _drawCrimsonFiligreeRails(ctx, ox, oy) {
    ctx.save();
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.45)';
    ctx.lineWidth = 1.6;
    this._roundRect(ctx, ox - RAIL_THICK + 12, oy - RAIL_THICK + 12, TABLE_W + (RAIL_THICK - 12) * 2, TABLE_H + (RAIL_THICK - 12) * 2, 24);
    ctx.stroke();
    ctx.restore();
  }

  _drawBallReturnRackFrame(ctx, ox, oy) {
    const railRightX = ox + TABLE_W + RAIL_THICK;
    const chuteW = 30;
    const chuteX = CHUTE_X - chuteW / 2;

    ctx.save();
    for (let i = 0; i < 3; i++) {
      const offset = i * 9;
      const startY = oy + 26 + offset;
      const turnX = CHUTE_X - 10 + i * 7;
      const endY = CHUTE_TOP_Y + i * 16;

      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 4.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(railRightX - 6, startY);
      ctx.lineTo(turnX - 14, startY);
      ctx.quadraticCurveTo(turnX, startY, turnX, startY + 14);
      ctx.lineTo(turnX, endY);
      ctx.stroke();

      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 2.4;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }

    this._roundRect(ctx, chuteX - 5, CHUTE_TOP_Y - 14, chuteW + 10, CHUTE_BOT_Y - CHUTE_TOP_Y + 30, 14);
    const frameG = ctx.createLinearGradient(chuteX - 5, 0, chuteX + chuteW + 5, 0);
    frameG.addColorStop(0, '#475569');
    frameG.addColorStop(0.5, '#cbd5e1');
    frameG.addColorStop(1, '#334155');
    ctx.fillStyle = frameG;
    ctx.fill();

    this._roundRect(ctx, chuteX - 1, CHUTE_TOP_Y - 10, chuteW + 2, CHUTE_BOT_Y - CHUTE_TOP_Y + 22, 10);
    ctx.fillStyle = '#070b14';
    ctx.fill();

    ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(CHUTE_X - 9, CHUTE_TOP_Y);
    ctx.lineTo(CHUTE_X - 9, CHUTE_BOT_Y + 6);
    ctx.moveTo(CHUTE_X + 9, CHUTE_TOP_Y);
    ctx.lineTo(CHUTE_X + 9, CHUTE_BOT_Y + 6);
    ctx.stroke();
    ctx.restore();
  }

  _drawCushionPieces(ctx, ox, oy, theme) {
    const W = TABLE_W;
    const H = TABLE_H;
    const cg = CORNER_GAP;
    const sg = SIDE_GAP;
    const d = 18;
    const cm = 18; // crisp 45-degree corner pocket jaw miter
    const sm = 6;  // crisp angled side pocket throat facing

    const pieces = [
      // Top-left, Top-right
      { poly: [[ox + cg - cm, oy - d], [ox + W / 2 - sg + sm, oy - d], [ox + W / 2 - sg, oy], [ox + cg, oy]], col: theme.cushion, gFrom: [0, oy - d], gTo: [0, oy], nosP: [[ox + cg, oy], [ox + W / 2 - sg, oy]] },
      { poly: [[ox + W / 2 + sg - sm, oy - d], [ox + W - cg + cm, oy - d], [ox + W - cg, oy], [ox + W / 2 + sg, oy]], col: theme.cushion, gFrom: [0, oy - d], gTo: [0, oy], nosP: [[ox + W / 2 + sg, oy], [ox + W - cg, oy]] },
      // Bottom-left, Bottom-right
      { poly: [[ox + cg, oy + H], [ox + W / 2 - sg, oy + H], [ox + W / 2 - sg + sm, oy + H + d], [ox + cg - cm, oy + H + d]], col: theme.cushionLight || theme.cushion, gFrom: [0, oy + H], gTo: [0, oy + H + d], nosP: [[ox + cg, oy + H], [ox + W / 2 - sg, oy + H]] },
      { poly: [[ox + W / 2 + sg, oy + H], [ox + W - cg, oy + H], [ox + W - cg + cm, oy + H + d], [ox + W / 2 + sg - sm, oy + H + d]], col: theme.cushionLight || theme.cushion, gFrom: [0, oy + H], gTo: [0, oy + H + d], nosP: [[ox + W / 2 + sg, oy + H], [ox + W - cg, oy + H]] },
      // Left, Right
      { poly: [[ox - d, oy + cg - cm], [ox, oy + cg], [ox, oy + H - cg], [ox - d, oy + H - cg + cm]], col: theme.cushionDark || theme.cushion, gFrom: [ox - d, 0], gTo: [ox, 0], nosP: [[ox, oy + cg], [ox, oy + H - cg]] },
      { poly: [[ox + W, oy + cg], [ox + W + d, oy + cg - cm], [ox + W + d, oy + H - cg + cm], [ox + W, oy + H - cg]], col: theme.cushionDark || theme.cushion, gFrom: [ox + W, 0], gTo: [ox + W + d, 0], nosP: [[ox + W, oy + cg], [ox + W, oy + H - cg]] },
    ];

    for (const piece of pieces) {
      const { poly, col, gFrom, gTo, nosP } = piece;
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.58)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 3.5;
      ctx.beginPath();
      ctx.moveTo(poly[0][0], poly[0][1]);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0], poly[i][1]);
      ctx.closePath();

      const cGrad = ctx.createLinearGradient(gFrom[0], gFrom[1], gTo[0], gTo[1]);
      cGrad.addColorStop(0, theme.cushionDark || col);
      cGrad.addColorStop(0.35, col);
      cGrad.addColorStop(0.84, theme.cushionLight || col);
      cGrad.addColorStop(1, col);
      ctx.fillStyle = cGrad;
      ctx.fill();
      ctx.restore();

      // Lit chamfered bevel nose ridge matching overhead spotlight
      ctx.save();
      ctx.strokeStyle = theme.cushionHighlight;
      ctx.globalAlpha = 0.58;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(nosP[0][0], nosP[0][1]);
      ctx.lineTo(nosP[1][0], nosP[1][1]);
      ctx.stroke();

      // Crisp dark mitered jaw edge outlines
      ctx.globalAlpha = 0.42;
      ctx.strokeStyle = '#021a0b';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(poly[0][0], poly[0][1]);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0], poly[i][1]);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawPocketHardware(ctx, ox, oy) {
    const outerX = ox - RAIL_THICK;
    const outerY = oy - RAIL_THICK;
    const outerW = TABLE_W + RAIL_THICK * 2;
    const outerH = TABLE_H + RAIL_THICK * 2;

    const drawRivet = (rx, ry) => {
      ctx.beginPath(); ctx.arc(rx, ry, 2.3, 0, Math.PI * 2); ctx.fillStyle = '#334155'; ctx.fill();
      ctx.beginPath(); ctx.arc(rx - 0.5, ry - 0.5, 1.1, 0, Math.PI * 2); ctx.fillStyle = '#e2e8f0'; ctx.fill();
    };

    const drawCornerPlate = (cx, cy, sx, sy) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(sx, sy);
      ctx.beginPath();
      ctx.moveTo(0, 32); ctx.quadraticCurveTo(0, 0, 32, 0);
      ctx.lineTo(76, 0); ctx.lineTo(66, 36); ctx.lineTo(38, 36); ctx.lineTo(36, 66); ctx.lineTo(0, 76);
      ctx.closePath();
      const g = ctx.createLinearGradient(0, 0, 72, 72);
      g.addColorStop(0, '#f8fafc'); g.addColorStop(0.38, '#cbd5e1'); g.addColorStop(0.75, '#7c8798'); g.addColorStop(1, '#475569');
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.52)'; ctx.lineWidth = 1.6; ctx.stroke();
      drawRivet(61, 14); drawRivet(14, 61);
      ctx.restore();
    };

    drawCornerPlate(outerX, outerY, 1, 1);
    drawCornerPlate(outerX + outerW, outerY, -1, 1);
    drawCornerPlate(outerX, outerY + outerH, 1, -1);
    drawCornerPlate(outerX + outerW, outerY + outerH, -1, -1);

    const drawSidePlate = (cx, cy, isTop) => {
      ctx.save();
      ctx.translate(cx, cy);
      const yDir = isTop ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(-42, 0); ctx.lineTo(42, 0); ctx.lineTo(36, 32 * yDir); ctx.lineTo(-36, 32 * yDir);
      ctx.closePath();
      const g = ctx.createLinearGradient(-40, 0, 40, 32 * yDir);
      g.addColorStop(0, '#94a3b8'); g.addColorStop(0.5, '#f1f5f9'); g.addColorStop(1, '#475569');
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 1.4; ctx.stroke();
      drawRivet(-28, 12 * yDir); drawRivet(28, 12 * yDir);
      ctx.restore();
    };

    drawSidePlate(ox + TABLE_W / 2, outerY, true);
    drawSidePlate(ox + TABLE_W / 2, outerY + outerH, false);
  }

  _drawDiamondSights(ctx, ox, oy) {
    const railMidOffset = RAIL_THICK * 0.56;
    const xPositions = [
      TABLE_W * 0.125, TABLE_W * 0.25, TABLE_W * 0.375,
      TABLE_W * 0.625, TABLE_W * 0.75, TABLE_W * 0.875,
    ];
    const yPositions = [TABLE_H * 0.25, TABLE_H * 0.5, TABLE_H * 0.75];

    const drawDiamond = (dx, dy) => {
      ctx.save();
      ctx.translate(dx, dy);
      ctx.beginPath();
      ctx.moveTo(0, -4.8); ctx.lineTo(4.0, 0); ctx.lineTo(0, 4.8); ctx.lineTo(-4.0, 0);
      ctx.closePath();
      ctx.fillStyle = '#fcfaf2'; ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 0.9; ctx.stroke();
      ctx.restore();
    };

    for (const xp of xPositions) {
      drawDiamond(ox + xp, oy - railMidOffset);
      drawDiamond(ox + xp, oy + TABLE_H + railMidOffset);
    }
    for (const yp of yPositions) {
      drawDiamond(ox - railMidOffset, oy + yp);
      drawDiamond(ox + TABLE_W + railMidOffset, oy + yp);
    }
  }

  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  render(renderState) {
    this._ensureStaticCache();
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeTimer > 0) {
      shakeX = (Math.random() - 0.5) * this.shakeAmp * (this.shakeTimer / 0.22);
      shakeY = (Math.random() - 0.5) * this.shakeAmp * (this.shakeTimer / 0.22);
    }

    ctx.scale(this.dpr, this.dpr);
    ctx.translate(this.offsetX + shakeX, this.offsetY + shakeY);

    ctx.drawImage(
      this.staticCanvas,
      0, 0, this.staticCanvas.width, this.staticCanvas.height,
      0, 0, SCENE_W * this.scale, SCENE_H * this.scale
    );

    ctx.scale(this.scale, this.scale);

    const ox = TABLE_ORIGIN_X;
    const oy = TABLE_ORIGIN_Y;
    const {
      balls,
      prevBalls,
      renderAlpha = 1,
      matchState,
      aimAngle,
      power,
      isDraggingPower,
      aimPreview,
      showGuidelines,
      cueSkinId,
      canInteract,
      ballInHandHover,
      isPlacingCueBall,
      pocketHistory,
      nowMs,
      isMoving,
      cueThrustAnim,
    } = renderState;

    const alpha = isMoving && prevBalls ? Math.max(0, Math.min(1, renderAlpha)) : 1;
    const renderPos = new Array(balls.length);
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (alpha < 1 && prevBalls[i] && prevBalls[i].id === b.id && !b.pocketed && !prevBalls[i].pocketed) {
        const pb = prevBalls[i];
        const dotQ = pb.qw * b.qw + pb.qx * b.qx + pb.qy * b.qy + pb.qz * b.qz;
        const sgn = dotQ < 0 ? -1 : 1;
        const nqw = pb.qw + (b.qw * sgn - pb.qw) * alpha;
        const nqx = pb.qx + (b.qx * sgn - pb.qx) * alpha;
        const nqy = pb.qy + (b.qy * sgn - pb.qy) * alpha;
        const nqz = pb.qz + (b.qz * sgn - pb.qz) * alpha;
        const qNorm = Math.hypot(nqw, nqx, nqy, nqz) || 1;
        renderPos[i] = {
          id: b.id,
          x: pb.x + (b.x - pb.x) * alpha,
          y: pb.y + (b.y - pb.y) * alpha,
          qw: nqw / qNorm,
          qx: nqx / qNorm,
          qy: nqy / qNorm,
          qz: nqz / qNorm,
          pocketed: false,
        };
      } else {
        renderPos[i] = b;
      }
    }

    if (matchState.ballInHand && matchState.kitchenOnly && !isMoving) {
      ctx.save();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(ox, oy, HEAD_STRING_X, TABLE_H);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.setLineDash([7, 6]);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(ox + HEAD_STRING_X, oy);
      ctx.lineTo(ox + HEAD_STRING_X, oy + TABLE_H);
      ctx.stroke();
      ctx.restore();
    }

    if (renderState.needsCallPocket && !isMoving) {
      this._drawPocketCallOverlays(ctx, ox, oy, matchState.calledPocket, nowMs);
    }

    if (matchState.gameType === '9ball' && !isMoving) {
      const lowestId = getLowestBallId(balls);
      if (lowestId !== null) {
        const target = getBall(balls, lowestId);
        if (target && !target.pocketed) {
          const pulse = 0.65 + 0.35 * Math.sin(nowMs * 0.006);
          ctx.save();
          ctx.strokeStyle = `rgba(250, 204, 21, ${0.5 + 0.4 * pulse})`;
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.arc(ox + target.x, oy + target.y, BALL_R + 5.5 + pulse * 1.5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    this._drawBallReturnTray(ctx, pocketHistory || []);

    // Soft feathered ambient + directional ball shadows via pre-baked sprite
    const shHalf = BALL_R * (48 / 30);
    for (let i = 0; i < renderPos.length; i++) {
      const rb = renderPos[i];
      if (rb.pocketed) continue;
      ctx.drawImage(this.ballShadowSprite, ox + rb.x - shHalf, oy + rb.y - shHalf, shHalf * 2, shHalf * 2);
    }

    // Active balls & clipped pocket-drop gravity animations
    for (let i = 0; i < renderPos.length; i++) {
      const rb = renderPos[i];
      if (rb.pocketed) {
        if (rb.dropAnim > 0 && rb.dropAnim < 1 && rb.pocketIndex >= 0) {
          const pk = POCKETS[rb.pocketIndex];
          const t = 1 - Math.pow(1 - rb.dropAnim, 2);
          const bx = ox + rb.x + (pk.x - rb.x) * t;
          const by = oy + rb.y + (pk.y - rb.y) * t;
          const rScale = Math.max(0.54, 1 - t * 0.44);
          ctx.save();
          ctx.beginPath();
          ctx.arc(ox + pk.x, oy + pk.y, pk.visualR + 1, 0, Math.PI * 2);
          ctx.clip();
          this._drawBall3D(ctx, rb, bx, by, BALL_R * rScale);
          // Sink progressively into dark pocket well shadow
          ctx.fillStyle = `rgba(0, 0, 0, ${(t * 0.80).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(bx, by, BALL_R * rScale + 0.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        continue;
      }
      this._drawBall3D(ctx, rb, ox + rb.x, oy + rb.y, BALL_R);
    }

    const cue = getBall(balls, 0);
    if (matchState.ballInHand && cue && !cue.pocketed && !isMoving) {
      const px = ballInHandHover ? ballInHandHover.x : cue.x;
      const py = ballInHandHover ? ballInHandHover.y : cue.y;
      const valid = isValidCueBallPosition(balls, px, py, matchState.kitchenOnly);
      const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.008);

      ctx.save();
      ctx.strokeStyle = valid ? `rgba(74, 222, 128, ${0.75 + 0.25 * pulse})` : 'rgba(248, 113, 113, 0.95)';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(ox + px, oy + py, BALL_R + 7 + (isPlacingCueBall ? 4 : 0), 0, Math.PI * 2);
      ctx.stroke();

      if (canInteract && !isPlacingCueBall) {
        ctx.fillStyle = 'rgba(74, 222, 128, 0.9)';
        const arrowDist = BALL_R + 13 + pulse * 2;
        for (let k = 0; k < 4; k++) {
          const a = (k * Math.PI) / 2;
          ctx.save();
          ctx.translate(ox + px + Math.cos(a) * arrowDist, oy + py + Math.sin(a) * arrowDist);
          ctx.rotate(a);
          ctx.beginPath();
          ctx.moveTo(5.5, 0); ctx.lineTo(-3, -4); ctx.lineTo(-3, 4);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }
      ctx.restore();
    }

    if (!isMoving && (!cueThrustAnim || !cueThrustAnim.active) && cue && !cue.pocketed && !isPlacingCueBall && showGuidelines && aimPreview) {
      this._drawAimGuidelines(ctx, ox, oy, cue, aimPreview, cueSkinId, nowMs);
    }

    const thrustActive = cueThrustAnim && cueThrustAnim.active;
    if ((!isMoving || thrustActive) && cue && !cue.pocketed && !isPlacingCueBall && (renderState.showCue || thrustActive)) {
      let pullback = renderState.cuePullback ?? (isDraggingPower ? power * 96 : 0);
      let drawAngle = aimAngle;
      let drawCueSkinId = cueSkinId;
      let drawOriginX = cue.x;
      let drawOriginY = cue.y;
      let fadeAlpha = 1;

      if (thrustActive) {
        drawAngle = cueThrustAnim.angle;
        drawCueSkinId = cueThrustAnim.cueSkinId || cueSkinId;
        drawOriginX = cueThrustAnim.impactX ?? cue.x;
        drawOriginY = cueThrustAnim.impactY ?? cue.y;
        const p = cueThrustAnim.progress;
        const hitFrac = 0.38;
        if (p <= hitFrac) {
          const t = Math.pow(p / hitFrac, 3);
          pullback = cueThrustAnim.startPullback * (1 - t) - 7 * t;
        } else {
          const ft = Math.min(1, (p - hitFrac) / (1 - hitFrac));
          const easeOut = 1 - Math.pow(1 - ft, 2.6);
          pullback = -7 - easeOut * 13;
          fadeAlpha = 1 - easeOut * 0.92;
        }
      }

      if (fadeAlpha < 1) ctx.save();
      if (fadeAlpha < 1) ctx.globalAlpha = fadeAlpha;
      this._drawCueStick(ctx, ox + drawOriginX, oy + drawOriginY, drawAngle, pullback, drawCueSkinId, nowMs);
      if (fadeAlpha < 1) ctx.restore();
    }

    // Crisp subtle expanding collision impact rings
    for (let i = 0; i < this.impactRings.length; i++) {
      const ir = this.impactRings[i];
      ctx.save();
      ctx.globalAlpha = Math.max(0, (ir.life / ir.maxLife) * 0.42);
      ctx.strokeStyle = ir.color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(ox + ir.x, oy + ir.y, ir.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(ox + p.x, oy + p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  _drawPocketCallOverlays(ctx, ox, oy, calledPocket, nowMs) {
    const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.008);
    for (let i = 0; i < POCKETS.length; i++) {
      const p = POCKETS[i];
      const px = ox + p.x;
      const py = oy + p.y;
      const isSelected = calledPocket === i;

      ctx.save();
      ctx.beginPath();
      ctx.arc(px, py, p.visualR + (isSelected ? 5 : 2 + pulse * 3), 0, Math.PI * 2);
      ctx.strokeStyle = isSelected ? '#4ade80' : `rgba(250, 204, 21, ${0.6 + 0.35 * pulse})`;
      ctx.lineWidth = isSelected ? 4 : 2.6;
      ctx.stroke();

      if (isSelected) {
        ctx.fillStyle = 'rgba(74, 222, 128, 0.25)';
        ctx.fill();
      }
      ctx.restore();
    }
  }

  _drawAimGuidelines(ctx, ox, oy, cue, preview, cueSkinId, nowMs) {
    const cx = ox + cue.x;
    const cy = oy + cue.y;
    const gx = ox + preview.ghostX;
    const gy = oy + preview.ghostY;
    const resolvedId = resolveCueSkinId(cueSkinId);
    const isBopBop = resolvedId === 'bopbopSupreme';
    const isLaser = resolvedId === 'laserSniper';
    const isPrism = resolvedId === 'bankPhantom';
    const isDragon = resolvedId === 'royalDragon';
    const isTitan = resolvedId === 'titanBreaker';
    const mobileBoost = Math.max(1.0, Math.min(2.15, 0.94 / Math.max(0.35, this.scale)));

    const strokeGlassLine = (drawPath, width, color) => {
      ctx.strokeStyle = isBopBop
        ? 'rgba(49, 10, 92, 0.85)'
        : (isLaser ? 'rgba(8, 51, 68, 0.85)' : 'rgba(0, 0, 0, 0.84)');
      ctx.lineWidth = width + 2.8 * mobileBoost;
      drawPath();
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      drawPath();
      ctx.stroke();
    };

    const coreColor = isBopBop
      ? `hsl(${(nowMs * 0.09) % 360}, 94%, 82%)`
      : (isLaser ? 'rgba(103, 232, 249, 0.98)' : (isDragon ? 'rgba(253, 224, 71, 0.96)' : (isTitan ? 'rgba(253, 186, 116, 0.96)' : 'rgba(248, 250, 252, 0.98)')));

    ctx.save();
    ctx.lineCap = 'round';

    if (preview.hitBallId !== null && !preview.legal) {
      strokeGlassLine(() => {
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(gx, gy);
      }, 2.6 * mobileBoost, 'rgba(255, 255, 255, 0.9)');

      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 3.5 * mobileBoost;
      ctx.beginPath(); ctx.arc(gx, gy, BALL_R, 0, Math.PI * 2); ctx.stroke();

      const xr = BALL_R * 0.52;
      ctx.beginPath();
      ctx.moveTo(gx - xr, gy - xr); ctx.lineTo(gx + xr, gy + xr);
      ctx.moveTo(gx + xr, gy - xr); ctx.lineTo(gx - xr, gy + xr);
      ctx.stroke();
      ctx.restore();
      return;
    }

    strokeGlassLine(() => {
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(gx, gy);
    }, 2.8 * mobileBoost, coreColor);

    strokeGlassLine(() => {
      ctx.beginPath(); ctx.arc(gx, gy, BALL_R, 0, Math.PI * 2);
    }, 2.8 * mobileBoost, coreColor);

    if (isLaser || isBopBop) {
      ctx.strokeStyle = coreColor;
      ctx.lineWidth = 1.4 * mobileBoost;
      const cr = BALL_R * 0.45;
      ctx.beginPath();
      ctx.moveTo(gx - cr, gy); ctx.lineTo(gx + cr, gy);
      ctx.moveTo(gx, gy - cr); ctx.lineTo(gx, gy + cr);
      ctx.stroke();
    } else {
      ctx.fillStyle = coreColor;
      ctx.beginPath(); ctx.arc(gx, gy, 3.0 * Math.min(1.5, mobileBoost), 0, Math.PI * 2); ctx.fill();
    }

    if (preview.hitBallId !== null && preview.targetEnd) {
      strokeGlassLine(() => {
        ctx.beginPath();
        ctx.moveTo(ox + preview.hitBallX, oy + preview.hitBallY);
        ctx.lineTo(ox + preview.targetEnd.x, oy + preview.targetEnd.y);
      }, 3.2 * mobileBoost, coreColor);

      if (preview.cueDeflectEnd) {
        strokeGlassLine(() => {
          ctx.beginPath();
          ctx.moveTo(gx, gy);
          ctx.lineTo(ox + preview.cueDeflectEnd.x, oy + preview.cueDeflectEnd.y);
        }, 2.4 * mobileBoost, isLaser ? 'rgba(165, 243, 252, 0.94)' : 'rgba(255, 255, 255, 0.92)');
      }
    } else if (preview.railReflectEnd) {
      const bankColor = isPrism ? 'rgba(196, 181, 253, 0.98)' : (isBopBop ? coreColor : coreColor);
      ctx.setLineDash([8 * mobileBoost, 5.5 * mobileBoost]);
      strokeGlassLine(() => {
        ctx.beginPath();
        ctx.moveTo(gx, gy);
        ctx.lineTo(ox + preview.railReflectEnd.x, oy + preview.railReflectEnd.y);
      }, (isPrism ? 3.0 : 2.4) * mobileBoost, bankColor);
      if (isPrism || isBopBop) {
        ctx.setLineDash([]);
        ctx.fillStyle = bankColor;
        const ex = ox + preview.railReflectEnd.x;
        const ey = oy + preview.railReflectEnd.y;
        ctx.beginPath();
        ctx.moveTo(ex, ey - 4.5 * mobileBoost);
        ctx.lineTo(ex + 4.5 * mobileBoost, ey);
        ctx.lineTo(ex, ey + 4.5 * mobileBoost);
        ctx.lineTo(ex - 4.5 * mobileBoost, ey);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();
  }

  _drawCueStick(ctx, cx, cy, angle, pullbackPx, skinId, nowMs = 0) {
    const resolvedId = resolveCueSkinId(skinId);
    const skin = CUE_SKINS[resolvedId] || CUE_SKINS.classicMaple;
    const motif = skin.motif || 'classic';
    const tipGap = BALL_R + 7 + pullbackPx;
    const cueLen = 438;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle + Math.PI);

    // Subtle energy charge glow near tip when pulling back cue
    if (pullbackPx > 6) {
      const glowAlpha = Math.min(0.45, (pullbackPx / 96) * 0.42);
      const gg = ctx.createRadialGradient(tipGap + 4, 0, 1, tipGap + 4, 0, 18);
      gg.addColorStop(0, skin.fxColor || '#38bdf8');
      gg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.save();
      ctx.globalAlpha = glowAlpha;
      ctx.fillStyle = gg;
      ctx.beginPath();
      ctx.arc(tipGap + 4, 0, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Directional felt shadow
    ctx.save();
    ctx.translate(0, 7.5);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    ctx.beginPath();
    ctx.moveTo(tipGap, -2.5);
    ctx.lineTo(tipGap + cueLen, -6.6);
    ctx.lineTo(tipGap + cueLen, 6.6);
    ctx.lineTo(tipGap, 2.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Multi-layer chalked leather tip + carbon fiber pad + gleaming ferrule
    ctx.fillStyle = skin.tipColor || '#0284c7';
    ctx.fillRect(tipGap, -2.7, 5.5, 5.4);
    ctx.fillStyle = '#090d16';
    ctx.fillRect(tipGap + 5.5, -2.7, 1.8, 5.4);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(tipGap + 7.3, -2.8, 9.2, 5.6);

    // Precision tapered carbon / hardwood shaft
    ctx.fillStyle = skin.shaft;
    ctx.beginPath();
    ctx.moveTo(tipGap + 16.5, -2.8);
    ctx.lineTo(tipGap + 185, -4.4);
    ctx.lineTo(tipGap + 185, 4.4);
    ctx.lineTo(tipGap + 16.5, 2.8);
    ctx.closePath();
    ctx.fill();

    // CNC triple-ring metallic joint collar
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(tipGap + 185, -4.5, 3, 9);
    ctx.fillStyle = skin.ring || '#38bdf8';
    ctx.fillRect(tipGap + 188, -4.6, 3, 9.2);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(tipGap + 191, -4.5, 3, 9);

    // Forearm fill (iridescent prism spectrum for secret BopBop Supreme!)
    if (motif === 'bopbop') {
      const rg = ctx.createLinearGradient(tipGap + 194, 0, tipGap + 280, 0);
      rg.addColorStop(0, '#ec4899');
      rg.addColorStop(0.35, '#facc15');
      rg.addColorStop(0.68, '#22d3ee');
      rg.addColorStop(1, '#a855f7');
      ctx.fillStyle = rg;
    } else {
      ctx.fillStyle = skin.forearm;
    }
    ctx.beginPath();
    ctx.moveTo(tipGap + 194, -4.5);
    ctx.lineTo(tipGap + 280, -5.3);
    ctx.lineTo(tipGap + 280, 5.3);
    ctx.lineTo(tipGap + 194, 4.5);
    ctx.closePath();
    ctx.fill();

    // Double metallic inlay ring 1
    ctx.fillStyle = skin.ring;
    ctx.fillRect(tipGap + 280, -5.3, 3.5, 10.6);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(tipGap + 283.5, -5.3, 2, 10.6);
    ctx.fillStyle = skin.ring;
    ctx.fillRect(tipGap + 285.5, -5.4, 2.5, 10.8);

    // Ergonomic grip wrap
    ctx.fillStyle = skin.wrap;
    ctx.beginPath();
    ctx.moveTo(tipGap + 288, -5.4);
    ctx.lineTo(tipGap + 382, -6.1);
    ctx.lineTo(tipGap + 382, 6.1);
    ctx.lineTo(tipGap + 288, 5.4);
    ctx.closePath();
    ctx.fill();

    // Fine CNC joint collar 2 + butt sleeve
    ctx.fillStyle = skin.ring;
    ctx.fillRect(tipGap + 382, -6.1, 3.5, 12.2);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(tipGap + 385.5, -6.1, 2, 12.2);

    ctx.fillStyle = skin.butt;
    ctx.beginPath();
    ctx.moveTo(tipGap + 387.5, -6.1);
    ctx.lineTo(tipGap + cueLen, -6.6);
    ctx.lineTo(tipGap + cueLen, 6.6);
    ctx.lineTo(tipGap + 387.5, 6.1);
    ctx.closePath();
    ctx.fill();

    // Bespoke CNC & Energy Conduit Artwork along Shaft, Forearm & Wrap
    this._drawCueMotifDetails(ctx, tipGap, motif, skin, nowMs);

    // Rubber bumper
    ctx.fillStyle = '#090d16';
    ctx.fillRect(tipGap + cueLen, -5.8, 6.5, 11.6);

    // Cylindrical specular highlight
    const sheen = ctx.createLinearGradient(0, -6.5, 0, 6.5);
    sheen.addColorStop(0, 'rgba(255,255,255,0.48)');
    sheen.addColorStop(0.42, 'rgba(255,255,255,0.06)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.34)');
    ctx.fillStyle = sheen;
    ctx.beginPath();
    ctx.moveTo(tipGap + 6, -2.7);
    ctx.lineTo(tipGap + cueLen, -6.6);
    ctx.lineTo(tipGap + cueLen, 6.6);
    ctx.lineTo(tipGap + 6, 2.7);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  _drawCueMotifDetails(ctx, tipGap, motif, skin, nowMs) {
    if (motif === 'classic') {
      ctx.strokeStyle = skin.ring || '#38bdf8';
      ctx.lineWidth = 1.0;
      for (const px of [tipGap + 220, tipGap + 256]) {
        ctx.beginPath();
        ctx.moveTo(px - 8, 0); ctx.lineTo(px, -3.2); ctx.lineTo(px + 8, 0); ctx.lineTo(px, 3.2);
        ctx.closePath(); ctx.stroke();
      }
      ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
      ctx.fillRect(tipGap + 318, -5.6, 2.5, 11.2);
      ctx.fillRect(tipGap + 350, -5.8, 2.5, 11.6);
    } else if (motif === 'titan') {
      // Heavy orange kinetic rails & diamond vents
      ctx.fillStyle = '#f97316';
      ctx.fillRect(tipGap + 198, -4.5, 78, 1.7);
      ctx.fillRect(tipGap + 198, 2.8, 78, 1.7);
      ctx.fillStyle = '#fdba74';
      for (const dx of [218, 246]) {
        ctx.beginPath();
        ctx.moveTo(tipGap + dx - 6, 0); ctx.lineTo(tipGap + dx, -2.5);
        ctx.lineTo(tipGap + dx + 6, 0); ctx.lineTo(tipGap + dx, 2.5);
        ctx.closePath(); ctx.fill();
      }
      ctx.strokeStyle = '#f97316';
      ctx.lineWidth = 1.2;
      for (let gx = tipGap + 298; gx <= tipGap + 368; gx += 14) {
        ctx.beginPath(); ctx.moveTo(gx, -5.3); ctx.lineTo(gx + 5, 5.3); ctx.stroke();
      }
    } else if (motif === 'optic') {
      // Glowing cyan laser conduit & collimator nodes
      ctx.fillStyle = '#22d3ee';
      ctx.fillRect(tipGap + 30, -0.7, 150, 1.4);
      ctx.fillRect(tipGap + 198, -1.5, 78, 3.0);
      for (const nx of [216, 256]) {
        ctx.fillStyle = '#083344';
        ctx.beginPath(); ctx.arc(tipGap + nx, 0, 3.5, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#67e8f9'; ctx.lineWidth = 1.1; ctx.stroke();
        ctx.fillStyle = '#ecfeff';
        ctx.beginPath(); ctx.arc(tipGap + nx, 0, 1.2, 0, Math.PI * 2); ctx.fill();
      }
    } else if (motif === 'chrono') {
      // Emerald watch-dial horology rings & tick bands
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 1.2;
      for (const cx of [222, 256]) {
        ctx.beginPath(); ctx.arc(tipGap + cx, 0, 3.8, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(tipGap + cx, 0); ctx.lineTo(tipGap + cx, -2.8);
        ctx.moveTo(tipGap + cx, 0); ctx.lineTo(tipGap + cx + 2.4, 0.5);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(52, 211, 153, 0.45)';
      for (let gx = tipGap + 296; gx <= tipGap + 372; gx += 12) {
        ctx.fillRect(gx, -5.2, 2.2, 10.4);
      }
    } else if (motif === 'vortex') {
      // Helical plasma weave along shaft & forearm
      ctx.strokeStyle = '#c084fc';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let x = 0; x <= 78; x += 6) {
        const y = Math.sin(x * 0.24) * 3.1;
        if (x === 0) ctx.moveTo(tipGap + 198 + x, y);
        else ctx.lineTo(tipGap + 198 + x, y);
      }
      ctx.stroke();
      ctx.strokeStyle = '#e9d5ff';
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      for (let x = 0; x <= 78; x += 6) {
        const y = -Math.sin(x * 0.24) * 3.1;
        if (x === 0) ctx.moveTo(tipGap + 198 + x, y);
        else ctx.lineTo(tipGap + 198 + x, y);
      }
      ctx.stroke();
      ctx.fillStyle = '#c084fc';
      ctx.fillRect(tipGap + 318, -5.5, 4, 11);
      ctx.fillRect(tipGap + 350, -5.8, 4, 11.6);
    } else if (motif === 'prism') {
      // Faceted indigo prism diamonds & laser edge highlight
      ctx.fillStyle = '#818cf8';
      for (const px of [218, 256]) {
        ctx.beginPath();
        ctx.moveTo(tipGap + px - 12, 0); ctx.lineTo(tipGap + px, -4.0);
        ctx.lineTo(tipGap + px + 12, 0); ctx.lineTo(tipGap + px, 4.0);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#e0e7ff'; ctx.lineWidth = 0.8; ctx.stroke();
      }
      ctx.fillStyle = '#c7d2fe';
      ctx.fillRect(tipGap + 196, -0.5, 82, 1.0);
    } else if (motif === 'dragon') {
      // Sharp imperial gold chevron filigree
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.moveTo(tipGap + 198, 0); ctx.lineTo(tipGap + 234, -3.5);
      ctx.lineTo(tipGap + 226, 0); ctx.lineTo(tipGap + 234, 3.5);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#b91c1c';
      ctx.beginPath();
      ctx.moveTo(tipGap + 234, 0); ctx.lineTo(tipGap + 276, -3.8); ctx.lineTo(tipGap + 276, 3.8);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#fde047'; ctx.lineWidth = 0.9; ctx.stroke();
      ctx.fillStyle = '#eab308';
      ctx.fillRect(tipGap + 316, -5.6, 3, 11.2);
      ctx.fillRect(tipGap + 352, -5.9, 3, 11.8);
    } else if (motif === 'bopbop') {
      // Animated aurora plasma sparkles & diamond prism core
      const phase = nowMs * 0.0055;
      for (let i = 0; i < 5; i++) {
        const sx = tipGap + 32 + i * 68 + Math.sin(phase + i * 1.1) * 9;
        const sy = Math.sin(phase * 1.5 + i * 1.6) * 8.5;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(253, 224, 71, 0.9)' : 'rgba(103, 232, 249, 0.9)';
        ctx.beginPath(); ctx.arc(sx, sy, 1.8, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(tipGap + 224, 0); ctx.lineTo(tipGap + 238, -3.8);
      ctx.lineTo(tipGap + 252, 0); ctx.lineTo(tipGap + 238, 3.8);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#67e8f9';
      ctx.fillRect(tipGap + 320, -5.6, 4, 11.2);
    }
  }

  _drawBallReturnTray(ctx, pocketHistory) {
    const spacing = CHUTE_BALL_R * 2 + 1.5;
    for (let idx = 0; idx < pocketHistory.length; idx++) {
      const ballId = pocketHistory[idx];
      const targetY = CHUTE_BOT_Y - CHUTE_BALL_R - idx * spacing;
      if (targetY < CHUTE_TOP_Y - 6) break;

      const prog = this.trayAnimations.has(ballId) ? this.trayAnimations.get(ballId) : 1;
      const eased = 1 - Math.pow(1 - prog, 3);
      const y = CHUTE_TOP_Y + (targetY - CHUTE_TOP_Y) * eased;

      const info = BALL_COLORS[ballId] || BALL_COLORS[1];
      ctx.save();
      ctx.beginPath();
      ctx.arc(CHUTE_X, y, CHUTE_BALL_R, 0, Math.PI * 2);
      ctx.clip();

      const resinG = ctx.createRadialGradient(
        CHUTE_X - CHUTE_BALL_R * 0.28, y - CHUTE_BALL_R * 0.30, CHUTE_BALL_R * 0.08,
        CHUTE_X, y, CHUTE_BALL_R
      );
      if (info.stripe) {
        resinG.addColorStop(0, '#fffef7');
        resinG.addColorStop(0.55, '#f2ede0');
        resinG.addColorStop(1, '#c2b9a4');
      } else {
        resinG.addColorStop(0, info.hi || info.base);
        resinG.addColorStop(0.48, info.base);
        resinG.addColorStop(1, info.deep || info.base);
      }
      ctx.fillStyle = resinG;
      ctx.fillRect(CHUTE_X - CHUTE_BALL_R, y - CHUTE_BALL_R, CHUTE_BALL_R * 2, CHUTE_BALL_R * 2);

      if (info.stripe) {
        const stG = ctx.createLinearGradient(0, y - CHUTE_BALL_R * 0.52, 0, y + CHUTE_BALL_R * 0.52);
        stG.addColorStop(0, info.hi || info.base);
        stG.addColorStop(0.5, info.base);
        stG.addColorStop(1, info.deep || info.base);
        ctx.fillStyle = stG;
        ctx.fillRect(CHUTE_X - CHUTE_BALL_R, y - CHUTE_BALL_R * 0.48, CHUTE_BALL_R * 2, CHUTE_BALL_R * 0.96);
      }

      ctx.fillStyle = '#fbf8ee';
      ctx.beginPath();
      ctx.arc(CHUTE_X, y, CHUTE_BALL_R * 0.44, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(17, 24, 39, 0.20)';
      ctx.lineWidth = 0.7;
      ctx.stroke();
      ctx.fillStyle = '#111827';
      ctx.font = `700 ${ballId >= 10 ? 7.2 : 8.2}px "Be Vietnam Pro", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(ballId), CHUTE_X, y + 0.4);

      const glPad = CHUTE_BALL_R * (48 / 45);
      ctx.drawImage(this.ballGlossSprite, CHUTE_X - glPad, y - glPad, glPad * 2, glPad * 2);
      ctx.restore();
    }
  }

  _updateBallCache(id, lxX, lxY, lxZ, lyX, lyY, lyZ, poleX, poleY, poleZ, key) {
    const cache = this.ballCaches[id];
    if (!cache || cache.lastKey === key) return cache;
    cache.lastKey = key;

    const lut = this.ballLut;
    const data = cache.imgData.data;
    const { rgb, stripe } = this.ballRgb[id];
    const cr = rgb[0], cg = rgb[1], cb = rgb[2];
    const ivR = 247, ivG = 243, ivB = 230; // warm phenolic ivory
    const spR = 212, spG = 34, spB = 38;   // Aramith Pro-Cup crimson spot

    const { S, nx, ny, nz, diff, spec, bounce, alpha } = lut;
    const total = S * S;

    for (let i = 0; i < total; i++) {
      const a = alpha[i];
      const o = i * 4;
      if (a === 0) {
        data[o + 3] = 0;
        continue;
      }

      const snx = nx[i], sny = ny[i], snz = nz[i];
      // Transform view-space normal into ball-local space (R^T * n)
      const locX = snx * lxX + sny * lxY + snz * lxZ;
      const locY = snx * lyX + sny * lyY + snz * lyZ;
      const locZ = snx * poleX + sny * poleY + snz * poleZ;

      let ar, ag, ab;
      if (id === 0) {
        // Pro-Cup 6 crimson spots aligned along ±X, ±Y, ±Z axes
        const maxAxis = Math.max(Math.abs(locX), Math.abs(locY), Math.abs(locZ));
        const spotT = Math.max(0, Math.min(1, (maxAxis - 0.952) / 0.014));
        ar = ivR + (spR - ivR) * spotT;
        ag = ivG + (spG - ivG) * spotT;
        ab = ivB + (spB - ivB) * spotT;
      } else {
        if (stripe) {
          // 3D geodesic equatorial color band (|locY| < 0.535)
          const stT = Math.max(0, Math.min(1, (0.545 - Math.abs(locY)) / 0.036));
          ar = ivR + (cr - ivR) * stT;
          ag = ivG + (cg - ivG) * stT;
          ab = ivB + (cb - ivB) * stT;
        } else {
          ar = cr; ag = cg; ab = cb;
        }
        // 3D circular ivory number medallions on ±pole (|locZ| > 0.892) + hairline ink rim
        const az = Math.abs(locZ);
        if (az > 0.875) {
          const discT = Math.max(0, Math.min(1, (az - 0.888) / 0.022));
          const rimT = Math.max(0, 1 - Math.abs(az - 0.888) / 0.015) * 0.24;
          ar = ar + (ivR - ar) * discT - ar * rimT;
          ag = ag + (ivG - ag) * discT - ag * rimT;
          ab = ab + (ivB - ab) * discT - ab * rimT;
        }
      }

      const d = diff[i];
      const s = spec[i];
      const bnc = bounce[i];
      const rOut = Math.min(255, Math.max(0, ar * d + s + 34 * bnc));
      const gOut = Math.min(255, Math.max(0, ag * d + s + 158 * bnc));
      const bOut = Math.min(255, Math.max(0, ab * d + s + 94 * bnc));

      data[o] = rOut;
      data[o + 1] = gOut;
      data[o + 2] = bOut;
      data[o + 3] = a;
    }

    cache.ctx.putImageData(cache.imgData, 0, 0);
    return cache;
  }

  _drawBall3D(ctx, b, cx, cy, R) {
    const w = b.qw, x = b.qx, y = b.qy, z = b.qz;
    const xx = x * x, yy = y * y, zz = z * z;
    const xy = x * y, xz = x * z, yz = y * z;
    const wx = w * x, wy = w * y, wz = w * z;

    const lxX = 1 - 2 * (yy + zz);
    const lxY = 2 * (xy + wz);
    const lxZ = 2 * (xz - wy);

    const lyX = 2 * (xy - wz);
    const lyY = 1 - 2 * (xx + zz);
    const lyZ = 2 * (yz + wx);

    const poleX = 2 * (xz + wy);
    const poleY = 2 * (yz - wx);
    const poleZ = 1 - 2 * (xx + yy);

    const id = Math.max(0, Math.min(15, b.id | 0));
    const qKey = `${Math.round(w * 2000)},${Math.round(x * 2000)},${Math.round(y * 2000)},${Math.round(z * 2000)}`;
    const cache = this._updateBallCache(id, lxX, lxY, lxZ, lyX, lyY, lyZ, poleX, poleY, poleZ, qKey);

    const padR = R * (this.ballLut.H / this.ballLut.RL);
    ctx.drawImage(cache.canvas, cx - padR, cy - padR, padR * 2, padR * 2);

    // Crisp vector numerals 1..15 projected cleanly onto visible ray-mapped ivory pole medallions
    if (id !== 0) {
      const poles = [
        { px: poleX, py: poleY, pz: poleZ, sign: 1 },
        { px: -poleX, py: -poleY, pz: -poleZ, sign: -1 },
      ];
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.clip();

      for (const pl of poles) {
        if (pl.pz > 0.14) {
          ctx.save();
          const mx = cx + pl.px * R * 0.965;
          const my = cy + pl.py * R * 0.965;
          ctx.transform(lxX * pl.sign, lxY * pl.sign, lyX, lyY, mx, my);
          ctx.globalAlpha = Math.min(1, (pl.pz - 0.14) / 0.22);
          ctx.fillStyle = '#111827';
          const fontPx = id >= 10 ? R * 0.50 : R * 0.58;
          ctx.font = `700 ${fontPx.toFixed(2)}px "Be Vietnam Pro", "Segoe UI", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(id), 0, id === 6 || id === 9 ? -R * 0.025 : R * 0.02);

          if (id === 6 || id === 9) {
            ctx.fillRect(-R * 0.13, R * 0.21, R * 0.26, Math.max(1.0, R * 0.07));
          }
          ctx.restore();
        }
      }

      // Subtle phenolic resin glint over numerals so numbers look encased under clearcoat
      const glPad = R * (48 / 45);
      ctx.drawImage(this.ballSpecOverSprite, cx - glPad, cy - glPad, glPad * 2, glPad * 2);

      // Subtle contact circumference crispness
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.20)';
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.arc(cx, cy, R - 0.35, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.save();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.arc(cx, cy, R - 0.35, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }
}
