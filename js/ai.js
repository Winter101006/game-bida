// Calibrated Billiards Bot AI: Easy / Medium (100% easy, 60% hard, 30% runout) / Hard (70% runout, misses only extreme)
import {
  TABLE_W,
  TABLE_H,
  BALL_R,
  HEAD_STRING_X,
  FOOT_SPOT,
  POCKETS,
  PHYSICS_DT,
} from './constants.js';
import {
  getBall,
  cloneBalls,
  findValidCueBallPosition,
  applyCueShot,
  createShotTelemetry,
  stepPhysics,
  areBallsMoving,
} from './physics.js';
import {
  isLegalFirstHit,
  getLowestBallId,
  getRemainingBallsByGroup,
  isPlayerOnEightBall,
} from './rules.js';

export const BOT_PROFILES = Object.freeze({
  easy: Object.freeze({
    easyMake: 0.65,
    mediumMake: 0.34,
    hardMake: 0.14,
    extremeMake: 0.05,
    runoutFocusRate: 0.0,
    useBank: false,
    usePositionalSpin: false,
  }),
  medium: Object.freeze({
    easyMake: 1.0,
    mediumMake: 0.85,
    hardMake: 0.60,
    extremeMake: 0.25,
    runoutFocusRate: 0.30,
    useBank: false,
    usePositionalSpin: true,
  }),
  hard: Object.freeze({
    easyMake: 1.0,
    mediumMake: 1.0,
    hardMake: 1.0,
    extremeMake: 0.48,
    runoutFocusRate: 0.70,
    useBank: true,
    usePositionalSpin: true,
  }),
});

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function pointToSegDistSq(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-9) return wx * wx + wy * wy;
  const t = clamp((wx * vx + wy * vy) / lenSq, 0, 1);
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

function getSegmentClearance(balls, ax, ay, bx, by, ignoreIds) {
  const blockDist = BALL_R * 2 - 1.1;
  let minMargin = Infinity;
  for (const b of balls) {
    if (b.pocketed || ignoreIds.has(b.id)) continue;
    const d = Math.sqrt(pointToSegDistSq(b.x, b.y, ax, ay, bx, by));
    const margin = d - BALL_R * 2;
    if (margin < minMargin) minMargin = margin;
    if (d < blockDist) {
      return { clear: false, minMargin };
    }
  }
  return { clear: true, minMargin };
}

function getPocketAimTarget(pk) {
  if (pk.kind === 'corner') {
    return {
      x: pk.x < 10 ? 15 : TABLE_W - 15,
      y: pk.y < 10 ? 15 : TABLE_H - 15,
    };
  }
  return {
    x: pk.x,
    y: pk.y < 10 ? 4 : TABLE_H - 4,
  };
}

// Clone cue, target, 8-ball, and up to `maxObstacles` nearest corridor obstacles
function cloneCorridorBalls(balls, cue, obj, cand, radius = 120, maxObstacles = 5) {
  const pk = POCKETS[cand.pocketIdx] || POCKETS[0];
  const aimPk = getPocketAimTarget(pk);
  const rSq = radius * radius;
  const nearRSq = (radius + 55) * (radius + 55);
  const potId = cand.potTargetId ?? cand.ballId;
  const out = [];
  const candidates = [];

  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    if (b.pocketed) continue;
    const isCore = b.id === 0 || b.id === cand.ballId || b.id === potId || b.id === 8;
    if (isCore) {
      out.push({ ...b });
      continue;
    }
    const dObjSq = (b.x - obj.x) * (b.x - obj.x) + (b.y - obj.y) * (b.y - obj.y);
    if (
      dObjSq <= nearRSq
      || pointToSegDistSq(b.x, b.y, cue.x, cue.y, obj.x, obj.y) <= rSq
      || pointToSegDistSq(b.x, b.y, obj.x, obj.y, aimPk.x, aimPk.y) <= rSq
    ) {
      candidates.push({ b, dObjSq });
    }
  }

  if (candidates.length > maxObstacles) {
    candidates.sort((x, y) => x.dObjSq - y.dObjSq);
    candidates.length = maxObstacles;
  }
  for (let i = 0; i < candidates.length; i++) {
    out.push({ ...candidates[i].b });
  }
  return out;
}

function resetPlacedCue(cueBall, pos) {
  cueBall.x = pos.x;
  cueBall.y = pos.y;
  cueBall.vx = 0;
  cueBall.vy = 0;
  cueBall.spinX = 0;
  cueBall.spinY = 0;
  cueBall.spinZ = 0;
  cueBall.pocketed = false;
  cueBall.pocketIndex = -1;
  cueBall.dropAnim = 0;
}

function getTierMakeProb(difficulty, tier, rackHotRunout, profile) {
  if (difficulty === 'medium') {
    if (tier === 'easy') return 1.0;
    if (tier === 'hard') return rackHotRunout ? 0.86 : 0.56;
    if (tier === 'extreme') return 0.25;
    return rackHotRunout ? 0.98 : 0.72;
  }
  if (difficulty === 'hard') {
    return tier === 'extreme' ? profile.extremeMake : 1.0;
  }
  if (tier === 'easy') return profile.easyMake;
  if (tier === 'hard') return profile.hardMake;
  if (tier === 'extreme') return profile.extremeMake;
  return profile.mediumMake;
}

function findPocketedEntry(tel, ballId) {
  return tel.pocketedBalls?.find((p) => p.ballId === ballId) || null;
}

function hasPocketedBall(tel, ballId) {
  return Boolean(findPocketedEntry(tel, ballId));
}

function isCueNearPocket(cue, margin = 24) {
  if (!cue || cue.pocketed) return false;
  for (let i = 0; i < POCKETS.length; i++) {
    const pk = POCKETS[i];
    const r = pk.r + margin;
    const dx = cue.x - pk.x;
    const dy = cue.y - pk.y;
    if (dx * dx + dy * dy <= r * r) return true;
  }
  return false;
}

// Fast 480Hz corridor verification / 240Hz rest-leave screening for Bot AI.
// Winner is then confirmed once at full-rest via confirmShotExact960Hz().
function runFastBotSim(simBalls, angle, power, tipX, tipY, cueStats, opts = {}) {
  const simDt = PHYSICS_DT;
  const simMicro = opts.microSteps ?? (opts.stopWhenCueSlow ? 2 : 4);
  const maxTime = opts.maxTime ?? (opts.stopWhenCueSlow ? 3.8 : 2.4);
  const maxHitTime = opts.maxHitTime ?? maxTime;
  const tel = createShotTelemetry();
  applyCueShot(simBalls, angle, power, tipX, tipY, cueStats);
  const cue = getBall(simBalls, 0);
  const targetBall = opts.targetBallId ? getBall(simBalls, opts.targetBallId) : null;
  const maxSteps = Math.ceil(maxTime / simDt);

  let firstHitTime = null;
  let potTime = null;

  for (let s = 0; s < maxSteps; s++) {
    stepPhysics(simBalls, tel, simDt, simMicro, true);
    if (tel.cueScratched) break;
    if (
      opts.earlyExitOnOutcome
      && tel.firstHitBallId !== null
      && opts.matchState
      && opts.origBalls
      && !isLegalFirstHit(opts.matchState, opts.origBalls, tel.firstHitBallId)
    ) {
      break;
    }
    if (opts.forbidEight && hasPocketedBall(tel, 8)) break;

    if (targetBall && targetBall.pocketed) {
      if (potTime === null) potTime = tel.elapsed;
      const dtPot = tel.elapsed - potTime;
      const nearPk = isCueNearPocket(cue, 24);
      if (opts.earlyExitOnOutcome && !opts.stopWhenCueSlow) {
        if (dtPot >= 0.35 && !nearPk) break;
      } else if (opts.stopWhenCueSlow && dtPot >= 0.45) {
        const sp = cue && !cue.pocketed ? Math.hypot(cue.vx, cue.vy) : 0;
        if (sp < 18 && !isCueNearPocket(cue, 26)) break;
      }
    } else {
      if (tel.firstHitBallId !== null) {
        if (firstHitTime === null) firstHitTime = tel.elapsed;
      } else if (opts.earlyExitOnOutcome && tel.elapsed > maxHitTime) {
        break;
      }
      if (opts.earlyExitOnOutcome && targetBall && firstHitTime !== null) {
        const objSpeed = Math.hypot(targetBall.vx, targetBall.vy);
        if (objSpeed < 45 || tel.elapsed - firstHitTime > (opts.maxPostHitTime ?? 1.15)) break;
      }
    }

    if (!areBallsMoving(simBalls)) break;
  }

  return tel;
}

export function classifyShotDifficulty({
  cutCos = 1,
  distCueToGhost = 200,
  distObjToTarget = 200,
  minClearance = Infinity,
  kind = 'direct',
  sideAlignment = 1,
}) {
  if (kind === 'kick') return 'extreme';
  if (kind === 'bank') {
    const bankDist = distCueToGhost + distObjToTarget;
    return (cutCos >= 0.68 && bankDist <= 780 && minClearance >= 2.0) ? 'hard' : 'extreme';
  }
  if (kind === 'combo') {
    return (cutCos >= 0.68 && distCueToGhost + distObjToTarget <= 540) ? 'hard' : 'extreme';
  }

  const totalDist = distCueToGhost + distObjToTarget;

  // Razor-thin cuts, severe side-pocket jaws, keyhole squeezes, or extreme cross-table thin cuts
  if (
    cutCos < 0.30
    || (cutCos < 0.44 && totalDist > 680)
    || (totalDist > 1020 && cutCos < 0.62)
    || sideAlignment < 0.30
    || minClearance < 0.9
  ) {
    return 'extreme';
  }

  // Hangars close to pocket mouth with a clean cut are always easy
  if (distObjToTarget <= 130 && cutCos >= 0.58 && minClearance >= 1.5 && sideAlignment >= 0.48) {
    return 'easy';
  }

  // Straight / moderate cuts across normal distance
  if (cutCos >= 0.72 && totalDist <= 560 && minClearance >= 2.2 && sideAlignment >= 0.52) {
    return 'easy';
  }

  // Sharp cuts, long distance shots, tight squeeze margins, or narrow side-pocket entries
  if (
    cutCos < 0.55
    || totalDist > 640
    || (cutCos < 0.64 && totalDist > 480)
    || minClearance < 2.2
    || sideAlignment < 0.48
  ) {
    return 'hard';
  }

  return 'medium';
}

export function getCandidateTargetIds(matchState, balls) {
  if (matchState.gameType === '9ball') {
    const low = getLowestBallId(balls);
    return low ? [low] : [];
  }

  const turn = matchState.currentTurn;
  if (matchState.tableOpen) {
    const active = balls.filter((b) => !b.pocketed && b.id !== 0 && b.id !== 8).map((b) => b.id);
    if (active.length > 0) return active;
    const b8 = getBall(balls, 8);
    return b8 && !b8.pocketed ? [8] : [];
  }

  if (isPlayerOnEightBall(matchState, balls, turn)) {
    const b8 = getBall(balls, 8);
    return b8 && !b8.pocketed ? [8] : [];
  }

  const group = matchState.groups[turn];
  return getRemainingBallsByGroup(balls, group);
}

function countOpenPocketsByGroup(balls, ids) {
  let open = 0;
  for (const id of ids) {
    const obj = getBall(balls, id);
    if (!obj || obj.pocketed) continue;
    for (const pk of POCKETS) {
      const aimPk = getPocketAimTarget(pk);
      const dy = aimPk.y - obj.y;
      const dist = Math.hypot(aimPk.x - obj.x, dy);
      if (pk.kind === 'side' && Math.abs(dy / Math.max(1, dist)) < 0.36) continue;
      if (getSegmentClearance(balls, obj.x, obj.y, aimPk.x, aimPk.y, new Set([0, obj.id])).clear) {
        open++;
        break;
      }
    }
  }
  return open;
}

function getBestNextLeaveScore(matchState, postBalls, pottedId) {
  const cue = getBall(postBalls, 0);
  if (!cue || cue.pocketed) return -1000;

  const remainingTargets = getCandidateTargetIds(matchState, postBalls).filter((id) => id !== pottedId);
  if (remainingTargets.length === 0) {
    if (matchState.gameType === '8ball' && pottedId !== 8) {
      const b8 = getBall(postBalls, 8);
      if (b8 && !b8.pocketed) remainingTargets.push(8);
    } else {
      return 380;
    }
  }

  let bestNext = -Infinity;
  let openTargets = 0;

  for (const tid of remainingTargets) {
    const obj = getBall(postBalls, tid);
    if (!obj || obj.pocketed) continue;
    let ballOpen = false;
    for (const pk of POCKETS) {
      const aimPk = getPocketAimTarget(pk);
      const dxp = aimPk.x - obj.x;
      const dyp = aimPk.y - obj.y;
      const distObjToPk = Math.hypot(dxp, dyp);
      if (distObjToPk < 1) continue;
      const nx = dxp / distObjToPk;
      const ny = dyp / distObjToPk;
      const sideAlignment = pk.kind === 'side' ? Math.abs(ny) : 1;
      if (sideAlignment < 0.34) continue;

      const ghostX = obj.x - nx * BALL_R * 2;
      const ghostY = obj.y - ny * BALL_R * 2;
      if (ghostX < BALL_R || ghostX > TABLE_W - BALL_R || ghostY < BALL_R || ghostY > TABLE_H - BALL_R) continue;

      const dcx = ghostX - cue.x;
      const dcy = ghostY - cue.y;
      const distCueToGhost = Math.hypot(dcx, dcy);
      if (distCueToGhost < 2) continue;

      const cutCos = (dcx / distCueToGhost) * nx + (dcy / distCueToGhost) * ny;
      if (cutCos < 0.25) continue;

      const ignore = new Set([0, obj.id]);
      if (!getSegmentClearance(postBalls, cue.x, cue.y, ghostX, ghostY, ignore).clear) continue;
      if (!getSegmentClearance(postBalls, obj.x, obj.y, aimPk.x, aimPk.y, ignore).clear) continue;

      ballOpen = true;
      const tier = classifyShotDifficulty({
        cutCos,
        distCueToGhost,
        distObjToTarget: distObjToPk,
        minClearance: 6,
        kind: 'direct',
        sideAlignment,
      });
      const tierBoost = tier === 'easy' ? 150 : tier === 'medium' ? 55 : tier === 'hard' ? -50 : -140;
      const score = cutCos * 260 - (distCueToGhost + distObjToPk) * 0.22 + tierBoost + (sideAlignment < 0.5 ? -40 : 20);
      if (score > bestNext) bestNext = score;
    }
    if (ballOpen) openTargets++;
  }

  if (openTargets === 0) return -550;
  const pocketDanger = isCueNearPocket(cue, 16) ? -280 : 0;
  return bestNext + Math.min(openTargets, 4) * 20 + pocketDanger;
}

function findDirectCandidates(matchState, balls, cue, targetIds) {
  const candidates = [];
  let solidsOpen = 0;
  let stripesOpen = 0;
  if (matchState?.tableOpen && matchState?.gameType === '8ball') {
    solidsOpen = countOpenPocketsByGroup(balls, [1, 2, 3, 4, 5, 6, 7]);
    stripesOpen = countOpenPocketsByGroup(balls, [9, 10, 11, 12, 13, 14, 15]);
  }

  for (const id of targetIds) {
    const obj = getBall(balls, id);
    if (!obj || obj.pocketed) continue;

    for (let pkIdx = 0; pkIdx < POCKETS.length; pkIdx++) {
      const pk = POCKETS[pkIdx];
      const aimPk = getPocketAimTarget(pk);
      const dxp = aimPk.x - obj.x;
      const dyp = aimPk.y - obj.y;
      const distObjToPk = Math.hypot(dxp, dyp);
      if (distObjToPk < 1) continue;

      const nx = dxp / distObjToPk;
      const ny = dyp / distObjToPk;
      const sideAlignment = pk.kind === 'side' ? Math.abs(ny) : 1;
      if (sideAlignment < 0.28) continue;

      const ghostX = obj.x - nx * BALL_R * 2;
      const ghostY = obj.y - ny * BALL_R * 2;
      if (ghostX < BALL_R || ghostX > TABLE_W - BALL_R || ghostY < BALL_R || ghostY > TABLE_H - BALL_R) continue;

      const dcx = ghostX - cue.x;
      const dcy = ghostY - cue.y;
      const distCueToGhost = Math.hypot(dcx, dcy);
      if (distCueToGhost < 1) continue;

      const dirX = dcx / distCueToGhost;
      const dirY = dcy / distCueToGhost;
      const cutCos = dirX * nx + dirY * ny;
      if (cutCos < 0.18) continue;

      const ignore = new Set([0, obj.id]);
      const cuePath = getSegmentClearance(balls, cue.x, cue.y, ghostX, ghostY, ignore);
      if (!cuePath.clear) continue;
      const objPath = getSegmentClearance(balls, obj.x, obj.y, aimPk.x, aimPk.y, ignore);
      if (!objPath.clear) continue;

      const minClearance = Math.min(cuePath.minMargin, objPath.minMargin);
      const tier = classifyShotDifficulty({
        cutCos,
        distCueToGhost,
        distObjToTarget: distObjToPk,
        minClearance,
        kind: 'direct',
        sideAlignment,
      });

      const effectiveObjDist = distObjToPk / Math.max(0.36, cutCos);
      const basePower = clamp(0.30 + (distCueToGhost + effectiveObjDist) / 2050, 0.32, 0.74);
      const groupBonus = (matchState?.tableOpen && matchState?.gameType === '8ball')
        ? (obj.id <= 7 ? solidsOpen * 22 : obj.id >= 9 ? stripesOpen * 22 : 0)
        : 0;
      const tierPreference = tier === 'easy' ? 180 : tier === 'medium' ? 85 : tier === 'hard' ? 0 : -160;
      const baseScore = cutCos * 430
        - distCueToGhost * 0.21
        - distObjToPk * 0.24
        + Math.min(minClearance, 24) * 1.4
        + (pk.kind === 'corner' ? 18 : 0)
        + groupBonus
        + tierPreference;

      const rawAngle = Math.atan2(dirY, dirX);
      const cutCross = dirX * ny - dirY * nx;
      const citComp = clamp(cutCross * 0.044, -0.036, 0.036);
      const cosC = Math.cos(citComp);
      const sinC = Math.sin(citComp);
      const nxComp = nx * cosC - ny * sinC;
      const nyComp = nx * sinC + ny * cosC;
      const compGhostX = obj.x - nxComp * BALL_R * 2;
      const compGhostY = obj.y - nyComp * BALL_R * 2;
      const compAngle = (
        compGhostX >= BALL_R && compGhostX <= TABLE_W - BALL_R
        && compGhostY >= BALL_R && compGhostY <= TABLE_H - BALL_R
      ) ? Math.atan2(compGhostY - cue.y, compGhostX - cue.x) : rawAngle;

      candidates.push({
        kind: 'direct',
        ballId: obj.id,
        potTargetId: obj.id,
        pocketIdx: pkIdx,
        angle: compAngle,
        rawAngle,
        power: basePower,
        tipX: 0,
        tipY: 0,
        cutCos,
        distCueToGhost,
        distObjToTarget: distObjToPk,
        minClearance,
        sideAlignment,
        tier,
        baseScore,
      });
    }
  }
  candidates.sort((a, b) => b.baseScore - a.baseScore);
  return candidates;
}

function findBankCandidates(balls, cue, targetIds) {
  const candidates = [];
  const rails = [
    { axis: 'y', pos: BALL_R },
    { axis: 'y', pos: TABLE_H - BALL_R },
    { axis: 'x', pos: BALL_R },
    { axis: 'x', pos: TABLE_W - BALL_R },
  ];

  for (const id of targetIds) {
    const obj = getBall(balls, id);
    if (!obj || obj.pocketed) continue;

    for (let pkIdx = 0; pkIdx < POCKETS.length; pkIdx++) {
      const pk = POCKETS[pkIdx];
      const aimPk = getPocketAimTarget(pk);
      for (const rail of rails) {
        let bounceX;
        let bounceY;
        if (rail.axis === 'y') {
          if (Math.abs(aimPk.y - rail.pos) < 30 || Math.abs(obj.y - rail.pos) < 8) continue;
          const mirrorY = rail.pos + (rail.pos - aimPk.y) * 0.92;
          const denom = mirrorY - obj.y;
          if (Math.abs(denom) < 1e-4) continue;
          const t = (rail.pos - obj.y) / denom;
          if (t <= 0.05 || t >= 0.95) continue;
          bounceX = obj.x + (aimPk.x - obj.x) * t;
          bounceY = rail.pos;
          if (bounceX < 58 || bounceX > TABLE_W - 58) continue;
          if (Math.abs(bounceX - TABLE_W / 2) < 48) continue;
        } else {
          if (Math.abs(aimPk.x - rail.pos) < 30 || Math.abs(obj.x - rail.pos) < 8) continue;
          const mirrorX = rail.pos + (rail.pos - aimPk.x) * 0.92;
          const denom = mirrorX - obj.x;
          if (Math.abs(denom) < 1e-4) continue;
          const t = (rail.pos - obj.x) / denom;
          if (t <= 0.05 || t >= 0.95) continue;
          bounceX = rail.pos;
          bounceY = obj.y + (aimPk.y - obj.y) * t;
          if (bounceY < 58 || bounceY > TABLE_H - 58) continue;
        }

        const dx1 = bounceX - obj.x;
        const dy1 = bounceY - obj.y;
        const d1 = Math.hypot(dx1, dy1);
        const dx2 = aimPk.x - bounceX;
        const dy2 = aimPk.y - bounceY;
        const d2 = Math.hypot(dx2, dy2);
        if (d1 < 12 || d2 < 20) continue;

        const nx = dx1 / d1;
        const ny = dy1 / d1;
        const ghostX = obj.x - nx * BALL_R * 2;
        const ghostY = obj.y - ny * BALL_R * 2;
        if (ghostX < BALL_R || ghostX > TABLE_W - BALL_R || ghostY < BALL_R || ghostY > TABLE_H - BALL_R) continue;

        const dcx = ghostX - cue.x;
        const dcy = ghostY - cue.y;
        const distCueToGhost = Math.hypot(dcx, dcy);
        if (distCueToGhost < 1) continue;

        const dirX = dcx / distCueToGhost;
        const dirY = dcy / distCueToGhost;
        const cutCos = dirX * nx + dirY * ny;
        if (cutCos < 0.45) continue;

        const ignore = new Set([0, obj.id]);
        const c1 = getSegmentClearance(balls, cue.x, cue.y, ghostX, ghostY, ignore);
        if (!c1.clear) continue;
        const c2 = getSegmentClearance(balls, obj.x, obj.y, bounceX, bounceY, ignore);
        if (!c2.clear) continue;
        const c3 = getSegmentClearance(balls, bounceX, bounceY, aimPk.x, aimPk.y, ignore);
        if (!c3.clear) continue;

        const minClearance = Math.min(c1.minMargin, c2.minMargin, c3.minMargin);
        const totalObjDist = d1 + d2;
        const tier = classifyShotDifficulty({
          cutCos,
          distCueToGhost,
          distObjToTarget: totalObjDist,
          minClearance,
          kind: 'bank',
          sideAlignment: 1,
        });

        candidates.push({
          kind: 'bank',
          ballId: obj.id,
          potTargetId: obj.id,
          pocketIdx: pkIdx,
          angle: Math.atan2(dirY, dirX),
          power: clamp(0.46 + (distCueToGhost + totalObjDist) / 1350, 0.44, 0.86),
          tipX: 0,
          tipY: 0,
          cutCos,
          distCueToGhost,
          distObjToTarget: totalObjDist,
          minClearance,
          sideAlignment: 1,
          tier,
          baseScore: cutCos * 260 - (distCueToGhost + totalObjDist) * 0.22,
        });
      }
    }
  }
  candidates.sort((a, b) => b.baseScore - a.baseScore);
  return candidates;
}

function findComboCandidates(matchState, balls, cue, targetIds) {
  const candidates = [];
  const targetSet = new Set(targetIds);
  const secondaryBalls = balls.filter((b) => !b.pocketed && b.id !== 0 && (
    matchState.gameType === '9ball' ? b.id >= 1 : (b.id !== 8 && targetSet.has(b.id))
  ));

  for (const firstId of targetIds) {
    const ballA = getBall(balls, firstId);
    if (!ballA || ballA.pocketed) continue;

    for (const ballB of secondaryBalls) {
      if (ballB.id === ballA.id) continue;
      for (let pkIdx = 0; pkIdx < POCKETS.length; pkIdx++) {
        const pk = POCKETS[pkIdx];
        const aimPk = getPocketAimTarget(pk);
        const dxp = aimPk.x - ballB.x;
        const dyp = aimPk.y - ballB.y;
        const distBPk = Math.hypot(dxp, dyp);
        if (distBPk < 1) continue;
        const nxB = dxp / distBPk;
        const nyB = dyp / distBPk;
        if (pk.kind === 'side' && Math.abs(nyB) < 0.4) continue;

        const ghostBX = ballB.x - nxB * BALL_R * 2;
        const ghostBY = ballB.y - nyB * BALL_R * 2;
        const dxAB = ghostBX - ballA.x;
        const dyAB = ghostBY - ballA.y;
        const distAB = Math.hypot(dxAB, dyAB);
        if (distAB < 2 || distAB > 320) continue;
        const nxA = dxAB / distAB;
        const nyA = dyAB / distAB;
        const cosAB = nxA * nxB + nyA * nyB;
        if (cosAB < 0.60) continue;

        const ghostAX = ballA.x - nxA * BALL_R * 2;
        const ghostAY = ballA.y - nyA * BALL_R * 2;
        if (ghostAX < BALL_R || ghostAX > TABLE_W - BALL_R || ghostAY < BALL_R || ghostAY > TABLE_H - BALL_R) continue;

        const dxCA = ghostAX - cue.x;
        const dyCA = ghostAY - cue.y;
        const distCA = Math.hypot(dxCA, dyCA);
        if (distCA < 2) continue;
        const dirX = dxCA / distCA;
        const dirY = dyCA / distCA;
        const cosCA = dirX * nxA + dirY * nyA;
        if (cosCA < 0.65) continue;

        const ignore = new Set([0, ballA.id, ballB.id]);
        if (!getSegmentClearance(balls, cue.x, cue.y, ghostAX, ghostAY, ignore).clear) continue;
        if (!getSegmentClearance(balls, ballA.x, ballA.y, ghostBX, ghostBY, ignore).clear) continue;
        if (!getSegmentClearance(balls, ballB.x, ballB.y, aimPk.x, aimPk.y, ignore).clear) continue;

        const minCut = Math.min(cosAB, cosCA);
        const totalDist = distCA + distAB + distBPk;
        candidates.push({
          kind: 'combo',
          ballId: ballA.id,
          potTargetId: ballB.id,
          pocketIdx: pkIdx,
          angle: Math.atan2(dirY, dirX),
          power: clamp(0.45 + totalDist / 1350, 0.44, 0.85),
          tipX: 0,
          tipY: 0,
          cutCos: minCut,
          distCueToGhost: distCA,
          distObjToTarget: distAB + distBPk,
          minClearance: 4,
          sideAlignment: 1,
          tier: classifyShotDifficulty({
            cutCos: minCut,
            distCueToGhost: distCA,
            distObjToTarget: distAB + distBPk,
            minClearance: 4,
            kind: 'combo',
          }),
          baseScore: minCut * 240 - totalDist * 0.24,
        });
      }
    }
  }

  candidates.sort((a, b) => b.baseScore - a.baseScore);
  return candidates.slice(0, 3);
}

function chooseBallInHandPlacement(balls, targetIds, kitchenOnly) {
  const maxX = kitchenOnly ? HEAD_STRING_X - 2 : TABLE_W - BALL_R - 6;
  const minX = BALL_R + 6;
  let best = null;

  for (const id of targetIds) {
    const obj = getBall(balls, id);
    if (!obj || obj.pocketed) continue;

    for (const pk of POCKETS) {
      const aimPk = getPocketAimTarget(pk);
      const dxp = aimPk.x - obj.x;
      const dyp = aimPk.y - obj.y;
      const distObj = Math.hypot(dxp, dyp);
      if (distObj < 1) continue;
      const nx = dxp / distObj;
      const ny = dyp / distObj;
      const sideAlignment = pk.kind === 'side' ? Math.abs(ny) : 1;
      if (sideAlignment < 0.42) continue;

      const ignore = new Set([0, obj.id]);
      if (!getSegmentClearance(balls, obj.x, obj.y, aimPk.x, aimPk.y, ignore).clear) continue;

      for (const offset of [150, 220, 95]) {
        const tx = clamp(obj.x - nx * (BALL_R * 2 + offset), minX, maxX);
        const ty = clamp(obj.y - ny * (BALL_R * 2 + offset), BALL_R + 6, TABLE_H - BALL_R - 6);
        const placed = findValidCueBallPosition(balls, tx, ty, kitchenOnly);
        if (!placed) continue;

        const ghostX = obj.x - nx * BALL_R * 2;
        const ghostY = obj.y - ny * BALL_R * 2;
        if (!getSegmentClearance(balls, placed.x, placed.y, ghostX, ghostY, ignore).clear) continue;

        const dcx = ghostX - placed.x;
        const dcy = ghostY - placed.y;
        const dc = Math.hypot(dcx, dcy);
        if (dc < 8) continue;
        const cutCos = (dcx / dc) * nx + (dcy / dc) * ny;
        const score = cutCos * 420 - distObj * 0.22 - dc * 0.15 + (pk.kind === 'corner' ? 20 : 0);
        if (!best || score > best.score) {
          best = { pos: placed, score };
        }
      }
    }
  }

  if (best) return best.pos;
  const fallbackX = kitchenOnly ? HEAD_STRING_X - 24 : TABLE_W * 0.35;
  return findValidCueBallPosition(balls, fallbackX, TABLE_H / 2, kitchenOnly);
}

function verifyCandidateShot(matchState, balls, cand, cueStats) {
  const approxSpeed = Math.max(380, (cueStats?.maxShotSpeed ?? 2350) * Math.pow(cand.power, 1.62));
  const maxHitTime = clamp(cand.distCueToGhost / approxSpeed * 1.45 + 0.18, 0.35, 1.5);
  const maxPostHitTime = clamp(cand.distObjToTarget / (approxSpeed * Math.max(0.28, cand.cutCos)) * 1.55 + 0.25, 0.45, 1.4);
  const maxSimTime = clamp(maxHitTime + maxPostHitTime + 0.35, 1.3, 2.7);
  const potBallId = cand.potTargetId ?? cand.ballId;
  const forbidEight = potBallId !== 8 && matchState.gameType === '8ball';
  const cueRef = getBall(balls, 0);
  const objRef = getBall(balls, cand.ballId);
  const simSlice = (rad = 120, maxObs = 5) => (cueRef && objRef && cand.kind !== 'bank')
    ? cloneCorridorBalls(balls, cueRef, objRef, cand, rad, maxObs)
    : cloneBalls(balls);

  const step = clamp(5.8 / Math.max(90, cand.distCueToGhost), 0.0055, 0.024);
  const rawAngles = cand.kind === 'bank'
    ? (balls.length > 10
      ? [cand.angle, cand.angle + 0.024, cand.angle - 0.024]
      : [cand.angle, cand.angle + 0.024, cand.angle - 0.024, cand.angle + 0.044])
    : [
      cand.angle,
      cand.rawAngle ?? cand.angle,
      cand.angle + step,
      cand.angle - step,
      ...(cand.distCueToGhost > 380 || cand.cutCos < 0.72
        ? [cand.angle + step * 2, cand.angle - step * 2]
        : []),
    ];
  const tryAngles = [];
  for (const a of rawAngles) {
    if (!tryAngles.some((prev) => Math.abs(prev - a) < 0.003)) {
      tryAngles.push(a);
    }
  }

  let bestResult = null;
  let scratchAngle = null;

  for (let i = 0; i < tryAngles.length; i++) {
    const testAngle = tryAngles[i];
    const simBalls = simSlice(95, 3);
    const tel = runFastBotSim(simBalls, testAngle, cand.power, cand.tipX || 0, cand.tipY || 0, cueStats, {
      maxTime: maxSimTime,
      maxHitTime,
      maxPostHitTime,
      microSteps: balls.length > 10 ? 3 : 4,
      targetBallId: potBallId,
      earlyExitOnOutcome: true,
      forbidEight,
      matchState,
      origBalls: balls,
    });
    const legalHit = isLegalFirstHit(matchState, balls, tel.firstHitBallId);
    const hitEarlyEight = forbidEight && hasPocketedBall(tel, 8);
    const pottedEntry = findPocketedEntry(tel, potBallId);
    const targetPotted = Boolean(pottedEntry);

    if (legalHit && !tel.cueScratched && !hitEarlyEight && targetPotted) {
      return {
        verified: true,
        angle: testAngle,
        power: cand.power,
        tipX: cand.tipX || 0,
        tipY: cand.tipY || 0,
        pocketIdx: pottedEntry ? pottedEntry.pocketIndex : cand.pocketIdx,
        simBalls,
        legalSafe: true,
      };
    }

    if (legalHit && targetPotted && !hitEarlyEight && tel.cueScratched && scratchAngle === null) {
      scratchAngle = testAngle;
    }

    if (!bestResult && legalHit && !tel.cueScratched && !hitEarlyEight) {
      bestResult = {
        verified: false,
        angle: testAngle,
        power: cand.power,
        tipX: 0,
        tipY: 0,
        pocketIdx: cand.pocketIdx,
        simBalls,
        legalSafe: true,
      };
    }
  }

  // Scratch rescue: if target potted cleanly but natural cue track scratched, soften power / apply Draw or Follow
  if (scratchAngle !== null) {
    for (const rescue of [
      { tipY: -0.65, pMul: 0.72 },
      { tipY: 0, pMul: 0.74 },
      { tipY: 0.65, pMul: 1.04 },
    ]) {
      const pwr = clamp(cand.power * rescue.pMul, 0.30, 0.78);
      const simBalls = simSlice(150, 5);
      const tel = runFastBotSim(simBalls, scratchAngle, pwr, 0, rescue.tipY, cueStats, {
        maxTime: maxSimTime,
        maxHitTime,
        maxPostHitTime,
        targetBallId: potBallId,
        earlyExitOnOutcome: true,
        forbidEight,
        matchState,
        origBalls: balls,
      });
      const legalHit = isLegalFirstHit(matchState, balls, tel.firstHitBallId);
      const hitEarlyEight = forbidEight && hasPocketedBall(tel, 8);
      const pottedEntry = findPocketedEntry(tel, potBallId);
      if (legalHit && !tel.cueScratched && !hitEarlyEight && pottedEntry) {
        return {
          verified: true,
          angle: scratchAngle,
          power: pwr,
          tipX: 0,
          tipY: rescue.tipY,
          pocketIdx: pottedEntry.pocketIndex,
          simBalls,
          legalSafe: true,
        };
      }
    }
  }

  return bestResult || {
    verified: false,
    angle: cand.angle,
    power: cand.power,
    tipX: 0,
    tipY: 0,
    pocketIdx: cand.pocketIdx,
    simBalls: null,
    legalSafe: false,
  };
}

function optimizePositionalSpin(matchState, balls, cand, bestVerified, cueStats) {
  const potBallId = cand.potTargetId ?? cand.ballId;
  const forbidEight = potBallId !== 8 && matchState.gameType === '8ball';
  const maxSimTime = clamp(2.4 + (cand.distCueToGhost + cand.distObjToTarget) / 340, 2.7, 3.4);
  const simDt = PHYSICS_DT;
  const cueRef = getBall(balls, 0);
  const objRef = getBall(balls, cand.ballId);
  const simSlice = () => (cueRef && objRef && cand.kind !== 'bank')
    ? cloneCorridorBalls(balls, cueRef, objRef, cand, 130, 4)
    : cloneBalls(balls);

  let baseSimBalls;
  let baseFailed = false;
  if (bestVerified.simBalls) {
    baseSimBalls = cloneBalls(bestVerified.simBalls);
    const settleTel = createShotTelemetry();
    const maxSettleSteps = Math.ceil(2.4 / simDt);
    const baseCue = getBall(baseSimBalls, 0);
    for (let s = 0; s < maxSettleSteps; s++) {
      if (!areBallsMoving(baseSimBalls)) break;
      stepPhysics(baseSimBalls, settleTel, simDt, 2, true);
      if (settleTel.cueScratched || (forbidEight && hasPocketedBall(settleTel, 8))) {
        baseFailed = true;
        break;
      }
      if (s > 35 && (!baseCue || baseCue.pocketed || (Math.hypot(baseCue.vx, baseCue.vy) < 18 && !isCueNearPocket(baseCue, 26)))) {
        break;
      }
    }
  } else {
    baseSimBalls = simSlice();
    const baseTel = runFastBotSim(baseSimBalls, bestVerified.angle, bestVerified.power, bestVerified.tipX, bestVerified.tipY, cueStats, {
      maxTime: maxSimTime,
      microSteps: 2,
      targetBallId: potBallId,
      stopWhenCueSlow: true,
      forbidEight,
    });
    if (baseTel.cueScratched || (forbidEight && hasPocketedBall(baseTel, 8))) {
      baseFailed = true;
    }
  }

  let bestLeave = baseFailed ? -2000 : getBestNextLeaveScore(matchState, baseSimBalls, potBallId);
  let chosen = {
    angle: bestVerified.angle,
    power: bestVerified.power,
    tipX: bestVerified.tipX,
    tipY: bestVerified.tipY,
    leaveScore: bestLeave,
  };

  if (bestLeave > 230) return chosen;

  const spinTrials = [
    { tipY: 0, pMul: 0.78 },
    { tipY: 0.58, pMul: 0.96 },
    { tipY: -0.58, pMul: 1.04 },
  ];

  for (const trial of spinTrials) {
    const pwr = clamp(cand.power * trial.pMul, 0.28, 0.88);
    const simBalls = simSlice();
    const tel = runFastBotSim(simBalls, bestVerified.angle, pwr, 0, trial.tipY, cueStats, {
      maxTime: maxSimTime,
      microSteps: 2,
      targetBallId: potBallId,
      stopWhenCueSlow: true,
      forbidEight,
      matchState,
      origBalls: balls,
    });
    const legalHit = isLegalFirstHit(matchState, balls, tel.firstHitBallId);
    const hitEarlyEight = forbidEight && hasPocketedBall(tel, 8);
    if (!legalHit || tel.cueScratched || hitEarlyEight || !hasPocketedBall(tel, potBallId)) continue;

    const leaveScore = getBestNextLeaveScore(matchState, simBalls, potBallId);
    if (leaveScore > bestLeave + 6) {
      bestLeave = leaveScore;
      chosen = {
        angle: bestVerified.angle,
        power: pwr,
        tipX: 0,
        tipY: trial.tipY,
        leaveScore,
      };
    }
  }

  return chosen;
}

function applyControlledMiss(matchState, balls, baseShot, cand, cueStats, rng) {
  const targetBallId = cand.potTargetId ?? cand.ballId;
  const tier = cand.tier;
  const baseAngles = tier === 'extreme'
    ? [0.036, -0.036, 0.055, -0.055]
    : tier === 'easy'
      ? [0.068, -0.068, 0.092, -0.092]
      : [0.058, -0.058, 0.082, -0.082];
  const signFirst = rng() < 0.5 ? 1 : -1;
  const forbidEight = targetBallId !== 8 && matchState.gameType === '8ball';
  const cueRef = getBall(balls, 0);
  const objRef = getBall(balls, cand.ballId);

  for (const rawDelta of baseAngles) {
    const missAngle = baseShot.angle + rawDelta * signFirst;
    const simBalls = (cueRef && objRef && cand.kind === 'direct')
      ? cloneCorridorBalls(balls, cueRef, objRef, cand, 120, 5)
      : cloneBalls(balls);
    const tel = runFastBotSim(simBalls, missAngle, baseShot.power * 0.90, 0, 0, cueStats, {
      maxTime: 1.9,
      maxHitTime: 1.0,
      maxPostHitTime: 1.0,
      targetBallId,
      earlyExitOnOutcome: true,
      forbidEight,
      matchState,
      origBalls: balls,
    });
    if (
      isLegalFirstHit(matchState, balls, tel.firstHitBallId)
      && !tel.cueScratched
      && !hasPocketedBall(tel, targetBallId)
      && !(forbidEight && hasPocketedBall(tel, 8))
    ) {
      return {
        angle: missAngle,
        power: clamp(baseShot.power * 0.90, 0.28, 0.72),
        tipX: 0,
        tipY: 0,
      };
    }
  }

  return {
    angle: baseShot.angle + signFirst * 0.044,
    power: clamp(baseShot.power * 0.85, 0.28, 0.68),
    tipX: 0,
    tipY: 0,
  };
}

function findLegalSafetyOrKick(matchState, balls, cue, targetIds, difficulty, cueStats, rng) {
  let bestDirect = null;
  for (const id of targetIds) {
    const obj = getBall(balls, id);
    if (!obj || obj.pocketed) continue;
    const baseAngle = Math.atan2(obj.y - cue.y, obj.x - cue.x);
    const dist = Math.hypot(obj.x - cue.x, obj.y - cue.y);
    const edgeOffset = Math.atan2(BALL_R * 0.85, Math.max(40, dist));

    for (const ang of [baseAngle, baseAngle + edgeOffset, baseAngle - edgeOffset]) {
      const targetPtX = cue.x + Math.cos(ang) * dist;
      const targetPtY = cue.y + Math.sin(ang) * dist;
      const ignore = new Set([0, obj.id]);
      if (!getSegmentClearance(balls, cue.x, cue.y, targetPtX, targetPtY, ignore).clear) continue;

      const simBalls = cloneBalls(balls);
      const pwr = difficulty === 'easy' ? 0.42 : 0.38;
      const tel = runFastBotSim(simBalls, ang, pwr, 0, 0, cueStats, {
        maxTime: 1.4,
        microSteps: 2,
        targetBallId: obj.id,
        earlyExitOnOutcome: true,
        matchState,
        origBalls: balls,
      });
      if (isLegalFirstHit(matchState, balls, tel.firstHitBallId) && !tel.cueScratched) {
        return {
          angle: ang + (difficulty === 'easy' ? (rng() - 0.5) * 0.04 : 0),
          power: pwr,
          tipX: 0,
          tipY: 0,
          calledPocket: 0,
        };
      }
      if (!bestDirect) {
        bestDirect = { angle: ang, power: pwr, tipX: 0, tipY: 0, calledPocket: 0 };
      }
    }
  }
  if (bestDirect) return bestDirect;

  const rails = [BALL_R, TABLE_H - BALL_R, BALL_R, TABLE_W - BALL_R];
  for (const id of targetIds) {
    const obj = getBall(balls, id);
    if (!obj || obj.pocketed) continue;
    const mirrorPts = [
      { x: obj.x, y: 2 * rails[0] - obj.y },
      { x: obj.x, y: 2 * rails[1] - obj.y },
      { x: 2 * rails[2] - obj.x, y: obj.y },
      { x: 2 * rails[3] - obj.x, y: obj.y },
    ];
    for (const m of mirrorPts) {
      const ang = Math.atan2(m.y - cue.y, m.x - cue.x);
      const simBalls = cloneBalls(balls);
      const tel = runFastBotSim(simBalls, ang, 0.54, 0, 0, cueStats, {
        maxTime: 1.6,
        microSteps: 2,
        targetBallId: obj.id,
        earlyExitOnOutcome: true,
        matchState,
        origBalls: balls,
      });
      if (isLegalFirstHit(matchState, balls, tel.firstHitBallId) && !tel.cueScratched) {
        return { angle: ang, power: 0.54, tipX: 0, tipY: 0, calledPocket: 0 };
      }
    }
  }

  const fallback = getBall(balls, targetIds[0]) || getBall(balls, 8) || { x: FOOT_SPOT.x, y: FOOT_SPOT.y };
  return {
    angle: Math.atan2(fallback.y - cue.y, fallback.x - cue.x),
    power: 0.45,
    tipX: 0,
    tipY: 0,
    calledPocket: 0,
  };
}

function confirmShotExact960Hz(matchState, balls, cand, shot, cueStats) {
  const cueRef = getBall(balls, 0);
  const objRef = getBall(balls, cand.ballId);
  const useCorridor = balls.length > 10 && cueRef && objRef && cand.kind !== 'bank';
  const simBalls = useCorridor
    ? cloneCorridorBalls(balls, cueRef, objRef, cand, 165, 4)
    : cloneBalls(balls);
  const tel = createShotTelemetry();
  const potBallId = cand.potTargetId ?? cand.ballId;
  const forbidEight = potBallId !== 8 && matchState.gameType === '8ball';
  const confirmMicro = balls.length > 10 ? 4 : 8;
  applyCueShot(simBalls, shot.angle, shot.power, shot.tipX || 0, shot.tipY || 0, cueStats);
  const cue = getBall(simBalls, 0);
  const targetBall = getBall(simBalls, potBallId);
  const maxSteps = Math.ceil(4.6 / PHYSICS_DT);
  let potTime = null;

  for (let s = 0; s < maxSteps; s++) {
    stepPhysics(simBalls, tel, PHYSICS_DT, confirmMicro, true);
    if (tel.cueScratched) break;
    if (tel.firstHitBallId !== null && !isLegalFirstHit(matchState, balls, tel.firstHitBallId)) break;
    if (forbidEight && hasPocketedBall(tel, 8)) break;
    if (targetBall && targetBall.pocketed) {
      if (potTime === null) potTime = tel.elapsed;
      const sp = cue && !cue.pocketed ? Math.hypot(cue.vx, cue.vy) : 0;
      // 14px/s stops within <= 1px under cloth settle decel (safe to early-exit outside pocket throat)
      if (tel.elapsed - potTime >= 0.50 && sp < 14 && !isCueNearPocket(cue, 24)) break;
    }
    if (!areBallsMoving(simBalls)) break;
  }

  const legalHit = isLegalFirstHit(matchState, balls, tel.firstHitBallId);
  const hitEarlyEight = forbidEight && hasPocketedBall(tel, 8);
  const pottedEntry = findPocketedEntry(tel, potBallId);
  const targetPotted = Boolean(pottedEntry);
  return {
    ok: Boolean(legalHit && !tel.cueScratched && !hitEarlyEight && targetPotted),
    pocketIdx: pottedEntry ? pottedEntry.pocketIndex : cand.pocketIdx,
    cueScratched: tel.cueScratched,
    targetPotted,
    legalSafe: Boolean(legalHit && !tel.cueScratched && !hitEarlyEight),
  };
}

export function chooseBotMove(matchState, balls, difficulty = 'medium', cueStats = null, options = {}) {
  const profile = BOT_PROFILES[difficulty] || BOT_PROFILES.medium;
  const rng = typeof options?.rng === 'function' ? options.rng : Math.random;
  const rackHotRunout = options?.rackHotRunout !== undefined
    ? Boolean(options.rackHotRunout)
    : rng() < profile.runoutFocusRate;

  const workingBalls = cloneBalls(balls);
  const cueOrig = getBall(workingBalls, 0);
  if (!cueOrig) return { angle: 0, power: 0.5, tipX: 0, tipY: 0, placePos: null, calledPocket: 0 };

  const targetIds = getCandidateTargetIds(matchState, workingBalls);

  // Break shot: vary kitchen break lane slightly so breaks produce organic varied spreads
  if (matchState.isBreakShot) {
    let breakPlacePos = null;
    if (matchState.ballInHand || cueOrig.pocketed) {
      const breakYChoices = [175, 222, 250, 278, 325];
      const pickY = breakYChoices[Math.floor(rng() * breakYChoices.length)];
      const pickX = HEAD_STRING_X - 6 - rng() * 14;
      breakPlacePos = findValidCueBallPosition(workingBalls, pickX, pickY, true);
      if (breakPlacePos) resetPlacedCue(cueOrig, breakPlacePos);
    }
    const apex = (matchState.gameType === '9ball' ? getBall(workingBalls, 1) : null) || {
      x: FOOT_SPOT.x,
      y: FOOT_SPOT.y,
    };
    const exactAngle = Math.atan2(apex.y - cueOrig.y, apex.x - cueOrig.x);
    const jitter = difficulty === 'easy' ? (rng() - 0.5) * 0.018 : (rng() - 0.5) * 0.008;
    const pwr = difficulty === 'easy' ? 0.80 + rng() * 0.10 : 0.96 + rng() * 0.04;
    const tipY = difficulty === 'easy' ? 0 : (rng() < 0.5 ? 0.14 : -0.10);
    return {
      angle: exactAngle + jitter,
      power: clamp(pwr, 0.78, 1.0),
      tipX: (rng() - 0.5) * 0.12,
      tipY,
      placePos: breakPlacePos,
      calledPocket: 0,
    };
  }

  let placePos = null;
  if (matchState.ballInHand || cueOrig.pocketed) {
    placePos = chooseBallInHandPlacement(workingBalls, targetIds, matchState.kitchenOnly);
    if (placePos) resetPlacedCue(cueOrig, placePos);
  }

  const directCands = findDirectCandidates(matchState, workingBalls, cueOrig, targetIds);
  let candidatePool = directCands;
  if (difficulty === 'hard' && (candidatePool.length === 0 || candidatePool[0].tier === 'extreme')) {
    const bankCands = findBankCandidates(workingBalls, cueOrig, targetIds);
    const comboCands = findComboCandidates(matchState, workingBalls, cueOrig, targetIds);
    candidatePool = [...directCands, ...bankCands, ...comboCands].sort((a, b) => b.baseScore - a.baseScore);
  } else if (candidatePool.length === 0 && rackHotRunout) {
    const comboCands = findComboCandidates(matchState, workingBalls, cueOrig, targetIds);
    candidatePool = comboCands;
  }

  if (candidatePool.length === 0) {
    const fallbackMove = findLegalSafetyOrKick(matchState, workingBalls, cueOrig, targetIds, difficulty, cueStats, rng);
    return { ...fallbackMove, placePos };
  }

  const usePositional = (difficulty === 'hard' && rackHotRunout) || (difficulty === 'medium' && rackHotRunout);
  const maxCheck = Math.min(candidatePool.length, usePositional || difficulty === 'hard' ? 4 : 3);
  const verifiedList = [];
  let bestFallbackSafe = null;
  let highConfidenceVerified = 0;

  for (let i = 0; i < maxCheck; i++) {
    const c = candidatePool[i];
    const ver = verifyCandidateShot(matchState, workingBalls, c, cueStats);
    if (ver.verified) {
      const potTargetId = c.potTargetId ?? c.ballId;
      const candMake = getTierMakeProb(difficulty, c.tier, rackHotRunout, profile);
      const reliabilityBonus = candMake * 1200;
      const leaveScore = ver.simBalls ? getBestNextLeaveScore(matchState, ver.simBalls, potTargetId) : -200;
      const leaveWeight = difficulty === 'hard' ? (rackHotRunout ? 1.35 : 0.55) : (rackHotRunout ? 1.15 : 0);
      const potEase = c.baseScore * 0.45 + reliabilityBonus;
      verifiedList.push({
        cand: c,
        ver,
        leaveScore,
        reliabilityBonus,
        rankScore: potEase + leaveWeight * leaveScore,
      });
      if (candMake >= 0.95) highConfidenceVerified++;
      if (!usePositional || (highConfidenceVerified >= 1 && leaveScore > 165) || highConfidenceVerified >= 2) break;
    } else if (!bestFallbackSafe && ver.legalSafe) {
      bestFallbackSafe = { cand: c, ver };
    }
  }

  verifiedList.sort((a, b) => b.rankScore - a.rankScore);

  let chosenCand = candidatePool[0];
  let bestVerified = null;
  const origVerified = verifiedList[0]?.ver || null;

  if (verifiedList.length > 0) {
    if (usePositional && profile.usePositionalSpin && verifiedList[0].cand.tier !== 'extreme') {
      const topEntry = verifiedList[0];
      const opt = optimizePositionalSpin(matchState, workingBalls, topEntry.cand, topEntry.ver, cueStats);
      chosenCand = topEntry.cand;
      bestVerified = {
        ...topEntry.ver,
        angle: opt.angle,
        power: opt.power,
        tipX: opt.tipX,
        tipY: opt.tipY,
      };
    } else {
      chosenCand = verifiedList[0].cand;
      bestVerified = verifiedList[0].ver;
    }
  } else if (bestFallbackSafe && bestFallbackSafe.cand.ballId !== 8) {
    chosenCand = bestFallbackSafe.cand;
    bestVerified = bestFallbackSafe.ver;
  } else {
    const safetyMove = findLegalSafetyOrKick(matchState, workingBalls, cueOrig, targetIds, difficulty, cueStats, rng);
    return { ...safetyMove, placePos };
  }

  // Exact confirmation pass on the winning shot (catches late scratches or early-8 caroms)
  if (bestVerified.verified) {
    const exact = confirmShotExact960Hz(matchState, workingBalls, chosenCand, bestVerified, cueStats);
    if (exact.ok) {
      bestVerified = { ...bestVerified, pocketIdx: exact.pocketIdx };
    } else {
      let rescued = false;
      if (
        origVerified
        && bestVerified !== origVerified
        && (
          Math.abs(bestVerified.angle - origVerified.angle) > 1e-6
          || Math.abs(bestVerified.power - origVerified.power) > 1e-4
          || Math.abs(bestVerified.tipY - origVerified.tipY) > 1e-4
        )
      ) {
        const origExact = confirmShotExact960Hz(matchState, workingBalls, chosenCand, origVerified, cueStats);
        if (origExact.ok) {
          bestVerified = { ...origVerified, pocketIdx: origExact.pocketIdx };
          rescued = true;
        }
      }
      if (!rescued && !exact.cueScratched && !exact.targetPotted) {
        for (const da of [0.004, -0.004]) {
          const microTry = { ...bestVerified, angle: bestVerified.angle + da };
          const microExact = confirmShotExact960Hz(matchState, workingBalls, chosenCand, microTry, cueStats);
          if (microExact.ok) {
            bestVerified = { ...microTry, pocketIdx: microExact.pocketIdx };
            rescued = true;
            break;
          }
        }
      }
      if (!rescued && exact.cueScratched && exact.targetPotted) {
        for (const rescue of [
          {
            angle: bestVerified.angle,
            power: clamp(bestVerified.power * 0.68, 0.30, 0.68),
            tipX: 0,
            tipY: -0.62,
          },
          {
            angle: bestVerified.angle,
            power: clamp(bestVerified.power * 0.65, 0.30, 0.64),
            tipX: 0,
            tipY: 0,
          },
        ]) {
          const reCheck = confirmShotExact960Hz(matchState, workingBalls, chosenCand, rescue, cueStats);
          if (reCheck.ok) {
            bestVerified = { ...bestVerified, ...rescue, pocketIdx: reCheck.pocketIdx };
            rescued = true;
            break;
          }
        }
      }
      if (!rescued && verifiedList.length > 1) {
        const alt = verifiedList[1];
        const altExact = confirmShotExact960Hz(matchState, workingBalls, alt.cand, alt.ver, cueStats);
        if (altExact.ok) {
          chosenCand = alt.cand;
          bestVerified = { ...alt.ver, pocketIdx: altExact.pocketIdx };
          rescued = true;
        }
      }
      if (!rescued && (exact.cueScratched || !exact.legalSafe || chosenCand.ballId === 8)) {
        const safetyMove = findLegalSafetyOrKick(matchState, workingBalls, cueOrig, targetIds, difficulty, cueStats, rng);
        return { ...safetyMove, placePos };
      }
    }
  } else {
    const safeForbidEight = chosenCand.ballId !== 8 && matchState.gameType === '8ball';
    const safeSimBalls = cloneBalls(workingBalls);
    const safeTel = runFastBotSim(safeSimBalls, bestVerified.angle, bestVerified.power, bestVerified.tipX || 0, bestVerified.tipY || 0, cueStats, {
      maxTime: 4.5,
      microSteps: 2,
      forbidEight: safeForbidEight,
      matchState,
      origBalls: workingBalls,
    });
    const safeOk = isLegalFirstHit(matchState, workingBalls, safeTel.firstHitBallId)
      && !safeTel.cueScratched
      && (!safeForbidEight || !hasPocketedBall(safeTel, 8));
    if (!safeOk) {
      const safetyMove = findLegalSafetyOrKick(matchState, workingBalls, cueOrig, targetIds, difficulty, cueStats, rng);
      return { ...safetyMove, placePos };
    }
  }

  // Evaluate calibrated make probability strictly matching difficulty profile
  const makeProb = getTierMakeProb(difficulty, chosenCand.tier, rackHotRunout, profile);

  const shouldMake = rng() <= makeProb;
  if (!shouldMake) {
    const missed = applyControlledMiss(
      matchState,
      workingBalls,
      bestVerified,
      chosenCand,
      cueStats,
      rng
    );
    return {
      angle: missed.angle,
      power: missed.power,
      tipX: missed.tipX,
      tipY: missed.tipY,
      placePos,
      calledPocket: chosenCand.pocketIdx,
    };
  }

  return {
    angle: bestVerified.angle,
    power: bestVerified.power,
    tipX: bestVerified.tipX,
    tipY: bestVerified.tipY,
    placePos,
    calledPocket: bestVerified.pocketIdx ?? chosenCand.pocketIdx,
  };
}
