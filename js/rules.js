// Official 8-Ball & 9-Ball Rules State Machine (WPA / 8 Ball Pool faithful)

import { findValidCueBallPosition, spotBall } from './physics.js';

export function getBallGroup(ballId) {
  if (ballId >= 1 && ballId <= 7) return 'solids';
  if (ballId >= 9 && ballId <= 15) return 'stripes';
  return null;
}

export function getRemainingBallsByGroup(balls, group) {
  const res = [];
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    if (b.pocketed || b.id === 0) continue;
    if (getBallGroup(b.id) === group) res.push(b.id);
  }
  return res.sort((a, b) => a - b);
}

export function getRemainingObjectBallIds(balls) {
  const res = [];
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    if (!b.pocketed && b.id !== 0) res.push(b.id);
  }
  return res.sort((a, b) => a - b);
}

export function getLowestBallId(balls) {
  let lowest = Infinity;
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    if (!b.pocketed && b.id >= 1 && b.id <= 9) {
      if (b.id < lowest) lowest = b.id;
    }
  }
  return lowest === Infinity ? null : lowest;
}

export function isPlayerOnEightBall(state, balls, playerIdx) {
  if (state.gameType !== '8ball') return false;
  const group = state.groups[playerIdx];
  if (!group) return false;
  return getRemainingBallsByGroup(balls, group).length === 0;
}

export function isLegalFirstHit(state, balls, ballId) {
  if (ballId === null || ballId === undefined || ballId === 0) return false;

  if (state.gameType === 'practice') {
    return true;
  }

  if (state.gameType === '9ball') {
    const lowest = getLowestBallId(balls);
    return ballId === lowest;
  }

  // 8-Ball
  if (state.isBreakShot || state.tableOpen) {
    // On break or open table, hitting any object ball 1..15 is legal (except 8-ball on closed/open? In 8BP open table hitting 8 first is a foul unless 8-ball is allowed in some bars; in WPA hitting 8 first on open table is a foul!)
    if (state.isBreakShot) return ballId >= 1 && ballId <= 15;
    return ballId !== 8;
  }

  const myGroup = state.groups[state.currentTurn];
  const onEight = isPlayerOnEightBall(state, balls, state.currentTurn);
  if (onEight) return ballId === 8;
  return getBallGroup(ballId) === myGroup;
}

export function needsCallPocket(state, balls) {
  if (state.gameType !== '8ball') return false;
  if (state.isBreakShot) return false;
  if (state.callPocketMode === 'all') return true;
  return isPlayerOnEightBall(state, balls, state.currentTurn);
}

export function createMatchState(config = {}) {
  const gameType = config.gameType || '8ball'; // '8ball' | '9ball' | 'practice'
  const callPocketMode = config.callPocketMode || '8only'; // '8only' | 'all'
  const bestOf = config.bestOf || 1;
  const pushOutEnabled = config.pushOutEnabled !== false;
  const threeFoulEnabled = config.threeFoulEnabled !== false;
  const startingTurn = config.startingTurn || 0;

  return {
    gameType,
    callPocketMode,
    bestOf,
    pushOutEnabled,
    threeFoulEnabled,
    scores: config.scores ? [...config.scores] : [0, 0],
    rackNumber: config.rackNumber || 1,
    currentTurn: startingTurn,
    isBreakShot: true,
    tableOpen: gameType === '8ball',
    groups: [null, null], // 'solids' | 'stripes' per player
    ballInHand: true,
    kitchenOnly: gameType !== 'practice',
    calledPocket: null,
    consecutiveFouls: [0, 0],
    canOfferPushOut: false,
    pendingPushOutDecision: false,
    pushOutShotActive: false,
    rackWinner: null,
    matchWinner: null,
    lastBanner: gameType === '9ball' ? 'Phá bi 9-Ball! Nhắm vào bi số 1' : 'Phá bi 8-Ball!',
    lastEventType: 'info', // 'info' | 'good' | 'foul' | 'win'
    pocketHistory: [], // ordered list of pocketed object ball IDs for ball return rack
  };
}

export function startNextRackState(prevState) {
  const nextStarter = (prevState.rackNumber % 2 === 0) ? 0 : 1;
  return createMatchState({
    gameType: prevState.gameType,
    callPocketMode: prevState.callPocketMode,
    bestOf: prevState.bestOf,
    pushOutEnabled: prevState.pushOutEnabled,
    threeFoulEnabled: prevState.threeFoulEnabled,
    scores: prevState.scores,
    rackNumber: prevState.rackNumber + 1,
    startingTurn: nextStarter,
  });
}

function awardRackWin(state, winnerIdx, reason) {
  state.rackWinner = winnerIdx;
  state.scores[winnerIdx] += 1;
  const winsNeeded = Math.ceil(state.bestOf / 2);
  if (state.scores[winnerIdx] >= winsNeeded) {
    state.matchWinner = winnerIdx;
  }
  state.ballInHand = false;
  state.kitchenOnly = false;
  state.calledPocket = null;
  state.canOfferPushOut = false;
  state.pendingPushOutDecision = false;
  state.lastBanner = reason;
  state.lastEventType = 'win';
  return {
    type: 'rack_win',
    winner: winnerIdx,
    matchWinner: state.matchWinner,
    reason,
    foul: false,
    reRack: false,
  };
}

export function applyPushOutDecision(state, takeShot) {
  if (!state.pendingPushOutDecision) return;
  state.pendingPushOutDecision = false;
  if (takeShot) {
    // Current player (who received push-out) keeps turn and shoots from where cue lies
    state.lastBanner = 'Nhận đánh tiếp sau Push-Out!';
    state.lastEventType = 'info';
  } else {
    // Pass back to the player who played Push-Out
    state.currentTurn = 1 - state.currentTurn;
    state.lastBanner = 'Nhường lượt lại cho đối thủ đánh Push-Out!';
    state.lastEventType = 'info';
  }
}

// Centralized turn-timeout transition (enforces Push-Out cleanup and 9-ball 3-foul rule)
export function applyTurnTimeoutFoul(state, turnDuration = 30) {
  const shooter = state.currentTurn;
  const opponent = 1 - shooter;
  state.pushOutShotActive = false;
  state.canOfferPushOut = false;
  state.calledPocket = null;

  if (state.pendingPushOutDecision) {
    applyPushOutDecision(state, true);
    return { type: 'push_out_decision', foul: false };
  }

  if (state.gameType === '9ball') {
    state.consecutiveFouls[shooter] = (state.consecutiveFouls[shooter] || 0) + 1;
    if (state.threeFoulEnabled && state.consecutiveFouls[shooter] >= 3) {
      return awardRackWin(state, opponent, `Hết giờ (${turnDuration}s) — Phạm 3 lỗi liên tiếp! Đối thủ thắng ván!`);
    }
  }

  state.currentTurn = opponent;
  state.ballInHand = true;
  state.kitchenOnly = Boolean(state.isBreakShot);
  state.lastBanner = `Hết giờ ${turnDuration}s! Đối thủ đặt bi tự do.`;
  state.lastEventType = 'foul';
  return { type: 'foul', foul: true };
}

export function evaluateShot(state, balls, telemetry, context = {}) {
  const shooter = state.currentTurn;
  const opponent = 1 - shooter;
  const pocketedIds = telemetry.pocketedBalls.map((p) => p.ballId);
  const calledPocket = context.calledPocket ?? state.calledPocket ?? null;

  // Record pocketed object balls in tray history (ignoring cue ball 0)
  for (const pid of pocketedIds) {
    if (pid !== 0 && !state.pocketHistory.includes(pid)) {
      state.pocketHistory.push(pid);
    }
  }

  // PRACTICE MODE
  if (state.gameType === 'practice') {
    if (telemetry.cueScratched) {
      const pos = findValidCueBallPosition(balls, 240, 250, false);
      const cue = balls.find((b) => b.id === 0);
      if (cue) {
        cue.x = pos.x;
        cue.y = pos.y;
        cue.pocketed = false;
        cue.pocketIndex = -1;
        cue.dropAnim = 0;
      }
      state.ballInHand = true;
      state.kitchenOnly = false;
      state.lastBanner = 'Bi cái rơi lỗ — Đặt lại bi tự do';
      state.lastEventType = 'foul';
    } else {
      state.ballInHand = false;
      state.lastBanner = pocketedIds.length > 0
        ? `Vào ${pocketedIds.length} bi (${pocketedIds.join(', ')})`
        : 'Chế độ tự luyện — Tiếp tục đánh';
      state.lastEventType = pocketedIds.length > 0 ? 'good' : 'info';
    }
    state.isBreakShot = false;
    return { type: 'continue', foul: telemetry.cueScratched, reRack: false };
  }

  // =========================================================================
  // 8-BALL RULES
  // =========================================================================
  if (state.gameType === '8ball') {
    const eightPocketEvt = telemetry.pocketedBalls.find((p) => p.ballId === 8);
    const eightPocketed = Boolean(eightPocketEvt);

    // 1. BREAK SHOT
    if (state.isBreakShot) {
      state.isBreakShot = false;
      const nonEightPocketed = pocketedIds.filter((id) => id !== 8);
      const legalBreak = pocketedIds.length > 0 || telemetry.breakCushionBallIds.length >= 4;

      // Scratch on break
      if (telemetry.cueScratched) {
        if (eightPocketed) {
          spotBall(balls, 8);
          state.pocketHistory = state.pocketHistory.filter((id) => id !== 8);
        }
        state.currentTurn = opponent;
        state.ballInHand = true;
        state.kitchenOnly = false;
        state.calledPocket = null;
        state.lastBanner = 'Lỗi phá bi: Rơi bi cái! Đối thủ đặt bi tự do.';
        state.lastEventType = 'foul';
        return { type: 'foul', foul: true, reRack: false };
      }

      // 8-Ball pocketed on clean break -> re-spot 8-ball & keep shooting (WPA standard)
      if (eightPocketed) {
        spotBall(balls, 8);
        state.pocketHistory = state.pocketHistory.filter((id) => id !== 8);
        state.ballInHand = false;
        state.kitchenOnly = false;
        state.calledPocket = null;
        state.lastBanner = 'Bi 8 vào khi phá bi! Đặt lại bi 8 và giữ lượt.';
        state.lastEventType = 'good';
        return { type: 'continue', foul: false, reRack: false };
      }

      if (!legalBreak) {
        state.currentTurn = opponent;
        state.ballInHand = true;
        state.kitchenOnly = true;
        state.calledPocket = null;
        state.lastBanner = 'Phá bi chưa đủ 4 bi chạm băng! Đổi lượt.';
        state.lastEventType = 'foul';
        return { type: 'foul', foul: true, reRack: false };
      }

      state.ballInHand = false;
      state.kitchenOnly = false;
      state.calledPocket = null;
      if (nonEightPocketed.length > 0) {
        state.lastBanner = `Phá bi đẹp! Bàn vẫn mở — chọn Trơn hoặc Sọc.`;
        state.lastEventType = 'good';
      } else {
        state.currentTurn = opponent;
        state.lastBanner = 'Phá bi hợp lệ, không rơi bi. Đổi lượt!';
        state.lastEventType = 'info';
      }
      return { type: 'continue', foul: false, reRack: false };
    }

    // 2. REGULAR 8-BALL SHOT
    const firstHit = telemetry.firstHitBallId;
    // Determine pre-shot remaining status accurately (balls pocketed THIS shot were unpocketed before the shot!)
    let onEightBeforeShot;
    if (typeof context.onEightBeforeShot === 'boolean') {
      onEightBeforeShot = context.onEightBeforeShot;
    } else if (state.tableOpen || !state.groups[shooter]) {
      onEightBeforeShot = false;
    } else {
      const shooterGroup = state.groups[shooter];
      const postRemaining = getRemainingBallsByGroup(balls, shooterGroup);
      const justPocketedInGroup = pocketedIds.some((id) => getBallGroup(id) === shooterGroup);
      onEightBeforeShot = postRemaining.length === 0 && !justPocketedInGroup;
    }

    const firstHitLegal = (() => {
      if (firstHit === null || firstHit === undefined || firstHit === 0) return false;
      if (state.tableOpen) return firstHit !== 8;
      if (onEightBeforeShot) return firstHit === 8;
      return getBallGroup(firstHit) === state.groups[shooter];
    })();

    // Check first hit & rail rule
    let foulReason = null;
    if (telemetry.cueScratched) {
      foulReason = 'Lỗi: Bi cái rơi lỗ!';
    } else if (firstHit === null) {
      foulReason = 'Lỗi: Không chạm bi nào!';
    } else if (!firstHitLegal) {
      if (onEightBeforeShot) foulReason = 'Lỗi: Phải chạm bi số 8 đầu tiên!';
      else if (firstHit === 8) foulReason = 'Lỗi: Chạm bi số 8 quá sớm!';
      else foulReason = 'Lỗi: Chạm bi của đối thủ trước!';
    } else if (pocketedIds.length === 0 && telemetry.cushionHitsAfterContact === 0) {
      foulReason = 'Lỗi: Sau va chạm không bi nào chạm băng hoặc vào lỗ!';
    }

    // 8-ball pocketed check (highest priority for instant win/loss)
    if (eightPocketed) {
      if (foulReason) {
        return awardRackWin(state, opponent, `${foulReason} Bi 8 rơi lỗ → Đối thủ thắng!`);
      }
      if (!onEightBeforeShot) {
        return awardRackWin(state, opponent, 'Bi 8 rơi lỗ quá sớm → Đối thủ thắng!');
      }
      if (calledPocket !== null && eightPocketEvt.pocketIndex !== calledPocket) {
        return awardRackWin(state, opponent, 'Bi 8 vào sai lỗ đã gọi → Đối thủ thắng!');
      }
      return awardRackWin(state, shooter, `Chiến thắng! Đưa bi 8 vào lỗ chuẩn xác!`);
    }

    // Foul without 8-ball dropping
    if (foulReason) {
      state.currentTurn = opponent;
      state.ballInHand = true;
      state.kitchenOnly = false;
      state.calledPocket = null;
      state.lastBanner = `${foulReason} Đối thủ đặt bi tự do.`;
      state.lastEventType = 'foul';
      return { type: 'foul', foul: true, reRack: false };
    }

    // Legal shot, no foul
    state.ballInHand = false;
    state.kitchenOnly = false;
    state.calledPocket = null;

    if (pocketedIds.length === 0) {
      state.currentTurn = opponent;
      state.lastBanner = 'Không vào bi. Đổi lượt!';
      state.lastEventType = 'info';
      return { type: 'continue', foul: false, reRack: false };
    }

    // Assign groups if table was still open (respecting Call-All-Pockets mode)
    if (state.tableOpen) {
      const candidateEvts = telemetry.pocketedBalls.filter((p) => {
        if (!getBallGroup(p.ballId)) return false;
        if (state.callPocketMode === 'all') {
          return calledPocket !== null && p.pocketIndex === calledPocket;
        }
        return true;
      });
      if (candidateEvts.length > 0) {
        const firstGroup = getBallGroup(candidateEvts[0].ballId);
        state.tableOpen = false;
        state.groups[shooter] = firstGroup;
        state.groups[opponent] = firstGroup === 'solids' ? 'stripes' : 'solids';
        const label = firstGroup === 'solids' ? 'Bi Trơn (1–7)' : 'Bi Sọc (9–15)';
        state.lastBanner = `Chốt nhóm: Bạn đánh ${label}!`;
        state.lastEventType = 'good';
        return { type: 'continue', foul: false, reRack: false };
      } else if (state.callPocketMode === 'all') {
        state.currentTurn = opponent;
        state.lastBanner = 'Chưa gọi đúng lỗ — Bàn vẫn mở, đổi lượt!';
        state.lastEventType = 'info';
        return { type: 'continue', foul: false, reRack: false };
      }
    }

    // Check if shooter pocketed at least one of their own group balls (respecting Call Pocket in 'all' mode)
    const myGroup = state.groups[shooter];
    const pocketedOwn = telemetry.pocketedBalls.some((p) => {
      if (getBallGroup(p.ballId) !== myGroup) return false;
      if (state.callPocketMode === 'all' && calledPocket !== null) {
        return p.pocketIndex === calledPocket;
      }
      return true;
    });
    if (pocketedOwn) {
      const rem = getRemainingBallsByGroup(balls, myGroup).length;
      state.lastBanner = rem === 0
        ? 'Hết bi nhóm! Hãy chọn lỗ và đánh bi số 8!'
        : `Vào bi đẹp! Còn ${rem} bi nhóm.`;
      state.lastEventType = 'good';
    } else {
      state.currentTurn = opponent;
      state.lastBanner = 'Chỉ rơi bi đối thủ — Đổi lượt!';
      state.lastEventType = 'info';
    }
    return { type: 'continue', foul: false, reRack: false };
  }

  // =========================================================================
  // 9-BALL RULES
  // =========================================================================
  if (state.gameType === '9ball') {
    const ninePocketed = pocketedIds.includes(9);
    const wasBreak = state.isBreakShot;
    const isPushOut = state.pushOutShotActive;
    state.pushOutShotActive = false;

    // Lowest ball BEFORE the shot was passed in context.lowestBeforeShot (fallback safely)
    const expectedLowest = context.lowestBeforeShot ?? 1;

    // 1. BREAK SHOT IN 9-BALL
    if (wasBreak) {
      state.isBreakShot = false;
      const legalBreak = pocketedIds.length > 0 || telemetry.breakCushionBallIds.length >= 4;

      let foulReason = null;
      if (telemetry.cueScratched) foulReason = 'Lỗi phá bi: Rơi bi cái!';
      else if (telemetry.firstHitBallId === null) foulReason = 'Lỗi phá bi: Không chạm bi nào!';
      else if (telemetry.firstHitBallId !== 1) foulReason = 'Lỗi phá bi: Phải chạm bi số 1 trước!';
      else if (!legalBreak) foulReason = 'Phá bi 9-Ball chưa đủ 4 bi chạm băng!';

      if (foulReason) {
        if (ninePocketed) {
          spotBall(balls, 9);
          state.pocketHistory = state.pocketHistory.filter((id) => id !== 9);
        }
        state.consecutiveFouls[shooter] += 1;
        state.currentTurn = opponent;
        state.ballInHand = true;
        state.kitchenOnly = false;
        state.canOfferPushOut = false;
        state.lastBanner = `${foulReason} Đối thủ đặt bi tự do.`;
        state.lastEventType = 'foul';
        return { type: 'foul', foul: true, reRack: false };
      }

      state.consecutiveFouls[shooter] = 0;

      // Golden Break!
      if (ninePocketed) {
        return awardRackWin(state, shooter, 'GOLDEN BREAK! Ăn thẳng bi số 9 khi phá bi!');
      }

      state.ballInHand = false;
      state.kitchenOnly = false;
      state.canOfferPushOut = state.pushOutEnabled;
      if (pocketedIds.length > 0) {
        state.lastBanner = state.pushOutEnabled
          ? `Phá bi 9-Ball đẹp! Vào ${pocketedIds.length} bi, đánh tiếp hoặc Push-Out.`
          : `Phá bi 9-Ball đẹp! Vào ${pocketedIds.length} bi, đánh tiếp.`;
        state.lastEventType = 'good';
      } else {
        state.currentTurn = opponent;
        state.lastBanner = state.pushOutEnabled
          ? 'Phá bi hợp lệ! Bạn có thể đánh hoặc chọn Push-Out.'
          : 'Phá bi hợp lệ, không rơi bi. Đổi lượt!';
        state.lastEventType = 'info';
      }
      return { type: 'continue', foul: false, reRack: false };
    }

    // 2. PUSH-OUT SHOT (no 1st-hit / cushion foul required, only scratch is foul)
    state.canOfferPushOut = false;
    if (isPushOut) {
      if (ninePocketed) {
        spotBall(balls, 9);
        state.pocketHistory = state.pocketHistory.filter((id) => id !== 9);
      }
      if (telemetry.cueScratched) {
        state.consecutiveFouls[shooter] += 1;
        state.currentTurn = opponent;
        state.ballInHand = true;
        state.kitchenOnly = false;
        state.lastBanner = 'Lỗi Push-Out rơi bi cái! Đối thủ đặt bi tự do.';
        state.lastEventType = 'foul';
        return { type: 'foul', foul: true, reRack: false };
      }
      state.consecutiveFouls[shooter] = 0;
      state.currentTurn = opponent;
      state.pendingPushOutDecision = true;
      state.ballInHand = false;
      state.lastBanner = 'Đối thủ vừa đánh Push-Out — Chọn Đánh tiếp hoặc Nhường lại!';
      state.lastEventType = 'info';
      return { type: 'push_out_decision', foul: false, reRack: false };
    }

    // 3. REGULAR 9-BALL SHOT
    let foulReason = null;
    if (telemetry.cueScratched) {
      foulReason = 'Lỗi: Bi cái rơi lỗ!';
    } else if (telemetry.firstHitBallId === null) {
      foulReason = 'Lỗi: Không chạm bi nào!';
    } else if (telemetry.firstHitBallId !== expectedLowest) {
      foulReason = `Lỗi: Phải chạm bi số ${expectedLowest} đầu tiên!`;
    } else if (pocketedIds.length === 0 && telemetry.cushionHitsAfterContact === 0) {
      foulReason = 'Lỗi: Không bi nào chạm băng hoặc vào lỗ!';
    }

    if (foulReason) {
      if (ninePocketed) {
        spotBall(balls, 9);
        state.pocketHistory = state.pocketHistory.filter((id) => id !== 9);
      }
      state.consecutiveFouls[shooter] += 1;

      // 3-Foul consecutive loss rule
      if (state.threeFoulEnabled && state.consecutiveFouls[shooter] >= 3) {
        return awardRackWin(state, opponent, `Thua do phạm 3 lỗi liên tiếp (3-Foul)!`);
      }

      const warn = state.threeFoulEnabled && state.consecutiveFouls[shooter] === 2
        ? ' (Cảnh báo 2/3 lỗi!)'
        : '';
      state.currentTurn = opponent;
      state.ballInHand = true;
      state.kitchenOnly = false;
      state.lastBanner = `${foulReason}${warn} Đối thủ đặt bi tự do.`;
      state.lastEventType = 'foul';
      return { type: 'foul', foul: true, reRack: false };
    }

    // Clean shot -> reset consecutive foul streak
    state.consecutiveFouls[shooter] = 0;
    state.ballInHand = false;
    state.kitchenOnly = false;

    // Legal 9-ball pocket (direct or combo!) -> instant win!
    if (ninePocketed) {
      return awardRackWin(state, shooter, 'Chiến thắng 9-Ball! Đưa bi số 9 vào lỗ hợp lệ!');
    }

    if (pocketedIds.length > 0) {
      const nextLow = getLowestBallId(balls);
      state.lastBanner = `Vào bi đẹp! Mục tiêu tiếp theo: bi số ${nextLow}`;
      state.lastEventType = 'good';
    } else {
      state.currentTurn = opponent;
      const nextLow = getLowestBallId(balls);
      state.lastBanner = `Đổi lượt — Mục tiêu: bi số ${nextLow}`;
      state.lastEventType = 'info';
    }
    return { type: 'continue', foul: false, reRack: false };
  }

  return { type: 'continue', foul: false, reRack: false };
}
