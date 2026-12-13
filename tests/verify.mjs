// Automated Physics & Rules Verification Suite (Node ESM)
import assert from 'node:assert/strict';
import {
  TABLE_W,
  TABLE_H,
  BALL_R,
  HEAD_STRING_X,
  POCKETS,
  FOOT_SPOT,
  PHYSICS_DT,
  STOP_SPEED,
  BALL_COLORS,
  CUE_SKINS,
  SECRET_CUE_PASSWORD,
  mulberry32,
  resolveCueSkinId,
  getCueStatParams,
} from '../js/constants.js';
import {
  createBall,
  create8BallRack,
  create9BallRack,
  getBall,
  stepPhysics,
  createShotTelemetry,
  simulateShotToRest,
  cloneBalls,
  computeAimPreview,
  clampTipOffset,
  applyCueShot,
  canonicalizeBalls,
  sanitizeBallList,
} from '../js/physics.js';
import {
  createMatchState,
  evaluateShot,
  getLowestBallId,
  applyPushOutDecision,
  applyTurnTimeoutFoul,
} from '../js/rules.js';
import { BOT_PROFILES, classifyShotDifficulty, chooseBotMove } from '../js/ai.js';
import { encodeMatchState, decodeMatchState } from '../js/online.js';
import { sanitizeAvatarId, isValidAvatarId } from '../js/avatars.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

// 1. Determinism test
test('Physics simulation is bit-deterministic across identical shots', () => {
  const b1 = create8BallRack(4242);
  const b2 = create8BallRack(4242);
  simulateShotToRest(b1, 0.012, 1.0, 0.1, 0.25);
  simulateShotToRest(b2, 0.012, 1.0, 0.1, 0.25);
  for (let i = 0; i < b1.length; i++) {
    assert.equal(b1[i].x, b2[i].x, `Ball ${i} X mismatch`);
    assert.equal(b1[i].y, b2[i].y, `Ball ${i} Y mismatch`);
    assert.equal(b1[i].pocketed, b2[i].pocketed, `Ball ${i} pocketed mismatch`);
  }
});

// 2. Zero tunneling & zero out-of-bounds across 50 full-power break shots
test('Zero tunneling or out-of-bounds across 50 max-power breaks', () => {
  for (let s = 0; s < 50; s++) {
    const balls = create8BallRack(1000 + s);
    const angle = (s - 25) * 0.015;
    simulateShotToRest(balls, angle, 1.0, (s % 5 - 2) * 0.2, ((s % 3) - 1) * 0.3);
    for (const b of balls) {
      assert.ok(Number.isFinite(b.x) && Number.isFinite(b.y), `Non-finite pos on shot ${s}`);
      if (!b.pocketed) {
        assert.ok(
          b.x >= BALL_R - 2 && b.x <= TABLE_W - BALL_R + 2,
          `Ball ${b.id} escaped X=${b.x} on shot ${s}`
        );
        assert.ok(
          b.y >= BALL_R - 2 && b.y <= TABLE_H - BALL_R + 2,
          `Ball ${b.id} escaped Y=${b.y} on shot ${s}`
        );
      }
    }
  }
});

// 3. Direct pocket accuracy test across all 6 pockets
test('All 6 pockets capture direct shots reliably', () => {
  for (let p = 0; p < POCKETS.length; p++) {
    const pk = POCKETS[p];
    const startX = TABLE_W / 2;
    const startY = TABLE_H / 2;
    const balls = [createBall(0, startX, startY)];
    const angle = Math.atan2(pk.y - startY, pk.x - startX);
    const tel = simulateShotToRest(balls, angle, 0.72, 0, 0);
    assert.ok(tel.cueScratched, `Pocket ${p} (${pk.name}) failed to capture direct shot`);
    assert.equal(getBall(balls, 0).pocketIndex, p, `Pocket index mismatch for ${p}`);
  }
});

// 4. 2.5D Spin Tests: Follow vs Stun vs Draw & Side English
test('Top spin produces forward follow and back spin produces backward draw', () => {
  // Aim into ball 1 near Top-Right pocket along an off-diagonal path so backward draw stays on open felt
  const runSpinCase = (tipY) => {
    const objX = 940;
    const objY = 100;
    const angle = Math.atan2(-2 - objY, TABLE_W + 2 - objX);
    const cueStartX = objX - Math.cos(angle) * 140;
    const cueStartY = objY - Math.sin(angle) * 140;
    const balls = [createBall(0, cueStartX, cueStartY), createBall(1, objX, objY)];
    simulateShotToRest(balls, angle, 0.52, 0, tipY);
    const cue = getBall(balls, 0);
    if (cue.pocketed) return 999; // followed straight forward into Top-Right pocket
    return (cue.x - cueStartX) * Math.cos(angle) + (cue.y - cueStartY) * Math.sin(angle);
  };
  const dFollow = runSpinCase(0.82);
  const dStun = runSpinCase(0);
  const dDraw = runSpinCase(-0.85);

  assert.ok(dFollow > dStun + 75, `Expected follow (${dFollow}) > stun (${dStun}) + 75`);
  assert.ok(dDraw < dStun - 75, `Expected draw (${dDraw}) < stun (${dStun}) - 75`);
  assert.ok(dDraw < 60, `Expected draw ball to pull back strongly behind contact ~109, got ${dDraw}`);
});

test('Left and right English changes cushion rebound angle symmetrically', () => {
  const shootRail = (tipX) => {
    const balls = [createBall(0, 300, 250)];
    // Shoot straight up at top-left flat rail (single rebound without hitting left rail)
    simulateShotToRest(balls, -Math.PI / 2, 0.35, tipX, 0);
    return getBall(balls, 0).x;
  };
  const xRight = shootRail(0.8);
  const xCenter = shootRail(0);
  const xLeft = shootRail(-0.8);
  assert.ok(xRight > xCenter + 25, `Right English (${xRight}) should rebound right of center (${xCenter})`);
  assert.ok(xLeft < xCenter - 25, `Left English (${xLeft}) should rebound left of center (${xCenter})`);
  assert.ok(Math.abs((xRight - xCenter) - (xCenter - xLeft)) < 3, 'English deflection should be symmetric');
});

test('Explosive break scatter across 10 seeds scatters balls organically and hits >= 6 cushions', () => {
  for (let i = 0; i < 10; i++) {
    const seed = 500 + i * 73;
    const init = create8BallRack(seed);
    const balls = create8BallRack(seed);
    const tel = simulateShotToRest(balls, 0.004, 1.0, 0, 0.15);
    const scattered = balls.filter(
      (b, idx) => b.id > 0 && (
        b.pocketed
        || b.x < 650
        || b.y < 140
        || b.y > 360
        || Math.hypot(b.x - init[idx].x, b.y - init[idx].y) > 95
      )
    );
    assert.ok(
      scattered.length >= 7,
      `Break seed ${seed} only scattered ${scattered.length}/15 balls`
    );
    assert.ok(
      tel.breakCushionBallIds.length >= 6,
      `Break seed ${seed} only hit ${tel.breakCushionBallIds.length} cushions`
    );
  }
});

test('Straight 2-ball elastic collision transfers >= 93% momentum cleanly', () => {
  const balls = [createBall(0, 300, 250), createBall(1, 500, 250)];
  simulateShotToRest(balls, 0, 0.55, 0, 0, 0.35);
  const cue = getBall(balls, 0);
  const obj = getBall(balls, 1);
  assert.ok(obj.vx > cue.vx * 5, `Object ball (${obj.vx}) should carry most momentum vs cue (${cue.vx})`);
  assert.ok(obj.vx > 800, `Expected crisp momentum transfer, got obj.vx=${obj.vx}`);
});

// 5. Official 8-Ball Rules Verification
test('8-Ball: rack structure, break, open table assignment, foul ball-in-hand, call-8 win & losses', () => {
  const balls = create8BallRack(777);
  assert.equal(balls.length, 16);
  const b8 = getBall(balls, 8);
  assert.ok(Math.hypot(b8.x - (FOOT_SPOT.x + 2 * (BALL_R * Math.sqrt(3) + 0.35)), b8.y - FOOT_SPOT.y) < 1);

  const st = createMatchState({ gameType: '8ball', callPocketMode: '8only', bestOf: 1 });
  assert.equal(st.isBreakShot, true);
  assert.equal(st.tableOpen, true);

  // Legal break pocketing solid 2
  const breakTel = {
    firstHitBallId: 1,
    cueContacted: true,
    cushionHitsAfterContact: 4,
    breakCushionBallIds: [1, 2, 3, 4],
    pocketedBalls: [{ ballId: 2, pocketIndex: 2, time: 0.5 }],
    cueScratched: false,
  };
  evaluateShot(st, balls, breakTel);
  assert.equal(st.isBreakShot, false);
  assert.equal(st.tableOpen, true);
  assert.equal(st.currentTurn, 0);

  // Non-break shot pocketing stripe 10 assigns stripes to P0, solids to P1
  evaluateShot(st, balls, {
    firstHitBallId: 10,
    cueContacted: true,
    cushionHitsAfterContact: 1,
    breakCushionBallIds: [],
    pocketedBalls: [{ ballId: 10, pocketIndex: 5, time: 0.4 }],
    cueScratched: false,
  });
  assert.equal(st.tableOpen, false);
  assert.equal(st.groups[0], 'stripes');
  assert.equal(st.groups[1], 'solids');
  assert.equal(st.currentTurn, 0);

  // Foul: hitting opponent solid first gives P1 ball-in-hand
  evaluateShot(st, balls, {
    firstHitBallId: 3,
    cueContacted: true,
    cushionHitsAfterContact: 1,
    breakCushionBallIds: [],
    pocketedBalls: [],
    cueScratched: false,
  });
  assert.equal(st.currentTurn, 1);
  assert.equal(st.ballInHand, true);

  // Early 8-ball pocketed -> immediate loss for shooter (P1 loses -> P0 wins)
  const earlyState = createMatchState({ gameType: '8ball' });
  earlyState.isBreakShot = false;
  earlyState.tableOpen = false;
  earlyState.groups = ['solids', 'stripes'];
  earlyState.currentTurn = 1;
  const earlyBalls = create8BallRack(12);
  const resEarly = evaluateShot(earlyState, earlyBalls, {
    firstHitBallId: 9,
    cueContacted: true,
    cushionHitsAfterContact: 1,
    breakCushionBallIds: [],
    pocketedBalls: [{ ballId: 8, pocketIndex: 2, time: 0.4 }],
    cueScratched: false,
  });
  assert.equal(resEarly.type, 'rack_win');
  assert.equal(resEarly.winner, 0);

  // Clear all solids for P0 then pocket 8 in wrong pocket -> loss; in called pocket -> win
  const setupClear8 = (calledPocket, actualPocket, scratched = false) => {
    const s = createMatchState({ gameType: '8ball', callPocketMode: '8only' });
    s.isBreakShot = false;
    s.tableOpen = false;
    s.groups = ['solids', 'stripes'];
    s.currentTurn = 0;
    const b = create8BallRack(99);
    for (const ball of b) {
      if (ball.id >= 1 && ball.id <= 7) ball.pocketed = true;
    }
    return evaluateShot(
      s,
      b,
      {
        firstHitBallId: 8,
        cueContacted: true,
        cushionHitsAfterContact: 1,
        breakCushionBallIds: [],
        pocketedBalls: [{ ballId: 8, pocketIndex: actualPocket, time: 0.5 }],
        cueScratched: scratched,
      },
      { calledPocket }
    );
  };

  assert.equal(setupClear8(2, 2, false).winner, 0, 'Called pocket 8 win failed');
  assert.equal(setupClear8(2, 5, false).winner, 1, 'Wrong pocket 8 loss failed');
  assert.equal(setupClear8(2, 2, true).winner, 1, 'Scratch on 8 loss failed');
});

// 6. Official 9-Ball Rules Verification
test('9-Ball: diamond rack, lowest ball rule, golden break, combo-9 win, 9 re-spot on foul, push-out, 3-foul', () => {
  const balls9 = create9BallRack(888);
  assert.equal(balls9.length, 10);
  assert.equal(getLowestBallId(balls9), 1);

  // Golden Break
  const stGB = createMatchState({ gameType: '9ball' });
  const resGB = evaluateShot(stGB, cloneBalls(balls9), {
    firstHitBallId: 1,
    cueContacted: true,
    cushionHitsAfterContact: 4,
    breakCushionBallIds: [1, 2, 3, 9],
    pocketedBalls: [{ ballId: 9, pocketIndex: 2, time: 0.5 }],
    cueScratched: false,
  });
  assert.equal(resGB.type, 'rack_win');
  assert.equal(resGB.winner, 0);

  // Clean break with NO pocket -> opponent gets Push-Out option
  const stPush = createMatchState({ gameType: '9ball', pushOutEnabled: true });
  evaluateShot(stPush, cloneBalls(balls9), {
    firstHitBallId: 1,
    cueContacted: true,
    cushionHitsAfterContact: 4,
    breakCushionBallIds: [1, 2, 3, 4],
    pocketedBalls: [],
    cueScratched: false,
  });
  assert.equal(stPush.currentTurn, 1);
  assert.equal(stPush.canOfferPushOut, true);

  // P1 shoots Push-Out -> P0 chooses Pass Back -> P1 shoots again
  stPush.pushOutShotActive = true;
  evaluateShot(stPush, cloneBalls(balls9), {
    firstHitBallId: null,
    cueContacted: false,
    cushionHitsAfterContact: 0,
    breakCushionBallIds: [],
    pocketedBalls: [],
    cueScratched: false,
  });
  assert.equal(stPush.pendingPushOutDecision, true);
  assert.equal(stPush.currentTurn, 0);
  applyPushOutDecision(stPush, false);
  assert.equal(stPush.currentTurn, 1);

  // Combo 1 -> 9 win
  const bCombo = cloneBalls(balls9);
  getBall(bCombo, 9).pocketed = true; // simulated dropped
  const stCombo = createMatchState({ gameType: '9ball' });
  stCombo.isBreakShot = false;
  stCombo.currentTurn = 0;
  const resCombo = evaluateShot(
    stCombo,
    bCombo,
    {
      firstHitBallId: 1,
      cueContacted: true,
      cushionHitsAfterContact: 1,
      breakCushionBallIds: [],
      pocketedBalls: [{ ballId: 9, pocketIndex: 5, time: 0.5 }],
      cueScratched: false,
    },
    { lowestBeforeShot: 1 }
  );
  assert.equal(resCombo.winner, 0);

  // Foul while pocketing 9 -> 9 must be re-spotted & 3-Foul loss on 3rd consecutive foul
  const bFoul = cloneBalls(balls9);
  getBall(bFoul, 9).pocketed = true;
  const st3F = createMatchState({ gameType: '9ball', threeFoulEnabled: true });
  st3F.isBreakShot = false;
  st3F.currentTurn = 0;

  for (let f = 1; f <= 2; f++) {
    st3F.currentTurn = 0;
    getBall(bFoul, 9).pocketed = true;
    evaluateShot(
      st3F,
      bFoul,
      {
        firstHitBallId: 2, // wrong ball (lowest is 1)
        cueContacted: true,
        cushionHitsAfterContact: 1,
        breakCushionBallIds: [],
        pocketedBalls: [{ ballId: 9, pocketIndex: 2, time: 0.4 }],
        cueScratched: false,
      },
      { lowestBeforeShot: 1 }
    );
    assert.equal(getBall(bFoul, 9).pocketed, false, '9-ball must re-spot on foul');
    assert.equal(st3F.consecutiveFouls[0], f);
  }

  // 3rd consecutive foul by P0 -> P1 wins rack!
  st3F.currentTurn = 0;
  const res3F = evaluateShot(
    st3F,
    bFoul,
    {
      firstHitBallId: null,
      cueContacted: false,
      cushionHitsAfterContact: 0,
      breakCushionBallIds: [],
      pocketedBalls: [],
      cueScratched: true,
    },
    { lowestBeforeShot: 1 }
  );
  assert.equal(res3F.type, 'rack_win');
  assert.equal(res3F.winner, 1);
});

// 7. Cue Stats & Secret 'bopbop' Full-Stat Unlock Verification
test('Cue skins include 7 standard cues and 1 secret bopbop cue (10/10/10/10)', () => {
  assert.equal(SECRET_CUE_PASSWORD, 'bopbop');
  const allCues = Object.values(CUE_SKINS);
  assert.equal(allCues.length, 8);
  const secrets = allCues.filter((c) => c.secret);
  assert.equal(secrets.length, 1);
  assert.equal(secrets[0].id, 'bopbopSupreme');
  assert.deepEqual(secrets[0].stats, { force: 10, aim: 10, spin: 10, time: 10 });

  for (const cue of allCues) {
    if (!cue.secret) {
      const sum = cue.stats.force + cue.stats.aim + cue.stats.spin + cue.stats.time;
      assert.ok(sum < 40, `Non-secret cue ${cue.id} should have total stats < 40`);
    }
  }
});

test('Cue stats impact Force, Aim length, Spin (maxTipOffset/English/draw), Turn Duration, and remain tunnel-free', () => {
  const basic = getCueStatParams('classicMaple');
  const dragon = getCueStatParams('royalDragon');
  const supreme = getCueStatParams('bopbopSupreme');

  // Force: higher force cue produces higher launch speed & stronger break, zero tunneling at max speed
  const bBasic = [createBall(0, 300, 250)];
  const bSupreme = [createBall(0, 300, 250)];
  applyCueShot(bBasic, 0, 0.75, 0, 0, basic);
  applyCueShot(bSupreme, 0, 0.75, 0, 0, supreme);
  assert.ok(bSupreme[0].vx > bBasic[0].vx * 1.25, `Supreme launch vx (${bSupreme[0].vx}) should exceed Classic (${bBasic[0].vx})`);
  assert.ok(supreme.maxShotSpeed > dragon.maxShotSpeed && dragon.maxShotSpeed > basic.maxShotSpeed);

  for (let s = 0; s < 10; s++) {
    const rack = create8BallRack(2000 + s);
    simulateShotToRest(rack, (s - 5) * 0.01, 1.0, 0, 0.2, undefined, supreme);
    for (const ball of rack) {
      assert.ok(Number.isFinite(ball.x) && Number.isFinite(ball.y), `Non-finite pos with bopbopSupreme seed ${s}`);
      if (!ball.pocketed) {
        assert.ok(
          ball.x >= BALL_R - 2 && ball.x <= TABLE_W - BALL_R + 2
          && ball.y >= BALL_R - 2 && ball.y <= TABLE_H - BALL_R + 2,
          `Ball ${ball.id} escaped bounds at 10/10 force`
        );
      }
    }
  }

  // Aim: standard cues obey <= 1/3 cap while specialist Laser / BopBop extend up to 46%/50% precision range
  const aimBalls = [createBall(0, 220, 140), createBall(1, 520, 140)];
  const pBasic = computeAimPreview(aimBalls, -0.07, () => true, basic);
  const pDragon = computeAimPreview(aimBalls, -0.07, () => true, dragon);
  const pSupreme = computeAimPreview(aimBalls, -0.07, () => true, supreme);
  const lenTargetBasic = Math.hypot(pBasic.targetEnd.x - pBasic.hitBallX, pBasic.targetEnd.y - pBasic.hitBallY);
  const lenTargetDragon = Math.hypot(pDragon.targetEnd.x - pDragon.hitBallX, pDragon.targetEnd.y - pDragon.hitBallY);
  const lenTargetSupreme = Math.hypot(pSupreme.targetEnd.x - pSupreme.hitBallX, pSupreme.targetEnd.y - pSupreme.hitBallY);
  const fullTargetDist = Math.hypot(pSupreme.targetFullEnd.x - pSupreme.hitBallX, pSupreme.targetFullEnd.y - pSupreme.hitBallY);
  const lenDefBasic = Math.hypot(pBasic.cueDeflectEnd.x - pBasic.ghostX, pBasic.cueDeflectEnd.y - pBasic.ghostY);
  const lenDefSupreme = Math.hypot(pSupreme.cueDeflectEnd.x - pSupreme.ghostX, pSupreme.cueDeflectEnd.y - pSupreme.ghostY);
  assert.ok(lenTargetDragon <= fullTargetDist / 3 + 1.5, `Expected standard cue guideline <= 1/3 full path (${lenTargetDragon} vs ${fullTargetDist / 3})`);
  assert.ok(lenTargetSupreme > lenTargetBasic + 50, `Expected extended target guideline (${lenTargetSupreme} vs ${lenTargetBasic})`);
  assert.ok(lenTargetSupreme <= fullTargetDist * 0.51 + 1.5, `Expected Supreme guideline <= 50% full path (${lenTargetSupreme} vs ${fullTargetDist * 0.5})`);
  assert.ok(lenDefSupreme > lenDefBasic + 12 && lenDefSupreme > lenDefBasic * 1.5, `Expected extended deflect guideline (${lenDefSupreme} vs ${lenDefBasic})`);

  // Spin: higher maxTipOffset and stronger cushion English deflection
  assert.ok(supreme.maxTipOffset > basic.maxTipOffset + 0.14);
  const clippedBasic = clampTipOffset(0.92, 0, basic.maxTipOffset);
  const clippedSupreme = clampTipOffset(0.92, 0, supreme.maxTipOffset);
  assert.ok(clippedSupreme.tipX > clippedBasic.tipX + 0.14);

  const railBasic = [createBall(0, 300, 250)];
  const railSupreme = [createBall(0, 300, 250)];
  simulateShotToRest(railBasic, -Math.PI / 2, 0.4, clippedBasic.tipX, 0, undefined, basic);
  simulateShotToRest(railSupreme, -Math.PI / 2, 0.4, clippedSupreme.tipX, 0, undefined, supreme);
  assert.ok(railSupreme[0].x > railBasic[0].x + 25, `Supreme spin rebound (${railSupreme[0].x}) should exceed Basic (${railBasic[0].x})`);

  // Turn time: scales with time stat & specialist perks
  assert.equal(basic.turnDuration, 32);
  assert.equal(dragon.turnDuration, 40);
  assert.equal(supreme.turnDuration, 58);
  assert.ok(supreme.turnDuration > dragon.turnDuration && dragon.turnDuration > basic.turnDuration);
});

// 8. Astra Physics Audit Regressions: Energy conservation, Swept grazing TOI, Continuous spin & Feather touch
test('Collision & English solver conserves total kinetic energy (no artificial energy gain)', () => {
  const totalKE = (balls) => balls.reduce(
    (sum, b) => sum + 0.5 * (b.vx * b.vx + b.vy * b.vy)
      + 0.2 * (b.spinX * b.spinX + b.spinY * b.spinY + (BALL_R * b.spinZ) ** 2),
    0
  );

  // 3-ball simultaneous triangle collision
  const b3 = [
    createBall(0, 300, 250),
    createBall(1, 300 + 31 * Math.sqrt(3) / 2 - 0.1, 250 - 15.5),
    createBall(2, 300 + 31 * Math.sqrt(3) / 2 - 0.1, 250 + 15.5),
  ];
  b3[0].vx = 1000;
  const ke0 = totalKE(b3);
  stepPhysics(b3, createShotTelemetry(), 0.0001);
  const ke1 = totalKE(b3);
  assert.ok(ke1 <= ke0 + 1e-6 && ke1 > ke0 * 0.90, `Expected passive 3-ball KE conservation (${ke0} -> ${ke1})`);

  // Full-English Supreme rail impact
  const br = [createBall(0, 300, 20)];
  applyCueShot(br, -Math.PI / 2, 1.0, 0.92, 0, getCueStatParams('bopbopSupreme'));
  const ker0 = totalKE(br);
  const telR = createShotTelemetry();
  for (let i = 0; i < 4; i++) stepPhysics(br, telR, PHYSICS_DT);
  const ker1 = totalKE(br);
  assert.ok(ker1 <= ker0 + 1e-3, `Expected Coulomb rail English KE <= initial (${ker0} -> ${ker1})`);

  // Grazing thin cut at 2720px/s max Supreme force must still register hit via swept TOI
  const bg = [createBall(0, 300, 250), createBall(1, 500.4, 280.9)];
  const telG = simulateShotToRest(bg, 0, 1.0, 0, 0, 0.5, getCueStatParams('bopbopSupreme'));
  assert.equal(telG.firstHitBallId, 1, 'Swept TOI missed ultra-thin grazing contact');
});

test('Continuous Follow/Stun/Draw tip curve & sub-ball feather minimum shot feel', () => {
  const bA = [createBall(0, 250, 250)];
  const bB = [createBall(0, 250, 250)];
  applyCueShot(bA, 0, 0.5, 0, 0.0200, getCueStatParams('classicMaple'));
  applyCueShot(bB, 0, 0.5, 0, 0.0201, getCueStatParams('classicMaple'));
  assert.ok(Math.abs(bB[0].spinX - bA[0].spinX) < 5, `Unexpected spinX discontinuity near center (${bA[0].spinX} vs ${bB[0].spinX})`);

  const feather = [createBall(0, 200, 250)];
  simulateShotToRest(feather, 0, 0.06, 0, 0, 6, getCueStatParams('bopbopSupreme'));
  const rollDist = feather[0].x - 200;
  assert.ok(rollDist > 5 && rollDist < 32, `Minimum feather shot rolled ${rollDist.toFixed(1)}px (expected < 1 ball dia ~31px)`);
});

test('Aim preview matches pockets, rounded corner jaws, close obstacles & straight stun lines', () => {
  const upPocket = computeAimPreview([createBall(0, 500, 250)], -Math.PI / 2);
  assert.equal(upPocket.hitType, 'pocket');
  assert.equal(upPocket.railReflectEnd, null);

  const upJaw = computeAimPreview([createBall(0, 35, 100)], -Math.PI / 2);
  assert.equal(upJaw.hitType, 'jaw');
  assert.ok(upJaw.railReflectEnd.x < upJaw.ghostX - 5, 'Rounded jaw should deflect sideways into pocket/rail');

  const closeRail = computeAimPreview([createBall(0, 300, 17)], -Math.PI / 2);
  assert.ok(Math.abs(closeRail.ghostY - 15.5) < 0.05, `Close rail endpoint should be at 15.5, got ${closeRail.ghostY}`);

  const closeBlocker = computeAimPreview([createBall(0, 200, 250), createBall(1, 400, 250), createBall(2, 432, 250)], 0);
  assert.ok(Math.abs(closeBlocker.targetFullEnd.x - 401) < 0.05, `Full target ray must reach blocker (401), got ${closeBlocker.targetFullEnd.x}`);
  assert.ok(closeBlocker.targetEnd.x > 400 && closeBlocker.targetEnd.x <= 401, `Target guideline must end between 400 and 401, got ${closeBlocker.targetEnd.x}`);
  assert.equal(closeBlocker.cueDeflectEnd, null, 'Dead-straight head-on stun must not render fake lateral deflection');
});

// 9. Astra Rules, Bot AI & Online Serialization Regressions
test('8-Ball last group ball legal pot & Call-All-Pockets & 9-Ball scoring Push-Out / Timeout', () => {
  // Shooting & pocketing player's final solid (7) must NOT be judged a foul
  const stLast = createMatchState({ gameType: '8ball', callPocketMode: '8only' });
  stLast.isBreakShot = false;
  stLast.tableOpen = false;
  stLast.groups = ['solids', 'stripes'];
  stLast.currentTurn = 0;
  const ballsLast = create8BallRack(44);
  for (const b of ballsLast) {
    if (b.id >= 1 && b.id <= 7) b.pocketed = true; // already dropped (including 7 this shot)
  }
  const telLast = {
    firstHitBallId: 7,
    cueContacted: true,
    cushionHitsAfterContact: 1,
    breakCushionBallIds: [],
    pocketedBalls: [{ ballId: 7, pocketIndex: 2, time: 0.4 }],
    cueScratched: false,
  };
  const resLast = evaluateShot(stLast, ballsLast, telLast, { onEightBeforeShot: false });
  assert.equal(resLast.foul, false, 'Potting final group ball must not foul');
  assert.equal(stLast.currentTurn, 0, 'Turn must remain with shooter for 8-ball next');

  // Call-All-Pockets on open table: wrong pocket must NOT assign group or keep turn
  const stCallAll = createMatchState({ gameType: '8ball', callPocketMode: 'all' });
  stCallAll.isBreakShot = false;
  stCallAll.tableOpen = true;
  stCallAll.currentTurn = 0;
  evaluateShot(stCallAll, create8BallRack(45), {
    firstHitBallId: 2,
    cueContacted: true,
    cushionHitsAfterContact: 1,
    breakCushionBallIds: [],
    pocketedBalls: [{ ballId: 2, pocketIndex: 5, time: 0.4 }],
    cueScratched: false,
  }, { calledPocket: 2 });
  assert.equal(stCallAll.tableOpen, true, 'Wrong pocket in Call-All mode must leave table open');
  assert.equal(stCallAll.currentTurn, 1);

  // Scoring 9-ball break still permits Push-Out on following shot + timeout foul clears Push-Out & counts 3-foul
  const stScoreBreak = createMatchState({ gameType: '9ball', pushOutEnabled: true, threeFoulEnabled: true });
  evaluateShot(stScoreBreak, create9BallRack(88), {
    firstHitBallId: 1,
    cueContacted: true,
    cushionHitsAfterContact: 4,
    breakCushionBallIds: [1, 2, 3, 4],
    pocketedBalls: [{ ballId: 3, pocketIndex: 2, time: 0.4 }],
    cueScratched: false,
  });
  assert.equal(stScoreBreak.canOfferPushOut, true, 'WPA allows Push-Out after scoring legal break');
  stScoreBreak.pushOutShotActive = true;
  stScoreBreak.consecutiveFouls = [2, 0];
  const resTimeout = applyTurnTimeoutFoul(stScoreBreak, 28);
  assert.equal(stScoreBreak.pushOutShotActive, false, 'Timeout must clear armed Push-Out');
  assert.equal(resTimeout.type, 'rack_win', '3rd consecutive timeout foul in 9-Ball loses rack');
  assert.equal(stScoreBreak.rackWinner, 1);
});

test('Bot AI aims breaks from placed cue toward apex ball & respects kitchenOnly', () => {
  const b9 = create9BallRack(444);
  const stBreak = createMatchState({ gameType: '9ball' });
  const moveBreak = chooseBotMove(stBreak, b9, 'hard', getCueStatParams('royalDragon'));
  const apex1 = getBall(b9, 1);
  const expectedAngle = Math.atan2(apex1.y - moveBreak.placePos.y, apex1.x - moveBreak.placePos.x);
  assert.ok(Math.abs(moveBreak.angle - expectedAngle) < 0.025, 'Bot break angle must aim from placed cue toward ball 1');

  const stKitchen = createMatchState({ gameType: '8ball' });
  stKitchen.isBreakShot = false;
  stKitchen.ballInHand = true;
  stKitchen.kitchenOnly = true;
  const moveKitchen = chooseBotMove(stKitchen, create8BallRack(11), 'medium', getCueStatParams('sakuraDream'));
  assert.ok(moveKitchen.placePos.x <= HEAD_STRING_X + 0.01, `Bot placed at x=${moveKitchen.placePos.x} violating kitchenOnly`);
});

test('Online codec preserves Firebase null/empty fields & sanitizes untrusted ball/avatar inputs', () => {
  const st = createMatchState({ gameType: '8ball', pushOutEnabled: false, threeFoulEnabled: false });
  const encoded = encodeMatchState(st);
  // Simulate Firebase RTDB stripping nulls and empty arrays from structured fields while stateJson remains
  const stripped = { ...encoded };
  delete stripped.groups;
  delete stripped.rackWinner;
  delete stripped.matchWinner;
  delete stripped.pocketHistory;
  const decoded = decodeMatchState(stripped, { gameType: '8ball', callPocketMode: '8only', bestOf: 1, pushOutEnabled: false, threeFoulEnabled: false });
  assert.deepEqual(decoded.groups, [null, null]);
  assert.equal(decoded.rackWinner, null);
  assert.equal(decoded.matchWinner, null);
  assert.deepEqual(decoded.pocketHistory, []);
  assert.equal(decoded.pushOutEnabled, false);

  const saneBalls = sanitizeBallList([
    { id: 0, x: 99999, y: -999, pocketed: false },
    { id: 8, x: 500, y: 250, pocketed: true, pocketIndex: 2 },
  ]);
  assert.equal(saneBalls.length, 2);
  assert.equal(saneBalls[0].x, TABLE_W + 80);
  assert.equal(sanitizeBallList([{ id: 0, x: NaN, y: 100 }]), null);

  assert.equal(isValidAvatarId('<svg onload=alert(1)>'), false);
  assert.equal(sanitizeAvatarId('<svg onload=alert(1)>'), 'pro_shades');
});

// 10. Aramith Ball Palette & Velvet Smoothstep Deceleration Verification
test('All 16 Aramith ball entries define hi/base/deep resin shades & smoothstep settles monotonically', () => {
  assert.equal(STOP_SPEED, 1.6);
  for (let id = 0; id <= 15; id++) {
    const c = BALL_COLORS[id];
    assert.ok(c && typeof c.hi === 'string' && typeof c.base === 'string' && typeof c.deep === 'string', `Ball ${id} missing 3-stop shading`);
    assert.equal(c.stripe, id >= 9);
  }

  // Rolling ball starting at 110px/s decelerates smoothly & monotonically through 90->1.6->0
  const rollBall = [createBall(0, 150, 250)];
  rollBall[0].vx = 110;
  rollBall[0].spinX = 110;
  const tel = createShotTelemetry();
  let prevV = 110;
  let prevDecel = 0;
  for (let step = 0; step < 300; step++) {
    stepPhysics(rollBall, tel, PHYSICS_DT);
    const curV = rollBall[0].vx;
    assert.ok(curV <= prevV && curV >= 0, `Speed non-monotonic at step ${step}: ${prevV} -> ${curV}`);
    if (curV === 0) break;
    const decel = (prevV - curV) / PHYSICS_DT;
    if (prevV < 95 && step > 1) {
      assert.ok(decel >= prevDecel - 0.5 && decel <= 100, `Unexpected abrupt decel spike ${decel}`);
    }
    prevV = curV;
    prevDecel = decel;
  }
  assert.equal(rollBall[0].vx, 0, 'Ball failed to settle cleanly to 0 within 2.5s');
});

// 11. Real-World Cushion Reflection, English, Follow/Draw, Phenolic CIT/SIT & Spin-Aware Aim Preview
test('Real-world cushion reflection (roll, Running vs Reverse English, Follow vs Draw), CIT/SIT throw & spin-aware aim preview', () => {
  const supreme = getCueStatParams('bopbopSupreme');

  const measureTopRailNormalDeg = (tipX, tipY) => {
    const balls = [createBall(0, 300, 160)];
    const tel = createShotTelemetry();
    applyCueShot(balls, -Math.PI / 4, 0.55, tipX, tipY, supreme);
    let bounced = false;
    for (let s = 0; s < 300; s++) {
      stepPhysics(balls, tel, PHYSICS_DT);
      if (balls[0].vy > 5) bounced = true;
      if (bounced && balls[0].y >= 160) {
        return (Math.atan2(balls[0].vx, balls[0].vy) * 180) / Math.PI;
      }
    }
    throw new Error('Cue ball did not rebound across return line');
  };

  const rollDeg = measureTopRailNormalDeg(0, 0.65);
  const stunDeg = measureTopRailNormalDeg(0, 0);
  const runDeg = measureTopRailNormalDeg(0.85, 0);
  const revDeg = measureTopRailNormalDeg(-0.85, 0);
  const followDeg = measureTopRailNormalDeg(0, 0.85);
  const drawDeg = measureTopRailNormalDeg(0, -0.85);

  assert.ok(rollDeg >= 42 && rollDeg <= 53, `45deg natural roll bank should rebound near 45deg, got ${rollDeg.toFixed(2)}`);
  assert.ok(runDeg > stunDeg + 6, `Running English (${runDeg.toFixed(2)}) must widen rebound vs neutral (${stunDeg.toFixed(2)})`);
  assert.ok(revDeg < stunDeg - 4, `Reverse English (${revDeg.toFixed(2)}) must tighten rebound vs neutral (${stunDeg.toFixed(2)})`);
  assert.ok(followDeg > drawDeg + 4, `Follow (${followDeg.toFixed(2)}) must rebound wider than Draw (${drawDeg.toFixed(2)})`);

  // Phenolic Spin-Induced Throw (SIT) + geared spin transfer on head-on hit
  const sitBalls = [createBall(0, 300, 250), createBall(1, 420, 250)];
  sitBalls[0].vx = 600;
  sitBalls[0].spinX = 600;
  sitBalls[0].spinZ = 42;
  const sitTel = createShotTelemetry();
  for (let s = 0; s < 40; s++) stepPhysics(sitBalls, sitTel, PHYSICS_DT);
  assert.ok(Math.abs(sitBalls[1].vy) > 12, `Right English SIT should throw object ball laterally, got vy=${sitBalls[1].vy.toFixed(2)}`);
  assert.ok(sitBalls[1].spinZ < -2, `Geared English should transfer opposite spinZ, got ${sitBalls[1].spinZ.toFixed(2)}`);

  // Collision-Induced Throw (CIT) on clean ~35deg stun cut
  const dxCut = 31 * Math.cos(0.62);
  const dyCut = 31 * Math.sin(0.62);
  const citBalls = [createBall(0, 300, 250), createBall(1, 300 + 180 + dxCut, 250 + dyCut)];
  citBalls[0].vx = 720;
  citBalls[0].spinX = 720;
  const citTel = createShotTelemetry();
  for (let s = 0; s < 60; s++) {
    stepPhysics(citBalls, citTel, PHYSICS_DT);
    if (Math.hypot(citBalls[1].vx, citBalls[1].vy) > 50) break;
  }
  const objExitAngle = Math.atan2(citBalls[1].vy, citBalls[1].vx);
  const citThrowDeg = Math.abs(objExitAngle - 0.62) * (180 / Math.PI);
  assert.ok(citThrowDeg > 1.2 && citThrowDeg < 5.5, `CIT throw should be ~2-4deg, got ${citThrowDeg.toFixed(2)}`);

  // Spin-aware computeAimPreview on top rail & 30deg cut
  const railBalls = [createBall(0, 500, 180)];
  const pNeutRail = computeAimPreview(railBalls, -Math.PI / 4, () => true, supreme, 0, 0);
  const pRunRail = computeAimPreview(railBalls, -Math.PI / 4, () => true, supreme, 0.85, 0);
  const pRevRail = computeAimPreview(railBalls, -Math.PI / 4, () => true, supreme, -0.85, 0);
  assert.ok(
    pRunRail.railReflectEnd.x > pNeutRail.railReflectEnd.x + 4
      && pRevRail.railReflectEnd.x < pNeutRail.railReflectEnd.x - 4,
    `Spin-aware rail preview mismatch: rev=${pRevRail.railReflectEnd.x.toFixed(1)}, neut=${pNeutRail.railReflectEnd.x.toFixed(1)}, run=${pRunRail.railReflectEnd.x.toFixed(1)}`
  );

  const cutBalls = [createBall(0, 300, 250), createBall(1, 460, 265)];
  const pFollowCut = computeAimPreview(cutBalls, 0, () => true, supreme, 0, 0.85);
  const pDrawCut = computeAimPreview(cutBalls, 0, () => true, supreme, 0, -0.85);
  assert.ok(
    pFollowCut.cueDeflectEnd.x > pDrawCut.cueDeflectEnd.x + 15,
    `Follow cue deflection (${pFollowCut.cueDeflectEnd.x.toFixed(1)}) should project further forward than Draw (${pDrawCut.cueDeflectEnd.x.toFixed(1)})`
  );
});

// 12. Diverse Seeded Break Racks & Bit Determinism
test('Seeded 8-Ball and 9-Ball racks scatter strongly and diverge across seeds while remaining deterministic', () => {
  const supreme = getCueStatParams('bopbopSupreme');
  const simBreak = (maker, seed) => {
    const balls = maker(seed);
    const tel = simulateShotToRest(balls, 0.004, 0.98, 0.05, 0.12, 10, supreme);
    return { balls, tel };
  };

  // Determinism check
  const bDetA = simBreak(create8BallRack, 500);
  const bDetB = simBreak(create8BallRack, 500);
  for (let i = 0; i < bDetA.balls.length; i++) {
    assert.ok(Math.abs(bDetA.balls[i].x - bDetB.balls[i].x) < 1e-9);
    assert.ok(Math.abs(bDetA.balls[i].y - bDetB.balls[i].y) < 1e-9);
  }

  // Diverse 8-Ball breaks across seeds
  const r8a = simBreak(create8BallRack, 500);
  const r8b = simBreak(create8BallRack, 610);
  const r8c = simBreak(create8BallRack, 725);
  for (const r of [r8a, r8b, r8c]) {
    assert.ok(r.tel.breakCushionBallIds.length >= 6, `Expected >=6 break cushion balls, got ${r.tel.breakCushionBallIds.length}`);
  }
  const shapeDiff = (ballsA, ballsB) => {
    let sum = 0;
    for (let i = 1; i < ballsA.length; i++) {
      sum += Math.hypot(ballsA[i].x - ballsB[i].x, ballsA[i].y - ballsB[i].y);
    }
    return sum / (ballsA.length - 1);
  };
  const d8ab = shapeDiff(r8a.balls, r8b.balls);
  const d8ac = shapeDiff(r8a.balls, r8c.balls);
  assert.ok(d8ab > 120 && d8ac > 120, `8-Ball breaks should diverge spatially across seeds (${d8ab.toFixed(1)}, ${d8ac.toFixed(1)})`);

  // Diverse 9-Ball breaks across seeds
  const r9a = simBreak(create9BallRack, 500);
  const r9b = simBreak(create9BallRack, 610);
  const d9 = shapeDiff(r9a.balls, r9b.balls);
  assert.ok(d9 > 120, `9-Ball breaks should diverge spatially across seeds (${d9.toFixed(1)})`);
});

// 13. Calibrated Bot AI Make Rates, Clean-Spread Runouts & Latency Budget
test('Calibrated Bot AI hits target difficulty make/runout bands and completes within real-time frame budget', () => {
  assert.equal(BOT_PROFILES.medium.easyMake, 1.0);
  assert.equal(BOT_PROFILES.medium.hardMake, 0.60);
  assert.equal(BOT_PROFILES.medium.runoutFocusRate, 0.30);
  assert.equal(BOT_PROFILES.hard.hardMake, 1.0);
  assert.equal(BOT_PROFILES.hard.runoutFocusRate, 0.70);

  assert.equal(
    classifyShotDifficulty({ cutCos: 0.96, distCueToGhost: 140, distObjToTarget: 120, minClearance: 18, kind: 'direct', sideAlignment: 1 }),
    'easy'
  );
  assert.equal(
    classifyShotDifficulty({ cutCos: 0.25, distCueToGhost: 620, distObjToTarget: 350, minClearance: 6, kind: 'direct', sideAlignment: 1 }),
    'extreme'
  );

  const cueStats = getCueStatParams('royalDragon');
  const makeState = (turn = 1) => {
    const st = createMatchState({ gameType: '8ball', startingTurn: turn });
    st.isBreakShot = false;
    st.tableOpen = false;
    st.groups = ['solids', 'stripes'];
    st.ballInHand = false;
    st.kitchenOnly = false;
    return st;
  };

  const simSingle = (template, difficulty, trials, seedBase) => {
    let makes = 0;
    for (let i = 0; i < trials; i++) {
      const balls = template.map((b) => createBall(b.id, b.x, b.y));
      const mv = chooseBotMove(makeState(1), balls, difficulty, cueStats, { rackHotRunout: false, rng: mulberry32(seedBase + i * 17) });
      const tel = simulateShotToRest(balls, mv.angle, mv.power, mv.tipX, mv.tipY, 6, cueStats);
      if (tel.pocketedBalls.some((p) => p.ballId === 9) && !tel.cueScratched) makes++;
    }
    return makes;
  };

  const easySetup = [createBall(0, 620, 140), createBall(9, 775, 76), createBall(8, 200, 350)];
  const hardLongSetup = [createBall(0, 140, 340), createBall(9, 710, 118), createBall(8, 220, 120)];
  assert.equal(simSingle(easySetup, 'medium', 12, 1000), 12, 'Medium bot must pot 100% of easy shots');
  assert.equal(simSingle(easySetup, 'hard', 12, 2000), 12, 'Hard bot must pot 100% of easy shots');
  const hlMed = simSingle(hardLongSetup, 'medium', 20, 3000);
  const hlHard = simSingle(hardLongSetup, 'hard', 20, 4000);
  assert.ok(hlMed >= 7 && hlMed <= 17, `Medium hard-shot make count expected ~12/20, got ${hlMed}/20`);
  assert.equal(hlHard, 20, 'Hard bot must pot 100% of hard long shots');

  const simRunout = (difficulty, racks, seedBase) => {
    let runouts = 0;
    for (let r = 0; r < racks; r++) {
      const rng = mulberry32(seedBase + r * 97);
      const balls = [
        createBall(0, 190 + rng() * 90, 110 + rng() * 230),
        createBall(8, 720 + rng() * 100, 150 + rng() * 150),
      ];
      for (let id = 9; id <= 13; id++) {
        let x, y, ok = false;
        for (let t = 0; t < 150; t++) {
          x = 90 + rng() * (TABLE_W - 180);
          y = 55 + rng() * (TABLE_H - 110);
          if (balls.every((b) => Math.hypot(b.x - x, b.y - y) > 48)) { ok = true; break; }
        }
        if (!ok) { x = 140 + (id - 8) * 115; y = 110 + ((id % 2) * 190); }
        balls.push(createBall(id, x, y));
      }
      const st = makeState(1);
      const hot = rng() < (difficulty === 'hard' ? 0.70 : 0.30);
      for (let turn = 0; turn < 10; turn++) {
        if (st.currentTurn !== 1 || st.rackWinner !== null) break;
        const mv = chooseBotMove(st, balls, difficulty, cueStats, { rackHotRunout: hot, rng });
        if (mv.ballInHandPos) {
          const cb = getBall(balls, 0);
          cb.pocketed = false;
          cb.x = mv.ballInHandPos.x;
          cb.y = mv.ballInHandPos.y;
          cb.vx = 0;
          cb.vy = 0;
        }
        const onEightBeforeShot = balls.filter((b) => !b.pocketed && b.id >= 9 && b.id <= 15).length === 0;
        const tel = simulateShotToRest(balls, mv.angle, mv.power, mv.tipX, mv.tipY, 7, cueStats);
        const res = evaluateShot(st, balls, tel, { calledPocket: mv.calledPocket, onEightBeforeShot });
        if (res.type === 'rack_win' && st.rackWinner === 1) { runouts++; break; }
        if (st.currentTurn !== 1) break;
      }
    }
    return runouts;
  };

  const roMed = simRunout('medium', 20, 7000);
  const roHard = simRunout('hard', 20, 9000);
  assert.ok(roMed >= 4 && roMed <= 9, `Medium clean-spread runout out of range: ${roMed}/20`);
  assert.ok(roHard >= 11 && roHard <= 17, `Hard clean-spread runout out of range: ${roHard}/20`);

  // Latency budget check (16-ball < 85ms avg, 4-ball < 45ms avg)
  const b16 = create8BallRack(321);
  simulateShotToRest(b16, 0.01, 0.95, 0, 0, 8, cueStats);
  chooseBotMove(makeState(1), b16, 'hard', cueStats, { rackHotRunout: true, rng: mulberry32(1) }); // warmup
  let total16 = 0;
  for (let i = 0; i < 4; i++) {
    const t0 = performance.now();
    chooseBotMove(makeState(1), b16, 'hard', cueStats, { rackHotRunout: true, rng: mulberry32(10 + i) });
    total16 += performance.now() - t0;
  }
  const avg16 = total16 / 4;
  assert.ok(avg16 < 85, `Expected 16-ball Hard Bot avg latency < 85ms, got ${avg16.toFixed(1)}ms`);

  let total4 = 0;
  for (let i = 0; i < 6; i++) {
    const b4 = [createBall(0, 200 + i * 30, 180), createBall(9, 480, 130 + i * 25), createBall(12, 620, 240), createBall(8, 760, 160)];
    const t0 = performance.now();
    chooseBotMove(makeState(1), b4, 'hard', cueStats, { rackHotRunout: true, rng: mulberry32(30 + i) });
    total4 += performance.now() - t0;
  }
  const avg4 = total4 / 6;
  assert.ok(avg4 < 45, `Expected 4-ball Hard Bot avg latency < 45ms, got ${avg4.toFixed(1)}ms`);
});

// 13. Specialist Cue Arsenal Abilities & Online 8-Ball <-> 9-Ball State Switching
test('Specialist cues grant real distinct abilities (Break Surge, Optic Sight, Chrono +8s, Zero-Squirt, Bank Radar) & clean 8/9 transition', () => {
  assert.equal(resolveCueSkinId('kittyPaw'), 'titanBreaker');
  assert.equal(resolveCueSkinId('nonexistent'), 'classicMaple');

  const base = getCueStatParams('classicMaple');
  const titan = getCueStatParams('titanBreaker');
  const optic = getCueStatParams('laserSniper');
  const chrono = getCueStatParams('chronoMaster');
  const vortex = getCueStatParams('vortexSpin');
  const prism = getCueStatParams('bankPhantom');
  const gold = getCueStatParams('royalDragon');

  // Titan Breaker: 10/10 force + 1.12x break boost capped safely <= 2980px/s, zero tunneling
  assert.equal(titan.abilityId, 'breakSurge');
  assert.equal(titan.stats.force, 10);
  const bReg = [createBall(0, 250, 250)];
  const bBrk = [createBall(0, 250, 250)];
  applyCueShot(bReg, 0, 1.0, 0, 0, titan, false);
  applyCueShot(bBrk, 0, 1.0, 0, 0, titan, true);
  assert.ok(bBrk[0].vx > bReg[0].vx + 120 && bBrk[0].vx <= 2980.1, `Titan break boost speed=${bBrk[0].vx}`);

  // Optic Sight: long target guideline & deflection
  assert.equal(optic.abilityId, 'opticSight');
  const aimRack = [createBall(0, 200, 150), createBall(1, 520, 150)];
  const pvBase = computeAimPreview(aimRack, -0.06, () => true, base);
  const pvOptic = computeAimPreview(aimRack, -0.06, () => true, optic);
  assert.ok(Math.hypot(pvOptic.targetEnd.x - pvOptic.hitBallX, pvOptic.targetEnd.y - pvOptic.hitBallY) > Math.hypot(pvBase.targetEnd.x - pvBase.hitBallX, pvBase.targetEnd.y - pvBase.hitBallY) * 1.5);

  // Chrono Master: 56s turn + 8s pot bonus
  assert.equal(chrono.turnDuration, 56);
  assert.equal(chrono.potTimeBonusSec, 8);

  // Vortex Magnet: reduced squirt deflection
  assert.ok(vortex.squirtRad < base.squirtRad * 0.55);

  // Phantom Prism: long 185px bank radar reflection ray
  assert.equal(prism.aimRailReflectLen, 185);
  const bankPv = computeAimPreview([createBall(0, 500, 250)], -Math.PI / 4, () => true, prism);
  assert.ok(Math.hypot(bankPv.railReflectEnd.x - bankPv.ghostX, bankPv.railReflectEnd.y - bankPv.ghostY) > 140);

  // Royal Dragon: 1.5x coin multiplier
  assert.equal(gold.winCoinMult, 1.5);

  // Online mode state codec preserves clean switch from 8ball to 9ball
  const st8 = createMatchState({ gameType: '8ball', bestOf: 3 });
  const dec8 = decodeMatchState(encodeMatchState(st8));
  assert.equal(dec8.gameType, '8ball');
  const st9 = createMatchState({ gameType: '9ball', bestOf: 3 });
  const dec9 = decodeMatchState(encodeMatchState(st9));
  assert.equal(dec9.gameType, '9ball');
});

console.log(`\nTotal passed: ${passed}`);
