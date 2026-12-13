// Deterministic 960Hz Multi-Pass Billiard Physics Engine with 2.5D Spin & Lip Funneling

import {
  TABLE_W,
  TABLE_H,
  BALL_R,
  HEAD_STRING_X,
  FOOT_SPOT,
  POCKETS,
  TABLE_GEOMETRY,
  PHYSICS_DT,
  MICRO_STEPS,
  SOLVER_ITERS,
  RESTITUTION_BALL,
  RESTITUTION_RAIL,
  RESTITUTION_JAW,
  MU_RAIL,
  MU_JAW,
  MU_BALL,
  CLOTH_ROLL_DECEL,
  CLOTH_SETTLE_DECEL,
  CLOTH_SLIDE_MU,
  SPIN_Z_DECEL,
  STOP_SPEED,
  STOP_SPIN,
  MIN_SHOT_SPEED,
  MAX_SHOT_SPEED,
  POWER_CURVE,
  MAX_TIP_OFFSET,
  mulberry32,
} from './constants.js';

export function createBall(id, x, y, pocketed = false) {
  return {
    id,
    x,
    y,
    vx: 0,
    vy: 0,
    // Cloth surface spin equivalents R*w in world axes (follow/draw) + side English spinZ
    spinX: 0,
    spinY: 0,
    spinZ: 0,
    // 3D rotation quaternion [w, x, y, z]
    qw: 1,
    qx: 0,
    qy: 0,
    qz: 0,
    pocketed,
    pocketIndex: -1,
    dropAnim: 0,
  };
}

export function cloneBalls(balls) {
  return balls.map((b) => ({ ...b }));
}

export function serializeBalls(balls) {
  return balls.map((b) => ({
    id: b.id,
    x: Number(b.x.toFixed(3)),
    y: Number(b.y.toFixed(3)),
    vx: 0,
    vy: 0,
    spinX: 0,
    spinY: 0,
    spinZ: 0,
    qw: Number(b.qw.toFixed(4)),
    qx: Number(b.qx.toFixed(4)),
    qy: Number(b.qy.toFixed(4)),
    qz: Number(b.qz.toFixed(4)),
    pocketed: !!b.pocketed,
    pocketIndex: b.pocketIndex ?? -1,
    dropAnim: b.pocketed ? 1 : 0,
  }));
}

// Quantize resting ball coordinates identically on both online sender and receiver
export function canonicalizeBalls(balls) {
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    b.x = Number(b.x.toFixed(3));
    b.y = Number(b.y.toFixed(3));
    b.vx = 0;
    b.vy = 0;
    b.spinX = 0;
    b.spinY = 0;
    b.spinZ = 0;
    b.qw = Number(b.qw.toFixed(4));
    b.qx = Number(b.qx.toFixed(4));
    b.qy = Number(b.qy.toFixed(4));
    b.qz = Number(b.qz.toFixed(4));
  }
  return balls;
}

// Validate & clamp deserialized ball list from network transport
export function sanitizeBallList(rawBalls) {
  if (!Array.isArray(rawBalls)) return null;
  const out = [];
  for (let i = 0; i < rawBalls.length && out.length < 16; i++) {
    const raw = rawBalls[i];
    if (!raw || typeof raw !== 'object') return null;
    const id = Number(raw.id);
    if (!Number.isInteger(id) || id < 0 || id > 15) return null;
    const x = Number(raw.x);
    const y = Number(raw.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const clampX = Math.max(-80, Math.min(TABLE_W + 80, x));
    const clampY = Math.max(-80, Math.min(TABLE_H + 80, y));
    const b = createBall(id, Number(clampX.toFixed(3)), Number(clampY.toFixed(3)), Boolean(raw.pocketed));
    const qw = Number.isFinite(raw.qw) ? Number(raw.qw) : 1;
    const qx = Number.isFinite(raw.qx) ? Number(raw.qx) : 0;
    const qy = Number.isFinite(raw.qy) ? Number(raw.qy) : 0;
    const qz = Number.isFinite(raw.qz) ? Number(raw.qz) : 0;
    const qn = Math.hypot(qw, qx, qy, qz) || 1;
    b.qw = Number((qw / qn).toFixed(4));
    b.qx = Number((qx / qn).toFixed(4));
    b.qy = Number((qy / qn).toFixed(4));
    b.qz = Number((qz / qn).toFixed(4));
    const pIdx = Number(raw.pocketIndex);
    b.pocketIndex = b.pocketed && Number.isInteger(pIdx) && pIdx >= 0 && pIdx < POCKETS.length ? pIdx : -1;
    b.dropAnim = b.pocketed ? 1 : 0;
    out.push(b);
  }
  return out;
}

// Seeded micro-spacing archetypes produce distinct break cluster patterns per seed
// while preserving non-overlap and tight supersonic break transmission.
function applyBreakRackArchetype(entries, rng, anchorX, anchorY) {
  const archetype = Math.floor(rng() * 6);
  const tiltSign = rng() < 0.5 ? -1 : 1;
  const tiltAngle = archetype === 4 ? tiltSign * (0.004 + rng() * 0.005) : (rng() - 0.5) * 0.002;
  const cosT = Math.cos(tiltAngle);
  const sinT = Math.sin(tiltAngle);
  const shearBias = (rng() - 0.5) * 0.16;

  for (const e of entries) {
    let x = e.x;
    let y = e.y;
    const isApex = e.row === 0;
    const midCol = e.rowCols > 1 ? (e.rowCols - 1) / 2 : 0;
    const leftSide = e.col < midCol - 0.1;
    const rightSide = e.col > midCol + 0.1;

    if (archetype === 0) {
      x += (rng() - 0.5) * 0.016;
      y += (rng() - 0.5) * 0.016;
    } else if (archetype === 1) {
      if (leftSide) {
        x += e.row * (0.025 + rng() * 0.03);
        y -= 0.05 + rng() * 0.08;
      } else {
        x += (rng() - 0.5) * 0.018;
        y += (rng() - 0.5) * 0.018;
      }
    } else if (archetype === 2) {
      if (rightSide) {
        x += e.row * (0.025 + rng() * 0.03);
        y += 0.05 + rng() * 0.08;
      } else {
        x += (rng() - 0.5) * 0.018;
        y += (rng() - 0.5) * 0.018;
      }
    } else if (archetype === 3) {
      if (e.row >= 2) {
        x += 0.07 + e.row * 0.028 + (rng() - 0.5) * 0.03;
      }
      y += (leftSide ? -1 : rightSide ? 1 : 0) * (0.04 + rng() * 0.06) + shearBias * 0.4;
    } else if (archetype === 4) {
      const rx = x - anchorX;
      const ry = y - anchorY;
      x = anchorX + rx * cosT - ry * sinT + (isApex ? (rng() - 0.5) * 0.04 : (rng() - 0.5) * 0.02);
      y = anchorY + rx * sinT + ry * cosT + (isApex ? tiltSign * (0.14 + rng() * 0.16) : (rng() - 0.5) * 0.02);
    } else {
      x += e.row * (0.01 + rng() * 0.042) + (rng() - 0.5) * 0.024;
      y += (rng() - 0.5) * 0.14 + shearBias * 0.35;
    }

    e.x = x;
    e.y = y;
  }

  // Enforce strict non-overlap across all rack pairs (deterministically)
  const minSep = BALL_R * 2 + 0.003;
  for (let pass = 0; pass < 6; pass++) {
    let adjusted = false;
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const a = entries[i];
        const b = entries[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        if (d < minSep) {
          if (d < 1e-6) {
            dx = 1;
            dy = 0;
            d = 1;
          }
          const push = (minSep - d) * 0.505;
          const nx = dx / d;
          const ny = dy / d;
          a.x -= nx * push;
          a.y -= ny * push;
          b.x += nx * push;
          b.y += ny * push;
          adjusted = true;
        }
      }
    }
    if (!adjusted) break;
  }

  return entries;
}

export function create8BallRack(seed = 12345) {
  const rng = mulberry32(seed);
  const solids = [1, 2, 3, 4, 5, 6, 7];
  const stripes = [9, 10, 11, 12, 13, 14, 15];

  const shuffle = (arr) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
  };
  shuffle(solids);
  shuffle(stripes);

  const leftCorner = rng() < 0.5 ? solids.pop() : stripes.pop();
  const rightCorner = leftCorner <= 7 ? stripes.pop() : solids.pop();
  const remaining = [...solids, ...stripes];
  shuffle(remaining);

  const balls = [createBall(0, HEAD_STRING_X - 10, TABLE_H / 2)];
  const dx = BALL_R * Math.sqrt(3) + 0.012;
  const dy = BALL_R * 2 + 0.004;
  let remIdx = 0;
  const rackEntries = [];

  for (let row = 0; row < 5; row++) {
    for (let col = 0; col <= row; col++) {
      let id;
      if (row === 2 && col === 1) {
        id = 8;
      } else if (row === 4 && col === 0) {
        id = leftCorner;
      } else if (row === 4 && col === 4) {
        id = rightCorner;
      } else {
        id = remaining[remIdx++];
      }
      rackEntries.push({
        id,
        row,
        col,
        rowCols: row + 1,
        x: FOOT_SPOT.x + row * dx,
        y: FOOT_SPOT.y + (col - row / 2) * dy,
      });
    }
  }

  applyBreakRackArchetype(rackEntries, rng, FOOT_SPOT.x + 2 * dx, FOOT_SPOT.y);
  for (const e of rackEntries) {
    balls.push(createBall(e.id, e.x, e.y));
  }
  return balls.sort((a, b) => a.id - b.id);
}

export function create9BallRack(seed = 12345) {
  const rng = mulberry32(seed);
  const middle = [2, 3, 4, 5, 6, 7, 8];
  for (let i = middle.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [middle[i], middle[j]] = [middle[j], middle[i]];
  }

  const rows = [
    [1],
    [middle[0], middle[1]],
    [middle[2], 9, middle[3]],
    [middle[4], middle[5]],
    [middle[6]],
  ];

  const balls = [createBall(0, HEAD_STRING_X - 10, TABLE_H / 2)];
  const dx = BALL_R * Math.sqrt(3) + 0.012;
  const dy = BALL_R * 2 + 0.004;
  const rackEntries = [];

  for (let r = 0; r < rows.length; r++) {
    const rowIds = rows[r];
    for (let c = 0; c < rowIds.length; c++) {
      rackEntries.push({
        id: rowIds[c],
        row: r,
        col: c,
        rowCols: rowIds.length,
        x: FOOT_SPOT.x + r * dx,
        y: FOOT_SPOT.y + (c - (rowIds.length - 1) / 2) * dy,
      });
    }
  }

  applyBreakRackArchetype(rackEntries, rng, FOOT_SPOT.x + 2 * dx, FOOT_SPOT.y);
  for (const e of rackEntries) {
    balls.push(createBall(e.id, e.x, e.y));
  }
  return balls.sort((a, b) => a.id - b.id);
}

export function getBall(balls, id) {
  for (let i = 0; i < balls.length; i++) {
    if (balls[i].id === id) return balls[i];
  }
  return null;
}

export function isCueBall(ball) {
  return ball.id === 0;
}

export function areBallsMoving(balls) {
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    if (b.pocketed) continue;
    if (b.vx !== 0 || b.vy !== 0 || Math.hypot(b.spinX, b.spinY) > STOP_SPEED) return true;
  }
  return false;
}

export function isValidCueBallPosition(balls, x, y, kitchenOnly = false) {
  const minX = BALL_R + 1.5;
  const maxX = kitchenOnly ? HEAD_STRING_X : TABLE_W - BALL_R - 1.5;
  const minY = BALL_R + 1.5;
  const maxY = TABLE_H - BALL_R - 1.5;
  if (x < minX || x > maxX || y < minY || y > maxY) return false;

  const minDistSq = (BALL_R * 2 + 1.0) ** 2;
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    if (b.id === 0 || b.pocketed) continue;
    const dx = b.x - x;
    const dy = b.y - y;
    if (dx * dx + dy * dy < minDistSq) return false;
  }
  return true;
}

export function clampCueBallToArea(x, y, kitchenOnly = false) {
  const minX = BALL_R + 2;
  const maxX = kitchenOnly ? HEAD_STRING_X : TABLE_W - BALL_R - 2;
  const minY = BALL_R + 2;
  const maxY = TABLE_H - BALL_R - 2;
  return {
    x: Math.max(minX, Math.min(maxX, x)),
    y: Math.max(minY, Math.min(maxY, y)),
  };
}

export function findValidCueBallPosition(balls, targetX = HEAD_STRING_X - 10, targetY = TABLE_H / 2, kitchenOnly = false) {
  const clamped = clampCueBallToArea(targetX, targetY, kitchenOnly);
  if (isValidCueBallPosition(balls, clamped.x, clamped.y, kitchenOnly)) {
    return clamped;
  }

  for (let radius = 4; radius < 400; radius += 4) {
    const steps = Math.max(12, Math.floor((2 * Math.PI * radius) / 8));
    for (let s = 0; s < steps; s++) {
      const a = (s / steps) * Math.PI * 2;
      const cx = clamped.x + Math.cos(a) * radius;
      const cy = clamped.y + Math.sin(a) * radius;
      if (isValidCueBallPosition(balls, cx, cy, kitchenOnly)) {
        return { x: cx, y: cy };
      }
    }
  }
  return { x: HEAD_STRING_X - 30, y: TABLE_H / 2 };
}

export function spotBall(balls, ballId) {
  const ball = getBall(balls, ballId);
  if (!ball) return false;

  let sx = FOOT_SPOT.x;
  let sy = FOOT_SPOT.y;
  const minDistSq = (BALL_R * 2 + 1.2) ** 2;

  const overlaps = (px, py) => {
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (b.id === ballId || b.pocketed) continue;
      const dx = b.x - px;
      const dy = b.y - py;
      if (dx * dx + dy * dy < minDistSq) return true;
    }
    return false;
  };

  while (sx <= TABLE_W - BALL_R - 2 && overlaps(sx, sy)) sx += 2;
  if (sx > TABLE_W - BALL_R - 2) {
    sx = FOOT_SPOT.x;
    while (sx >= BALL_R + 2 && overlaps(sx, sy)) sx -= 2;
  }

  ball.x = sx;
  ball.y = sy;
  ball.vx = 0;
  ball.vy = 0;
  ball.spinX = 0;
  ball.spinY = 0;
  ball.spinZ = 0;
  ball.pocketed = false;
  ball.pocketIndex = -1;
  ball.dropAnim = 0;
  return true;
}

export function clampTipOffset(tipX, tipY, maxOffset = MAX_TIP_OFFSET) {
  const mag = Math.hypot(tipX, tipY);
  if (mag <= maxOffset) return { tipX, tipY };
  const s = maxOffset / mag;
  return { tipX: tipX * s, tipY: tipY * s };
}

export function applyCueShot(balls, angle, power, tipX = 0, tipY = 0, cueStats = null, isBreakShot = false) {
  const cue = getBall(balls, 0);
  if (!cue || cue.pocketed) return;

  const p = Math.max(0.02, Math.min(1, power));
  const baseMax = cueStats?.maxShotSpeed ?? MAX_SHOT_SPEED;
  const maxSpeed = isBreakShot && cueStats?.breakSpeedMult
    ? Math.min(2980, baseMax * cueStats.breakSpeedMult)
    : baseMax;
  const maxOffset = cueStats?.maxTipOffset ?? MAX_TIP_OFFSET;
  const spinMult = cueStats?.spinMult ?? 1.0;
  const squirtRad = cueStats?.squirtRad ?? 0.015;

  const speed = MIN_SHOT_SPEED + (maxSpeed - MIN_SHOT_SPEED) * Math.pow(p, POWER_CURVE);
  const clamped = clampTipOffset(tipX, tipY, maxOffset);

  // Real-world cue deflection (squirt): striking right side (+tipX) pushes ball subtly left
  const launchAngle = angle - clamped.tipX * squirtRad;
  const dirX = Math.cos(launchAngle);
  const dirY = Math.sin(launchAngle);

  cue.vx = dirX * speed;
  cue.vy = dirY * speed;

  // Continuous Follow / Stun / Draw curve through center tipY = 0
  const spinFactor = clamped.tipY * 2.45 * spinMult;
  cue.spinX = dirX * speed * spinFactor;
  cue.spinY = dirY * speed * spinFactor;

  // Horizontal tipX: +1 = right English (CCW viewed from above), -1 = left English
  cue.spinZ = clamped.tipX * (speed / BALL_R) * 1.48 * spinMult;
}

export function createShotTelemetry() {
  return {
    elapsed: 0,
    firstHitBallId: null,
    cueContacted: false,
    cushionHitsAfterContact: 0,
    breakCushionBallIds: [],
    pocketedBalls: [],
    cueScratched: false,
    maxImpactSpeed: 0,
    events: [],
  };
}

function integrateBallQuaternion(b, dt) {
  const spinMag = Math.hypot(b.spinX, b.spinY);
  const rx = spinMag > 1 ? b.spinX : b.vx;
  const ry = spinMag > 1 ? b.spinY : b.vy;
  const speed = Math.hypot(rx, ry);
  if (speed < 0.01 && Math.abs(b.spinZ) < 0.01) return;

  const wx = -ry / BALL_R;
  const wy = rx / BALL_R;
  const wz = b.spinZ * 0.45;

  const wMag = Math.hypot(wx, wy, wz);
  if (wMag < 1e-6) return;

  const halfAngle = 0.5 * wMag * dt;
  const s = Math.sin(halfAngle) / wMag;
  const dqW = Math.cos(halfAngle);
  const dqX = wx * s;
  const dqY = wy * s;
  const dqZ = wz * s;

  const nw = dqW * b.qw - dqX * b.qx - dqY * b.qy - dqZ * b.qz;
  const nx = dqW * b.qx + dqX * b.qw + dqY * b.qz - dqZ * b.qy;
  const ny = dqW * b.qy - dqX * b.qz + dqY * b.qw + dqZ * b.qx;
  const nz = dqW * b.qz + dqX * b.qy - dqY * b.qx + dqZ * b.qw;

  const norm = Math.hypot(nw, nx, ny, nz) || 1;
  b.qw = nw / norm;
  b.qx = nx / norm;
  b.qy = ny / norm;
  b.qz = nz / norm;
}

function recordBreakCushion(telemetry, ballId) {
  if (ballId === 0) return;
  if (!telemetry.breakCushionBallIds.includes(ballId)) {
    telemetry.breakCushionBallIds.push(ballId);
  }
}

function checkPocketsAndFunnel(balls, telemetry, h, fastMode = false) {
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    if (b.pocketed) continue;
    if (b.x > 52 && b.x < TABLE_W - 52 && b.y > 52 && b.y < TABLE_H - 52) continue;

    for (let p = 0; p < POCKETS.length; p++) {
      const pocket = POCKETS[p];
      const dx = pocket.x - b.x;
      const dy = pocket.y - b.y;
      const distSq = dx * dx + dy * dy;

      if (distSq <= pocket.r * pocket.r) {
        b.pocketed = true;
        b.pocketIndex = p;
        b.vx = 0;
        b.vy = 0;
        b.spinX = 0;
        b.spinY = 0;
        b.spinZ = 0;
        b.dropAnim = 0.01;
        if (b.id === 0) {
          telemetry.cueScratched = true;
        } else {
          telemetry.pocketedBalls.push({
            ballId: b.id,
            pocketIndex: p,
            time: telemetry.elapsed,
          });
        }
        if (!fastMode) telemetry.events.push({ type: 'pocket', ballId: b.id, pocketIndex: p });
        break;
      }

      // Gentle slate-lip funnel pull when ball overhangs pocket rim
      const funnelR = pocket.r + 6.5;
      if (distSq < funnelR * funnelR && distSq > 1e-4) {
        const dist = Math.sqrt(distSq);
        const pull = 360 * h * (1 - (dist - pocket.r) / 6.5);
        b.vx += (dx / dist) * pull;
        b.vy += (dy / dist) * pull;
      }
    }
  }
}

// Zero-GC preallocated buffers for 960Hz swept + accumulated-impulse solver (max 16 balls)
const jacobiDvx = new Float64Array(16);
const jacobiDvy = new Float64Array(16);
const prevX = new Float64Array(16);
const prevY = new Float64Array(16);
const MAX_CONTACTS = 128;
const cA = new Uint8Array(MAX_CONTACTS);
const cB = new Uint8Array(MAX_CONTACTS);
const cNx = new Float64Array(MAX_CONTACTS);
const cNy = new Float64Array(MAX_CONTACTS);
const cTargetVn = new Float64Array(MAX_CONTACTS);
const cLambda = new Float64Array(MAX_CONTACTS);
const cToi = new Float64Array(MAX_CONTACTS);

// Rigid-body Coulomb impulse against cushion segment or jaw knuckle (strictly energy dissipative)
function applyBoundaryImpulse(a, nx, ny, mu, restitution) {
  const vn = a.vx * nx + a.vy * ny;
  if (vn >= 0) return 0;

  const tx = -ny;
  const ty = nx;
  const vt = a.vx * tx + a.vy * ty;
  const newVn = -vn * restitution;
  const jn = -vn + newVn;

  // Tangential slip at wall contact point (-R * n): vSlip = vt + R * spinZ
  const vSlip = vt + a.spinZ * BALL_R;
  const maxJt = mu * jn;
  const jt = Math.max(-maxJt, Math.min(maxJt, -vSlip / 4.8));

  a.spinZ += (2.5 * jt) / BALL_R;
  const newVt = vt + jt;
  a.vx = tx * newVt + nx * newVn;
  a.vy = ty * newVt + ny * newVn;

  // Cushion-nose topspin coupling (~0.25R nose height) keeps 45deg natural roll banks true
  // while widening follow and sharpening draw, with proven KE_after <= KE_before.
  const sN = a.spinX * nx + a.spinY * ny;
  const sT = a.spinX * tx + a.spinY * ty;
  const newSn = 0.16 * sN + 0.66 * newVn;
  const newSt = 0.82 * sT;
  a.spinX = nx * newSn + tx * newSt;
  a.spinY = ny * newSn + ty * newSt;
  return -vn;
}

export function stepPhysics(balls, telemetry, dt = PHYSICS_DT, microSteps = MICRO_STEPS, fastMode = false) {
  const steps = Math.max(1, microSteps | 0);
  const h = dt / steps;
  const solverIters = steps >= 4 ? SOLVER_ITERS : 6;
  const posIters = steps >= 4 ? 3 : 1;
  const { segments, jaws } = TABLE_GEOMETRY;
  const ballDiam = BALL_R * 2;
  const ballDiamSq = ballDiam * ballDiam;
  const nBalls = balls.length;

  for (let m = 0; m < steps; m++) {
    // 1. Save micro-step start positions & advance by h (<= 2.83px even at bopbopSupreme 10/10 max!)
    for (let i = 0; i < nBalls; i++) {
      const b = balls[i];
      prevX[i] = b.x;
      prevY[i] = b.y;
      if (b.pocketed) continue;
      b.x += b.vx * h;
      b.y += b.vy * h;
      if (!fastMode) integrateBallQuaternion(b, h);
    }
    telemetry.elapsed += h;

    checkPocketsAndFunnel(balls, telemetry, h, fastMode);

    // 2. Collect ball-ball contacts (overlap + exact quadratic swept TOI for thin fast cuts)
    let nContacts = 0;
    let cueHitBestToi = Infinity;
    let cueHitBestId = null;

    for (let i = 0; i < nBalls; i++) {
      const a = balls[i];
      if (a.pocketed) continue;
      for (let j = i + 1; j < nBalls; j++) {
        const b = balls[j];
        if (b.pocketed) continue;

        let nx = 0;
        let ny = 0;
        let toi = h;
        let hasContact = false;

        const dxEnd = b.x - a.x;
        const dyEnd = b.y - a.y;
        const rvx = b.vx - a.vx;
        const rvy = b.vy - a.vy;
        const rvSq = rvx * rvx + rvy * rvy;
        if (rvSq <= 1e-6 && (Math.abs(dxEnd) >= ballDiam || Math.abs(dyEnd) >= ballDiam)) continue;
        const dSqEnd = dxEnd * dxEnd + dyEnd * dyEnd;

        // First check exact swept contact within [0, h] if approaching from separated state
        if (rvSq > 1e-6) {
          const dpX = prevX[j] - prevX[i];
          const dpY = prevY[j] - prevY[i];
          const c0 = dpX * dpX + dpY * dpY - ballDiamSq;
          if (c0 >= 0) {
            const bDot = dpX * rvx + dpY * rvy;
            if (bDot < 0) {
              const disc = bDot * bDot - rvSq * c0;
              if (disc >= 0) {
                const tHit = (-bDot - Math.sqrt(disc)) / rvSq;
                if (tHit >= 0 && tHit <= h) {
                  const hx = dpX + rvx * tHit;
                  const hy = dpY + rvy * tHit;
                  const hDist = Math.hypot(hx, hy) || ballDiam;
                  nx = hx / hDist;
                  ny = hy / hDist;
                  toi = tHit;
                  hasContact = true;
                }
              }
            }
          }
        }

        // Also catch pre-existing / post-step resting/triangle overlaps
        if (!hasContact && dSqEnd < ballDiamSq && dSqEnd > 1e-9) {
          const dist = Math.sqrt(dSqEnd);
          nx = dxEnd / dist;
          ny = dyEnd / dist;
          toi = 0;
          hasContact = true;
        }

        if (!hasContact || nContacts >= MAX_CONTACTS) continue;

        const vn0 = rvx * nx + rvy * ny;
        cA[nContacts] = i;
        cB[nContacts] = j;
        cNx[nContacts] = nx;
        cNy[nContacts] = ny;
        cTargetVn[nContacts] = vn0 < -1.0 ? -RESTITUTION_BALL * vn0 : 0;
        cLambda[nContacts] = 0;
        cToi[nContacts] = toi;
        nContacts++;

        if (vn0 < -1.0) {
          const impactSpeed = -vn0;
          if (impactSpeed > telemetry.maxImpactSpeed) telemetry.maxImpactSpeed = impactSpeed;
          if (impactSpeed > 18 && !fastMode) {
            telemetry.events.push({ type: 'ball', speed: impactSpeed, aId: a.id, bId: b.id });
          }
          if (a.id === 0 || b.id === 0) {
            const otherId = a.id === 0 ? b.id : a.id;
            telemetry.cueContacted = true;
            if (telemetry.firstHitBallId === null && toi < cueHitBestToi) {
              cueHitBestToi = toi;
              cueHitBestId = otherId;
            }
          }
        }
      }
    }
    if (telemetry.firstHitBallId === null && cueHitBestId !== null) {
      telemetry.firstHitBallId = cueHitBestId;
    }

    // 3. Damped Jacobi Accumulated-Impulse Velocity Solver (symmetric & strictly energy-dissipative)
    if (nContacts > 0) {
      const OMEGA = 0.48;
      for (let iter = 0; iter < solverIters; iter++) {
        jacobiDvx.fill(0);
        jacobiDvy.fill(0);
        for (let c = 0; c < nContacts; c++) {
          const ia = cA[c];
          const ib = cB[c];
          const a = balls[ia];
          const b = balls[ib];
          const nx = cNx[c];
          const ny = cNy[c];
          const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
          const dLambda = -(vn - cTargetVn[c]) * 0.5 * OMEGA;
          const newLambda = Math.max(0, cLambda[c] + dLambda);
          const delta = newLambda - cLambda[c];
          if (delta === 0) continue;
          cLambda[c] = newLambda;
          jacobiDvx[ia] -= delta * nx;
          jacobiDvy[ia] -= delta * ny;
          jacobiDvx[ib] += delta * nx;
          jacobiDvy[ib] += delta * ny;
        }
        for (let i = 0; i < nBalls; i++) {
          if (jacobiDvx[i] !== 0 || jacobiDvy[i] !== 0) {
            balls[i].vx += jacobiDvx[i];
            balls[i].vy += jacobiDvy[i];
          }
        }
      }

      // Sequential phenolic tangential friction (CIT / SIT throw + geared spin, strictly dissipative)
      for (let c = 0; c < nContacts; c++) {
        const jn = cLambda[c];
        if (jn <= 0.5) continue;
        const a = balls[cA[c]];
        const b = balls[cB[c]];
        const nx = cNx[c];
        const ny = cNy[c];
        const tx = -ny;
        const ty = nx;
        const vSlipT = (b.vx - a.vx) * tx + (b.vy - a.vy) * ty + BALL_R * (a.spinZ + b.spinZ);
        const maxJt = MU_BALL * jn;
        const jt = Math.max(-maxJt, Math.min(maxJt, -vSlipT / 7.0));
        if (jt === 0) continue;
        a.vx -= jt * tx;
        a.vy -= jt * ty;
        b.vx += jt * tx;
        b.vy += jt * ty;
        const dSpinZ = (2.5 * jt) / BALL_R;
        a.spinZ += dSpinZ;
        b.spinZ += dSpinZ;
      }
    }

    // 4. Cushion segments & rounded jaw knuckles + positional overlap separation
    for (let pIter = 0; pIter < posIters; pIter++) {
      // Ball-Ball positional separation without injecting velocity/energy
      for (let i = 0; i < nBalls; i++) {
        const a = balls[i];
        if (a.pocketed) continue;
        for (let j = i + 1; j < nBalls; j++) {
          const b = balls[j];
          if (b.pocketed) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          if (Math.abs(dx) >= ballDiam || Math.abs(dy) >= ballDiam) continue;
          const dSq = dx * dx + dy * dy;
          if (dSq >= ballDiamSq || dSq < 1e-9) continue;
          const dist = Math.sqrt(dSq);
          const nx = dx / dist;
          const ny = dy / dist;
          const sep = (ballDiam - dist) * 0.45;
          a.x -= nx * sep;
          a.y -= ny * sep;
          b.x += nx * sep;
          b.y += ny * sep;
        }
      }

      // Ball-Cushion segments & jaws
      for (let i = 0; i < nBalls; i++) {
        const a = balls[i];
        if (a.pocketed) continue;
        if (a.x > 52 && a.x < TABLE_W - 52 && a.y > 52 && a.y < TABLE_H - 52) continue;

        for (let s = 0; s < segments.length; s++) {
          const seg = segments[s];
          const sdx = seg.x2 - seg.x1;
          const sdy = seg.y2 - seg.y1;
          const lenSq = sdx * sdx + sdy * sdy;
          if (lenSq < 1e-8) continue;

          const t = Math.max(0, Math.min(1, ((a.x - seg.x1) * sdx + (a.y - seg.y1) * sdy) / lenSq));
          const cx = seg.x1 + t * sdx;
          const cy = seg.y1 + t * sdy;
          const ox = a.x - cx;
          const oy = a.y - cy;
          const dSq = ox * ox + oy * oy;
          if (dSq >= BALL_R * BALL_R || dSq < 1e-9) continue;

          const dist = Math.sqrt(dSq);
          let nx = ox / dist;
          let ny = oy / dist;
          if (seg.nx !== undefined && (ox * seg.nx + oy * seg.ny) < 0 && t > 0 && t < 1) {
            nx = seg.nx;
            ny = seg.ny;
          }

          const push = BALL_R - dist + 0.05;
          a.x += nx * push;
          a.y += ny * push;

          const impactSpeed = applyBoundaryImpulse(a, nx, ny, MU_RAIL, RESTITUTION_RAIL);
          if (impactSpeed > 0) {
            if (pIter === 0 && impactSpeed > 15 && !fastMode) {
              telemetry.events.push({ type: 'rail', speed: impactSpeed, ballId: a.id });
            }
            if (seg.isRail) {
              if (telemetry.cueContacted) telemetry.cushionHitsAfterContact++;
              recordBreakCushion(telemetry, a.id);
            }
          }
        }

        for (let k = 0; k < jaws.length; k++) {
          const jaw = jaws[k];
          const ox = a.x - jaw.x;
          const oy = a.y - jaw.y;
          const rSum = BALL_R + jaw.r;
          const dSq = ox * ox + oy * oy;
          if (dSq >= rSum * rSum || dSq < 1e-9) continue;

          const dist = Math.sqrt(dSq);
          const nx = ox / dist;
          const ny = oy / dist;
          const push = rSum - dist + 0.05;
          a.x += nx * push;
          a.y += ny * push;

          const impactSpeed = applyBoundaryImpulse(a, nx, ny, MU_JAW, RESTITUTION_JAW);
          if (impactSpeed > 0) {
            if (pIter === 0 && impactSpeed > 15 && !fastMode) {
              telemetry.events.push({ type: 'rail', speed: impactSpeed, ballId: a.id });
            }
            if (telemetry.cueContacted) telemetry.cushionHitsAfterContact++;
            recordBreakCushion(telemetry, a.id);
          }
        }
      }
    }

    checkPocketsAndFunnel(balls, telemetry, h, fastMode);
  }

  // 3. Apply 2.5D cloth slip-to-roll friction, masse swerve & tournament rolling deceleration
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    if (b.pocketed) continue;

    const slipX = b.vx - b.spinX;
    const slipY = b.vy - b.spinY;
    const slipMag = Math.hypot(slipX, slipY);

    // Real-world cloth swerve under strong side English (energy-preserving pure direction rotation)
    const preSpeed = Math.hypot(b.vx, b.vy);
    if (Math.abs(b.spinZ) > 2.0 && preSpeed > 25) {
      const slipW = Math.min(1.0, 0.42 + 0.58 * Math.min(1, slipMag / 340));
      const slowW = Math.max(0.35, Math.min(1.0, 420 / Math.max(160, preSpeed)));
      const dTheta = Math.max(-0.34, Math.min(0.34, b.spinZ * 0.0020)) * slipW * slowW * dt;
      if (Math.abs(dTheta) > 1e-7) {
        const cosD = Math.cos(dTheta);
        const sinD = Math.sin(dTheta);
        const rvx = b.vx * cosD - b.vy * sinD;
        const rvy = b.vx * sinD + b.vy * cosD;
        b.vx = rvx;
        b.vy = rvy;
      }
    }

    if (slipMag > 3.0) {
      const dvMax = CLOTH_SLIDE_MU * dt;
      const totalRate = 3.5 * dvMax;
      if (totalRate >= slipMag) {
        const vRollX = (5 * b.vx + 2 * b.spinX) / 7;
        const vRollY = (5 * b.vy + 2 * b.spinY) / 7;
        b.vx = vRollX;
        b.vy = vRollY;
        b.spinX = vRollX;
        b.spinY = vRollY;
      } else {
        const sx = slipX / slipMag;
        const sy = slipY / slipMag;
        b.vx -= sx * dvMax;
        b.vy -= sy * dvMax;
        b.spinX += sx * (2.5 * dvMax);
        b.spinY += sy * (2.5 * dvMax);
      }
    } else {
      const speed = Math.hypot(b.vx, b.vy);
      if (speed > 0) {
        // Continuous C1 cubic smoothstep transition to velvet final settle (no abrupt decel jump)
        const tSettle = Math.max(0, Math.min(1, (95 - speed) / 95));
        const smooth = tSettle * tSettle * (3 - 2 * tSettle);
        const decel = CLOTH_ROLL_DECEL + (CLOTH_SETTLE_DECEL - CLOTH_ROLL_DECEL) * smooth;
        const newSpeed = Math.max(0, speed - decel * dt);
        if (newSpeed < STOP_SPEED) {
          b.vx = 0;
          b.vy = 0;
          b.spinX = 0;
          b.spinY = 0;
        } else {
          const s = newSpeed / speed;
          b.vx *= s;
          b.vy *= s;
          b.spinX = b.vx;
          b.spinY = b.vy;
        }
      } else {
        b.spinX = 0;
        b.spinY = 0;
      }
    }

    if (Math.abs(b.spinZ) > STOP_SPIN) {
      const sign = b.spinZ > 0 ? 1 : -1;
      b.spinZ = sign * Math.max(0, Math.abs(b.spinZ) - SPIN_Z_DECEL * dt);
    } else {
      b.spinZ = 0;
    }
  }
}

export function simulateShotToRest(balls, angle, power, tipX = 0, tipY = 0, maxTime = 24, cueStats = null) {
  applyCueShot(balls, angle, power, tipX, tipY, cueStats);
  const telemetry = createShotTelemetry();
  const maxSteps = Math.ceil(maxTime / PHYSICS_DT);
  for (let i = 0; i < maxSteps; i++) {
    stepPhysics(balls, telemetry, PHYSICS_DT);
    if (!areBallsMoving(balls)) break;
  }
  return telemetry;
}

// Swept circle raycast against active balls, POCKETS, real TABLE_GEOMETRY segments & jaws
function rayCircleHit(sx, sy, dx, dy, cx, cy, rad) {
  const ocX = sx - cx;
  const ocY = sy - cy;
  const proj = ocX * dx + ocY * dy;
  const c = ocX * ocX + ocY * ocY - rad * rad;
  const disc = proj * proj - c;
  if (disc < 0) return null;
  const t = -proj - Math.sqrt(disc);
  if (t <= 0.05) return null;
  const hx = sx + dx * t - cx;
  const hy = sy + dy * t - cy;
  const hd = Math.hypot(hx, hy) || 1;
  return { t, nx: hx / hd, ny: hy / hd };
}

function raycastScene(balls, sx, sy, dx, dy, ignoreIds, maxDist = 1400) {
  const ballDiam = BALL_R * 2;
  const { segments, jaws } = TABLE_GEOMETRY;
  let bestT = maxDist;
  let hitType = 'none';
  let hitBall = null;
  let hitNormal = null;

  // 1. Active object balls
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    if (b.pocketed || ignoreIds.includes(b.id)) continue;
    const h = rayCircleHit(sx, sy, dx, dy, b.x, b.y, ballDiam);
    if (h && h.t < bestT) {
      bestT = h.t;
      hitType = 'ball';
      hitBall = b;
      hitNormal = { nx: h.nx, ny: h.ny };
    }
  }

  // 2. Pocket capture apertures (aiming into pocket drops cleanly instead of bounding rails)
  for (let p = 0; p < POCKETS.length; p++) {
    const pk = POCKETS[p];
    const h = rayCircleHit(sx, sy, dx, dy, pk.x, pk.y, pk.r);
    if (h && h.t < bestT) {
      bestT = h.t;
      hitType = 'pocket';
      hitBall = null;
      hitNormal = null;
    }
  }

  // 3. Cushion wall & pocket throat segments (offset line + segment endpoint circles)
  for (let s = 0; s < segments.length; s++) {
    const seg = segments[s];
    const sdx = seg.x2 - seg.x1;
    const sdy = seg.y2 - seg.y1;
    const segLen = Math.hypot(sdx, sdy);
    if (segLen < 1e-6) continue;
    const ux = sdx / segLen;
    const uy = sdy / segLen;
    const px = -uy;
    const py = ux;

    const dn = (sx - seg.x1) * px + (sy - seg.y1) * py;
    const vn = dx * px + dy * py;
    if (Math.abs(dn) >= BALL_R - 0.01 && dn * vn < -1e-6) {
      const tLine = (Math.abs(dn) - BALL_R) / Math.abs(vn);
      if (tLine > 0.05 && tLine < bestT) {
        const hitX = sx + dx * tLine;
        const hitY = sy + dy * tLine;
        const projS = (hitX - seg.x1) * ux + (hitY - seg.y1) * uy;
        if (projS >= 0 && projS <= segLen) {
          const sign = dn >= 0 ? 1 : -1;
          bestT = tLine;
          hitType = 'rail';
          hitBall = null;
          hitNormal = { nx: seg.nx !== undefined && dn * seg.nx + 0 >= 0 ? seg.nx : sign * px, ny: seg.ny !== undefined ? seg.ny : sign * py };
          if (seg.nx !== undefined && dn * ((sx - seg.x1) * seg.nx + (sy - seg.y1) * seg.ny) >= 0) {
            hitNormal = { nx: seg.nx, ny: seg.ny };
          } else {
            hitNormal = { nx: sign * px, ny: sign * py };
          }
        }
      }
    }

    const h1 = rayCircleHit(sx, sy, dx, dy, seg.x1, seg.y1, BALL_R);
    if (h1 && h1.t < bestT) {
      bestT = h1.t;
      hitType = 'rail';
      hitBall = null;
      hitNormal = { nx: h1.nx, ny: h1.ny };
    }
    const h2 = rayCircleHit(sx, sy, dx, dy, seg.x2, seg.y2, BALL_R);
    if (h2 && h2.t < bestT) {
      bestT = h2.t;
      hitType = 'rail';
      hitBall = null;
      hitNormal = { nx: h2.nx, ny: h2.ny };
    }
  }

  // 4. Rounded jaw knuckle posts
  for (let k = 0; k < jaws.length; k++) {
    const jw = jaws[k];
    const h = rayCircleHit(sx, sy, dx, dy, jw.x, jw.y, BALL_R + jw.r);
    if (h && h.t < bestT) {
      bestT = h.t;
      hitType = 'jaw';
      hitBall = null;
      hitNormal = { nx: h.nx, ny: h.ny };
    }
  }

  return { dist: Math.max(0, bestT), hitType, hitBall, hitNormal };
}

export function computeAimPreview(balls, angle, isLegalTargetFn = () => true, cueStats = null, tipX = 0, tipY = 0) {
  const cue = getBall(balls, 0);
  if (!cue || cue.pocketed) return null;

  const maxTargetFrac = Math.min(0.55, cueStats?.aimTargetFrac ?? 0.24);
  const maxTargetLen = cueStats?.aimTargetLen ?? 134;
  const maxDeflectLen = cueStats?.aimDeflectLen ?? 52;
  const maxRailReflectLen = cueStats?.aimRailReflectLen ?? 58;
  const maxOffset = cueStats?.maxTipOffset ?? MAX_TIP_OFFSET;
  const spinMult = cueStats?.spinMult ?? 1.0;
  const clampedTip = clampTipOffset(tipX, tipY, maxOffset);

  const dirX = Math.cos(angle);
  const dirY = Math.sin(angle);
  const ballDiam = BALL_R * 2;

  const cast = raycastScene(balls, cue.x, cue.y, dirX, dirY, [0], 1400);

  if (cast.hitType !== 'ball' || !cast.hitBall) {
    const gx = cue.x + dirX * cast.dist;
    const gy = cue.y + dirY * cast.dist;
    let railReflectEnd = null;
    if ((cast.hitType === 'rail' || cast.hitType === 'jaw') && cast.hitNormal) {
      const nx = cast.hitNormal.nx;
      const ny = cast.hitNormal.ny;
      const tx = -ny;
      const ty = nx;
      const vn = dirX * nx + dirY * ny;
      const vt = dirX * tx + dirY * ty;
      const mu = cast.hitType === 'jaw' ? MU_JAW : MU_RAIL;
      const e = cast.hitType === 'jaw' ? RESTITUTION_JAW : RESTITUTION_RAIL;
      const newVn = -vn * e;
      const jn = -vn + newVn;
      const spinProxy = clampedTip.tipX * 1.48 * spinMult;
      const jt = Math.max(-mu * jn, Math.min(mu * jn, -(vt + spinProxy) / 4.8));
      const newVt = vt + jt;
      const rx = tx * newVt + nx * newVn;
      const ry = ty * newVt + ny * newVn;
      const rLen = Math.hypot(rx, ry) || 1;
      const ux = rx / rLen;
      const uy = ry / rLen;
      const reflCast = raycastScene(balls, gx + nx * 0.2, gy + ny * 0.2, ux, uy, [0], maxRailReflectLen);
      railReflectEnd = { x: gx + ux * reflCast.dist, y: gy + uy * reflCast.dist };
    }
    return {
      ghostX: gx,
      ghostY: gy,
      hitBallId: null,
      hitType: cast.hitType,
      legal: true,
      targetEnd: null,
      targetFullEnd: null,
      targetHitType: null,
      cueDeflectEnd: null,
      railReflectEnd,
    };
  }

  const hitBall = cast.hitBall;
  const ghostX = cue.x + dirX * cast.dist;
  const ghostY = cue.y + dirY * cast.dist;
  const legal = isLegalTargetFn(hitBall.id);

  const nx0 = (hitBall.x - ghostX) / ballDiam;
  const ny0 = (hitBall.y - ghostY) / ballDiam;

  // Apply subtle real-world CIT & SIT throw angle estimate to object-ball trajectory
  let tx = -ny0;
  let ty = nx0;
  const rawCutDot = dirX * nx0 + dirY * ny0;
  const cutSign = (dirX * tx + dirY * ty) >= 0 ? 1 : -1;
  if (cutSign < 0) {
    tx = -tx;
    ty = -ty;
  }
  const cutDot = Math.min(1, Math.abs(rawCutDot));
  const cutSin = Math.sqrt(Math.max(0, 1 - cutDot * cutDot));
  // CIT throws slightly toward tangent (+t), while Right English (+tipX) throws left (-ny0, +nx0 CCW)
  const throwAng = Math.max(
    -0.042,
    Math.min(0.042, -(dirX * (-ny0) + dirY * nx0 >= 0 ? -1 : 1) * cutSin * 0.014 - clampedTip.tipX * 0.022 * spinMult)
  );
  const cosT = Math.cos(throwAng);
  const sinT = Math.sin(throwAng);
  const nx = nx0 * cosT - ny0 * sinT;
  const ny = nx0 * sinT + ny0 * cosT;

  // Full path to pocket/cushion/blocker is kept on targetFullEnd for pocket-call detection;
  // rendered target guideline scales with cue aim stat up to at most 1/3 of full path.
  const fullTargetCast = raycastScene(balls, hitBall.x, hitBall.y, nx, ny, [0, hitBall.id], 1400);
  const targetFullEnd = {
    x: hitBall.x + nx * fullTargetCast.dist,
    y: hitBall.y + ny * fullTargetCast.dist,
  };
  const visualTargetDist = Math.min(fullTargetCast.dist * maxTargetFrac, maxTargetLen);
  const targetEnd = {
    x: hitBall.x + nx * visualTargetDist,
    y: hitBall.y + ny * visualTargetDist,
  };

  // Cue ball post-impact deflection ray combining stun tangent + follow/draw curve
  let cueDeflectEnd = null;
  if (cutSin >= 0.08) {
    const spinFwd = clampedTip.tipY * 0.85 * Math.min(1.2, spinMult);
    const dvx = tx * cutSin + dirX * spinFwd;
    const dvy = ty * cutSin + dirY * spinFwd;
    const dMag = Math.hypot(dvx, dvy) || 1;
    const dux = dvx / dMag;
    const duy = dvy / dMag;
    const desiredDefLen = Math.min(maxDeflectLen, (cutSin * 0.8 + Math.abs(spinFwd) * 0.45) * maxDeflectLen);
    const defCast = raycastScene(balls, ghostX, ghostY, dux, duy, [0, hitBall.id], Math.max(12, desiredDefLen));
    cueDeflectEnd = {
      x: ghostX + dux * defCast.dist,
      y: ghostY + duy * defCast.dist,
    };
  } else if (Math.abs(clampedTip.tipY) >= 0.18) {
    const signY = clampedTip.tipY > 0 ? 1 : -1;
    const dux = dirX * signY;
    const duy = dirY * signY;
    const desiredDefLen = Math.abs(clampedTip.tipY) * maxDeflectLen * 0.62;
    const defCast = raycastScene(balls, ghostX, ghostY, dux, duy, [0, hitBall.id], desiredDefLen);
    cueDeflectEnd = {
      x: ghostX + dux * defCast.dist,
      y: ghostY + duy * defCast.dist,
    };
  }

  return {
    ghostX,
    ghostY,
    hitBallId: hitBall.id,
    hitBallX: hitBall.x,
    hitBallY: hitBall.y,
    hitType: 'ball',
    legal,
    targetEnd,
    targetFullEnd,
    targetHitType: fullTargetCast.hitType,
    cueDeflectEnd,
    railReflectEnd: null,
  };
}
