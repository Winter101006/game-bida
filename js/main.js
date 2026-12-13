// Master Game Controller — integrates Physics, Rules, HiDPI Renderer, Audio, Controls, Bot AI & Firebase Online

import {
  TABLE_W,
  TABLE_H,
  HEAD_STRING_X,
  BALL_COLORS,
  TABLE_THEMES,
  CUE_SKINS,
  SECRET_CUE_PASSWORD,
  resolveCueSkinId,
  getCueStatParams,
  QUICK_CHATS,
  PHYSICS_DT,
  POCKETS,
} from './constants.js';
import {
  create8BallRack,
  create9BallRack,
  getBall,
  areBallsMoving,
  clampCueBallToArea,
  findValidCueBallPosition,
  computeAimPreview,
  applyCueShot,
  clampTipOffset,
  createShotTelemetry,
  stepPhysics,
  serializeBalls,
  canonicalizeBalls,
  sanitizeBallList,
} from './physics.js';
import {
  createMatchState,
  startNextRackState,
  evaluateShot,
  isLegalFirstHit,
  needsCallPocket,
  getRemainingBallsByGroup,
  getRemainingObjectBallIds,
  getLowestBallId,
  isPlayerOnEightBall,
  applyPushOutDecision,
  applyTurnTimeoutFoul,
} from './rules.js';
import { PoolRenderer } from './renderer.js?v=6';
import { audio } from './audio.js?v=6';
import { PoolControls } from './controls.js?v=4';
import { chooseBotMove, BOT_PROFILES } from './ai.js';
import { OnlineManager, generateRandomRoomCode, sanitizeRoomCode, decodeMatchState } from './online.js?v=4';

const SVG_SOUND_ON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4V5z" fill="currentColor" fill-opacity="0.2"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.2a9.5 9.5 0 0 1 0 13.6"/></svg>';
const SVG_SOUND_OFF = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4V5z" fill="currentColor" fill-opacity="0.14"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>';
const SVG_TROPHY = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12,2 15,8.5 22,9.3 16.8,14 18.2,21 12,17.5 5.8,21 7.2,14 2,9.3 9,8.5" fill="currentColor" fill-opacity="0.22"/></svg>';
const SVG_RACK = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12,3 21,8 21,16 12,21 3,16 3,8" fill="currentColor" fill-opacity="0.16"/><circle cx="12" cy="12" r="3"/></svg>';
import {
  AVATAR_LIST,
  sanitizeAvatarId,
  renderAvatarContent,
  starBadgeSvg,
  GOLD_COINS_SVG,
  ballEmblemSvg,
  cuePreviewSvg,
} from './avatars.js?v=4';

// =========================================================================
// PERSISTENT PREFERENCES
// =========================================================================
const STORAGE_KEY = 'bida_8bp_prefs_v1';
function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}
function savePrefs(prefs) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {}
}

const saved = loadPrefs();
const unlockedSecret = Boolean(saved.unlockedSecretCue);
const savedCue = resolveCueSkinId(saved.cueSkinId);
const prefs = {
  playerName: saved.playerName || 'Cơ Thủ',
  avatarIdx: typeof saved.avatarIdx === 'number' ? saved.avatarIdx % AVATAR_LIST.length : 0,
  coins: typeof saved.coins === 'number' ? saved.coins : 500,
  wins: typeof saved.wins === 'number' ? saved.wins : 0,
  unlockedSecretCue: unlockedSecret,
  gameType: saved.gameType || '8ball',
  bestOf: saved.bestOf || 1,
  callPocketMode: saved.callPocketMode || '8only',
  pushOutEnabled: saved.pushOutEnabled !== false,
  threeFoulEnabled: saved.threeFoulEnabled !== false,
  botDifficulty: saved.botDifficulty || 'medium',
  themeDefaultV: 2,
  themeId: (!saved.themeDefaultV || !TABLE_THEMES[saved.themeId]) ? 'sydneyEmerald' : saved.themeId,
  cueSkinId: (CUE_SKINS[savedCue]?.secret && !unlockedSecret) ? 'classicMaple' : savedCue,
  powerSide: saved.powerSide || 'left',
  showGuidelines: saved.showGuidelines !== false,
  muted: Boolean(saved.muted),
};
if (!saved.themeDefaultV) savePrefs(prefs);

// =========================================================================
// APPLICATION STATE
// =========================================================================
const app = {
  screen: 'lobby', // 'lobby' | 'game'
  playMode: 'local', // 'local' | 'online' | 'bot' | 'practice'
  players: [
    { name: prefs.playerName, avatar: AVATAR_LIST[prefs.avatarIdx].id },
    { name: 'Người Chơi 2', avatar: AVATAR_LIST[1].id },
  ],
  playerCues: [prefs.cueSkinId, prefs.cueSkinId],
  mySeat: 0, // used in online mode (0 or 1), in bot mode human is always seat 0
  balls: [],
  prevBalls: [],
  matchState: createMatchState({ gameType: prefs.gameType }),
  rackSeed: Date.now() & 0x7fffffff,

  aimAngle: 0,
  aimTargetAngle: null,
  remoteAimTarget: 0,
  power: 0,
  isDraggingPower: false,
  tipX: 0,
  tipY: 0,
  isPlacingCueBall: false,
  ballInHandHover: null,

  isSimulating: false,
  cueVisualPullback: 0,
  cueThrustAnim: {
    active: false,
    startMs: 0,
    progress: 0,
    startPullback: 0,
    angle: 0,
    power: 0,
    tipX: 0,
    tipY: 0,
    impactX: 0,
    impactY: 0,
    impactFired: false,
    isLocal: false,
  },
  wheelVisualOffset: 0,
  shotTelemetry: null,
  lowestBeforeShot: 1,
  onEightBeforeShot: false,
  shotOwnerSeat: 0,
  turnRevision: 0,
  turnDeadlineMs: 0,
  pendingSyncTimer: null,
  immutableOnlineConfig: null,
  accumulator: 0,

  turnDuration: 30,
  turnRemaining: 30,
  lastTickSecond: 30,

  botTimerId: null,
  botAnimating: false,
  botRackHot: null,

  lastFrameTime: performance.now(),
  lastRenderedTimerPct: -1,
  lastRenderedTimerColor: '',
  lastRenderedTurnIdx: -1,
  chatTimers: [null, null],
  bannerTimer: null,
  cueCategoryFilter: 'all',
  pendingNextGameType: null,
};

// =========================================================================
// DOM ELEMENTS
// =========================================================================
const el = {
  lobbyScreen: document.getElementById('lobby-screen'),
  gameScreen: document.getElementById('game-screen'),
  btnAvatarCycle: document.getElementById('btn-avatar-cycle'),
  inputPlayerName: document.getElementById('input-player-name'),
  lobbyCoinsText: document.getElementById('lobby-coins-text'),
  btnLobbySound: document.getElementById('btn-lobby-sound'),
  lobbyCuePreview: document.getElementById('lobby-cue-preview'),
  lobbyCueName: document.getElementById('lobby-cue-name'),
  lobbyCueMiniStats: document.getElementById('lobby-cue-mini-stats'),
  lobbyCueAbility: document.getElementById('lobby-cue-ability'),
  menuCuePreview: document.getElementById('menu-cue-preview'),
  menuCueAbility: document.getElementById('menu-cue-ability'),
  cueFilterTabs: document.getElementById('cue-filter-tabs'),
  tab8Ball: document.getElementById('tab-8ball'),
  tab9Ball: document.getElementById('tab-9ball'),
  optCallPocketBox: document.getElementById('opt-callpocket-box'),
  opt9BallBox: document.getElementById('opt-9ball-box'),
  btnTogglePushout: document.getElementById('btn-toggle-pushout'),
  btnToggle3Foul: document.getElementById('btn-toggle-3foul'),
  lobbyThemeSwatches: document.getElementById('lobby-theme-swatches'),

  cueModal: document.getElementById('cue-modal'),
  cueGalleryList: document.getElementById('cue-gallery-list'),
  inputCuePass: document.getElementById('input-cue-pass'),
  btnUnlockCue: document.getElementById('btn-unlock-cue'),
  cuePassMsg: document.getElementById('cue-pass-msg'),
  secretStatusTag: document.getElementById('secret-status-tag'),
  secretInputRow: document.getElementById('secret-input-row'),
  btnCueIngame: document.getElementById('btn-cue-ingame'),

  canvas: document.getElementById('pool-canvas'),
  arenaStage: document.getElementById('arena-stage'),
  powerSlider: document.getElementById('power-slider'),
  powerFill: document.getElementById('power-fill'),
  powerCueKnob: document.getElementById('power-cue-knob'),
  powerPctLabel: document.getElementById('power-pct-label'),
  fineWheel: document.getElementById('fine-wheel'),
  fineWheelTrack: document.getElementById('fine-wheel-track'),
  statusBanner: document.getElementById('status-banner'),

  p1Name: document.getElementById('p1-name'),
  p2Name: document.getElementById('p2-name'),
  p1Avatar: document.getElementById('p1-avatar'),
  p2Avatar: document.getElementById('p2-avatar'),
  p1Badge: document.getElementById('p1-badge'),
  p2Badge: document.getElementById('p2-badge'),
  p1Frame: document.getElementById('p1-avatar-frame'),
  p2Frame: document.getElementById('p2-avatar-frame'),
  p1Slots: document.getElementById('p1-slots'),
  p2Slots: document.getElementById('p2-slots'),
  p1Chat: document.getElementById('p1-chat-bubble'),
  p2Chat: document.getElementById('p2-chat-bubble'),
  hudScoreText: document.getElementById('hud-score-text'),
  hudModeLabel: document.getElementById('hud-mode-label'),

  btnSpinPicker: document.getElementById('btn-spin-picker'),
  hudSpinDot: document.getElementById('hud-spin-dot'),
  btnHudSound: document.getElementById('btn-hud-sound'),
  btnQuickChat: document.getElementById('btn-quick-chat'),
  btnHudMenu: document.getElementById('btn-hud-menu'),

  pushoutBar: document.getElementById('pushout-bar'),
  btnDoPushout: document.getElementById('btn-do-pushout'),
  btnPushoutTake: document.getElementById('btn-pushout-take'),
  btnPushoutPass: document.getElementById('btn-pushout-pass'),

  // Modals
  onlineModal: document.getElementById('online-modal'),
  onlineStatusPill: document.getElementById('online-status-pill'),
  onlineErrorBox: document.getElementById('online-error-box'),
  inputOnlineName: document.getElementById('input-online-name'),
  publicRoomsList: document.getElementById('public-rooms-list'),
  inputHostCode: document.getElementById('input-host-code'),
  inputJoinCode: document.getElementById('input-join-code'),
  hostWaitBox: document.getElementById('host-wait-box'),
  hostWaitText: document.getElementById('host-wait-text'),
  btnHudFullscreen: document.getElementById('btn-hud-fullscreen'),
  btnMenuFullscreen: document.getElementById('btn-fullscreen'),

  spinModal: document.getElementById('spin-modal'),
  spinPad: document.getElementById('spin-pad'),
  spinSafeRing: document.querySelector('#spin-pad .spin-safe-ring'),
  spinPadDot: document.getElementById('spin-pad-dot'),
  spinLabelText: document.getElementById('spin-label-text'),

  chatModal: document.getElementById('chat-modal'),
  quickChatGrid: document.getElementById('quick-chat-grid'),

  menuModal: document.getElementById('menu-modal'),
  onlineConnBanner: document.getElementById('online-connection-banner'),
  btnSwapPower: document.getElementById('btn-swap-power'),
  btnToggleGuide: document.getElementById('btn-toggle-guide'),
  btnRerack: document.getElementById('btn-rerack'),
  btnSwitch8Ball: document.getElementById('btn-switch-8ball'),
  btnSwitch9Ball: document.getElementById('btn-switch-9ball'),
  menuThemeSwatches: document.getElementById('menu-theme-swatches'),

  resultModal: document.getElementById('result-modal'),
  resultIcon: document.getElementById('result-icon'),
  resultTitle: document.getElementById('result-title'),
  resultDesc: document.getElementById('result-desc'),
  resultScorePill: document.getElementById('result-score-pill'),
  resultRematchStatus: document.getElementById('result-rematch-status'),
  btnResult8Ball: document.getElementById('btn-result-8ball'),
  btnResult9Ball: document.getElementById('btn-result-9ball'),
  btnNextRack: document.getElementById('btn-next-rack'),
};

const renderer = new PoolRenderer(el.canvas);
renderer.setTheme(prefs.themeId);
audio.setMuted(prefs.muted);

// =========================================================================
// ONLINE MANAGER
// =========================================================================
const online = new OnlineManager({
  onError(msg) {
    showOnlineError(msg);
  },
  onWaitTick(sec) {
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    el.hostWaitText.textContent = `Đang chờ đối thủ [${online.roomCode}] (${mm}:${ss})`;
  },
  onWaitExpired() {
    el.hostWaitBox.classList.add('hidden');
    showOnlineError('Phòng chờ đã tự hủy sau 5 phút không có người vào.');
  },
  onPingUpdate(ms) {
    if (app.playMode === 'online' && online.isConnected) {
      el.onlineConnBanner.textContent = `Online • Phòng [${online.roomCode}] • ${ms}ms`;
    }
  },
  onMatchReady({ roomCode, mySeat, opponent, meta }) {
    el.onlineModal.classList.add('hidden');
    el.hostWaitBox.classList.add('hidden');
    hideOnlineError();

    const safeOppName = String(opponent?.name || 'Đối Thủ').trim().slice(0, 20) || 'Đối Thủ';
    const safeOppAvatar = sanitizeAvatarId(opponent?.avatar, 1);

    const p0 = mySeat === 0
      ? { name: prefs.playerName, avatar: AVATAR_LIST[prefs.avatarIdx].id }
      : { name: safeOppName, avatar: safeOppAvatar };
    const p1 = mySeat === 1
      ? { name: prefs.playerName, avatar: AVATAR_LIST[prefs.avatarIdx].id }
      : { name: safeOppName, avatar: safeOppAvatar };

    const oppCue = resolveCueSkinId(opponent?.cueSkinId || meta?.cueSkinId || 'classicMaple');
    const p0Cue = mySeat === 0 ? prefs.cueSkinId : oppCue;
    const p1Cue = mySeat === 1 ? prefs.cueSkinId : oppCue;
    app.playerCues = [p0Cue, p1Cue];

    const onlineCfg = {
      gameType: (meta?.gameType === '9ball' || meta?.gameType === '8ball') ? meta.gameType : prefs.gameType,
      callPocketMode: meta?.callPocketMode === 'all' ? 'all' : '8only',
      bestOf: Math.max(1, Math.min(9, Number(meta?.bestOf) || prefs.bestOf)),
      pushOutEnabled: meta?.pushOutEnabled !== undefined ? Boolean(meta.pushOutEnabled) : prefs.pushOutEnabled,
      threeFoulEnabled: meta?.threeFoulEnabled !== undefined ? Boolean(meta.threeFoulEnabled) : prefs.threeFoulEnabled,
    };
    app.immutableOnlineConfig = onlineCfg;

    startNewMatch({
      playMode: 'online',
      mySeat,
      players: [p0, p1],
      playerCues: [p0Cue, p1Cue],
      gameType: onlineCfg.gameType,
      callPocketMode: onlineCfg.callPocketMode,
      bestOf: onlineCfg.bestOf,
      pushOutEnabled: onlineCfg.pushOutEnabled,
      threeFoulEnabled: onlineCfg.threeFoulEnabled,
      seed: meta?.seed || 12345,
    });
    el.onlineConnBanner.classList.remove('hidden');
    el.onlineConnBanner.textContent = `Online • Phòng [${roomCode}] • ${online.pingMs}ms`;
    showChatBubble(1 - mySeat, 'Đã vào bàn.');
  },
  onOpponentLeft() {
    if (app.screen === 'game' && app.playMode === 'online') {
      setStatusBanner('Đối thủ đã rời phòng', 'foul');
      el.onlineConnBanner.textContent = `Đối thủ đã thoát [${online.roomCode || ''}]`;
    }
  },
  onRemoteAim(val) {
    if (app.playMode !== 'online' || app.isSimulating || (app.cueThrustAnim.active && !app.cueThrustAnim.impactFired)) return;
    if (app.matchState.currentTurn === app.mySeat) return;
    if (!val || !Number.isFinite(val.angle)) return;

    app.remoteAimTarget = val.angle;
    app.power = Number.isFinite(val.power) ? Math.max(0, Math.min(1, val.power)) : 0;
    app.isDraggingPower = Boolean(val.isDragging);
    if (val.cueSkinId) {
      app.playerCues[1 - app.mySeat] = resolveCueSkinId(val.cueSkinId);
    }
    const maxOff = getCueStatParams(getActiveCueId()).maxTipOffset;
    const clampedTip = clampTipOffset(
      Number.isFinite(val.tipX) ? val.tipX : 0,
      Number.isFinite(val.tipY) ? val.tipY : 0,
      maxOff
    );
    app.tipX = clampedTip.tipX;
    app.tipY = clampedTip.tipY;
    const cp = Number(val.calledPocket);
    app.matchState.calledPocket = Number.isInteger(cp) && cp >= 0 && cp <= 5 ? cp : null;

    if (app.matchState.ballInHand && Number.isFinite(val.cueX) && Number.isFinite(val.cueY)) {
      const cue = getBall(app.balls, 0);
      if (cue) {
        const clampedPos = clampCueBallToArea(val.cueX, val.cueY, app.matchState.kitchenOnly);
        cue.x = clampedPos.x;
        cue.y = clampedPos.y;
      }
    }
    updateSpinUI();
    updatePowerGaugeUI();
  },
  onRemoteShot(shot) {
    if (app.playMode !== 'online') return;
    if (app.matchState.currentTurn === app.mySeat || app.isSimulating || app.matchState.rackWinner !== null) return;
    if (!shot || !Number.isFinite(shot.angle) || !Number.isFinite(shot.power)) return;

    const cue = getBall(app.balls, 0);
    if (app.matchState.ballInHand && cue && Number.isFinite(shot.cueX) && Number.isFinite(shot.cueY)) {
      const clampedPos = clampCueBallToArea(shot.cueX, shot.cueY, app.matchState.kitchenOnly);
      cue.x = clampedPos.x;
      cue.y = clampedPos.y;
    }

    const remoteCueId = (shot.cueSkinId && CUE_SKINS[shot.cueSkinId]) ? shot.cueSkinId : getActiveCueId();
    app.playerCues[1 - app.mySeat] = remoteCueId;
    const params = getCueStatParams(remoteCueId);
    const clampedTip = clampTipOffset(
      Number.isFinite(shot.tipX) ? shot.tipX : 0,
      Number.isFinite(shot.tipY) ? shot.tipY : 0,
      params.maxTipOffset
    );
    const safePower = Math.max(0.06, Math.min(1, shot.power));
    const cp = Number(shot.calledPocket);
    app.matchState.calledPocket = Number.isInteger(cp) && cp >= 0 && cp <= 5 ? cp : null;
    if (shot.pushOut && app.matchState.canOfferPushOut) {
      app.matchState.pushOutShotActive = true;
    }
    app.aimAngle = shot.angle;
    app.tipX = clampedTip.tipX;
    app.tipY = clampedTip.tipY;
    executeShot(shot.angle, safePower, clampedTip.tipX, clampedTip.tipY, false, remoteCueId);
  },
  onRemoteState(payload) {
    if (app.playMode !== 'online' || !payload) return;
    const decodedState = decodeMatchState(payload.matchState, app.immutableOnlineConfig);
    const sanitizedBalls = sanitizeBallList(payload.balls);
    if (!decodedState || !sanitizedBalls) return;
    if (decodedState.rackNumber < app.matchState.rackNumber) return;

    cancelPendingRemoteSync();
    const applySync = () => {
      app.pendingSyncTimer = null;
      if (app.playMode !== 'online' || app.screen !== 'game') return;
      if (decodedState.rackNumber < app.matchState.rackNumber) return;
      app.balls = sanitizedBalls.map((b) => ({ ...b }));
      snapshotPrevBalls(app.balls, app.prevBalls);
      app.matchState = decodedState;
      resetTurnClock();
      syncAllUI();
      if (app.matchState.rackWinner !== null) {
        showResultModal();
      }
    };
    if (!app.isSimulating && !(app.cueThrustAnim.active && !app.cueThrustAnim.impactFired)) {
      applySync();
    } else {
      app.pendingSyncTimer = setInterval(() => {
        if (!app.isSimulating && !(app.cueThrustAnim.active && !app.cueThrustAnim.impactFired)) {
          cancelPendingRemoteSync();
          applySync();
        }
      }, 45);
    }
  },
  onRemotePushOutChoice({ takeShot }) {
    if (app.playMode !== 'online' || !app.matchState.pendingPushOutDecision) return;
    if (app.matchState.currentTurn === app.mySeat) return;
    applyPushOutDecision(app.matchState, Boolean(takeShot));
    resetTurnClock();
    syncAllUI();
  },
  onRemoteChat({ seat, text }) {
    showChatBubble(seat, text);
    audio.playUiClick();
  },
  onRemoteModeSwitch(payload) {
    if (app.playMode !== 'online' || !payload) return;
    const gt = payload.gameType === '9ball' ? '9ball' : (payload.gameType === '8ball' ? '8ball' : null);
    if (!gt) return;
    audio.init();
    audio.playUiClick();
    el.menuModal.classList.add('hidden');
    el.resultModal.classList.add('hidden');
    applyModeSwitch(gt, payload.seed || Date.now(), 'Đối thủ');
  },
  onRematchUpdate({ myVoted, opponentVoted, bothReady, seed, gameType }) {
    if (app.playMode !== 'online') return;
    if (bothReady && seed) {
      online.clearRematch();
      el.resultModal.classList.add('hidden');
      const targetGt = (gameType === '8ball' || gameType === '9ball')
        ? gameType
        : (app.pendingNextGameType || app.matchState.gameType);
      app.pendingNextGameType = null;
      if (targetGt !== app.matchState.gameType) {
        applyModeSwitch(targetGt, seed, 'Ván mới');
        return;
      }
      if (app.matchState.matchWinner !== null) {
        app.matchState.scores = [0, 0];
        app.matchState.rackNumber = 0;
      }
      startNextRack(seed);
      return;
    }
    el.resultRematchStatus.classList.remove('hidden');
    if (myVoted && !opponentVoted) {
      const nextLabel = (gameType === '9ball' || app.pendingNextGameType === '9ball') ? ' (9 Bi)' : ((gameType === '8ball' || app.pendingNextGameType === '8ball') ? ' (8 Bi)' : '');
      el.resultRematchStatus.textContent = `Đã sẵn sàng${nextLabel} — đang chờ đối thủ bấm Ván Mới...`;
    } else if (!myVoted && opponentVoted) {
      const oppLabel = gameType === '9ball' ? ' (chọn 9 Bi)' : (gameType === '8ball' ? ' (chọn 8 Bi)' : '');
      el.resultRematchStatus.textContent = `Đối thủ đã sẵn sàng${oppLabel} — bấm Ván Mới để tiếp tục.`;
    }
  },
});

// =========================================================================
// CONTROLS WIRING
// =========================================================================
function cancelPendingRemoteSync() {
  if (app.pendingSyncTimer) {
    clearInterval(app.pendingSyncTimer);
    app.pendingSyncTimer = null;
  }
}

function canLocalUserInteract() {
  if (app.screen !== 'game') return false;
  if (app.isSimulating || (app.cueThrustAnim.active && !app.cueThrustAnim.impactFired)) return false;
  if (app.matchState.rackWinner !== null) return false;
  if (app.matchState.pendingPushOutDecision) return false;
  if (app.playMode === 'bot' && app.matchState.currentTurn === 1) return false;
  if (app.playMode === 'online' && app.matchState.currentTurn !== app.mySeat) return false;
  return true;
}

const poolControls = new PoolControls({
  canvas: el.canvas,
  renderer,
  powerSliderEl: el.powerSlider,
  fineWheelEl: el.fineWheel,
  spinPadEl: el.spinPad,
  getState: () => {
    const activeCueId = getActiveCueId();
    const cueParams = getCueStatParams(activeCueId);
    return {
      canInteract: canLocalUserInteract(),
      isMoving: app.isSimulating,
      turnRevision: app.turnRevision,
      balls: app.balls,
      matchState: app.matchState,
      aimAngle: app.aimAngle,
      power: app.power,
      tipX: app.tipX,
      tipY: app.tipY,
      maxTipOffset: cueParams.maxTipOffset,
      needsCallPocket: needsCallPocket(app.matchState, app.balls),
    };
  },
  onAimChange: (newAngle, smooth = false) => {
    if (smooth) {
      app.aimTargetAngle = newAngle;
      broadcastOnlineAim(newAngle);
    } else {
      app.aimTargetAngle = null;
      app.aimAngle = newAngle;
      broadcastOnlineAim();
    }
  },
  onPowerChange: (p, isDragging) => {
    app.power = p;
    app.isDraggingPower = isDragging;
    if (!isDragging) app.cueVisualPullback = 0;
    updatePowerGaugeUI();
    broadcastOnlineAim();
  },
  onPowerDetent: (bucket) => {
    audio.playPowerTick(bucket);
  },
  onPowerCancel: () => {
    audio.playUiClick();
    setStatusBanner('Đã hủy lực đánh', 'info');
  },
  onShoot: (p) => {
    if (!canLocalUserInteract()) return;
    if (app.aimTargetAngle !== null) {
      app.aimAngle = app.aimTargetAngle;
      app.aimTargetAngle = null;
    }
    const activeCueId = getActiveCueId();
    const cueStats = getCueStatParams(activeCueId);
    if (needsCallPocket(app.matchState, app.balls) && app.matchState.calledPocket === null) {
      const preview = computeAimPreview(app.balls, app.aimAngle, () => true, cueStats, app.tipX, app.tipY);
      const callTargetPt = preview?.targetFullEnd || preview?.targetEnd;
      const allowAutoCall = preview && callTargetPt && (
        app.matchState.callPocketMode === 'all'
          ? isLegalFirstHit(app.matchState, app.balls, preview.hitBallId)
          : preview.hitBallId === 8
      );
      if (allowAutoCall) {
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < POCKETS.length; i++) {
          const d = Math.hypot(POCKETS[i].x - callTargetPt.x, POCKETS[i].y - callTargetPt.y);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
          }
        }
        app.matchState.calledPocket = bestIdx;
      } else {
        setStatusBanner(
          app.matchState.callPocketMode === 'all'
            ? 'Hãy chạm chọn lỗ muốn đánh bi vào trước'
            : 'Hãy chạm chọn lỗ muốn đánh bi 8 trước',
          'foul'
        );
        app.power = 0;
        app.isDraggingPower = false;
        app.cueVisualPullback = 0;
        updatePowerGaugeUI();
        return;
      }
    }

    const cue = getBall(app.balls, 0);
    if (app.playMode === 'online' && cue) {
      online.sendShot({
        angle: app.aimAngle,
        power: p,
        tipX: app.tipX,
        tipY: app.tipY,
        cueX: cue.x,
        cueY: cue.y,
        calledPocket: app.matchState.calledPocket,
        cueSkinId: activeCueId,
        pushOut: app.matchState.pushOutShotActive,
      });
    }
    executeShot(app.aimAngle, p, app.tipX, app.tipY, true, activeCueId);
  },
  onSpinChange: (tx, ty) => {
    app.tipX = tx;
    app.tipY = ty;
    updateSpinUI();
    broadcastOnlineAim();
  },
  onCuePlace: (x, y) => {
    const cue = getBall(app.balls, 0);
    if (cue) {
      cue.x = x;
      cue.y = y;
    }
    broadcastOnlineAim();
  },
  onPocketCall: (pocketIdx) => {
    app.matchState.calledPocket = pocketIdx;
    audio.playUiClick();
    setStatusBanner(`Đã chọn ${POCKETS[pocketIdx].name}!`, 'good');
    broadcastOnlineAim();
  },
  onPlacingStateChange: (placing, hoverPt) => {
    app.isPlacingCueBall = placing;
    app.ballInHandHover = hoverPt;
  },
  onWheelVisualDelta: (dy) => {
    app.wheelVisualOffset = ((app.wheelVisualOffset + dy) % 22 + 22) % 22;
    if (el.fineWheelTrack) {
      el.fineWheelTrack.style.transform = `translateY(${(app.wheelVisualOffset - 11).toFixed(1)}px)`;
    }
  },
});

function getActiveCueId() {
  if (app.screen === 'game' && (app.playMode === 'online' || app.playMode === 'bot')) {
    return app.playerCues[app.matchState.currentTurn] || prefs.cueSkinId;
  }
  return prefs.cueSkinId;
}

function broadcastOnlineAim(angleOverride = null) {
  if (app.playMode !== 'online' || app.matchState.currentTurn !== app.mySeat) return;
  const cue = getBall(app.balls, 0);
  if (!cue) return;
  online.sendAim({
    angle: angleOverride ?? app.aimAngle,
    power: app.power,
    tipX: app.tipX,
    tipY: app.tipY,
    cueX: cue.x,
    cueY: cue.y,
    calledPocket: app.matchState.calledPocket,
    cueSkinId: prefs.cueSkinId,
    isDragging: app.isDraggingPower,
  });
}

// =========================================================================
// MATCH LIFECYCLE & SHOT EXECUTION
// =========================================================================
function startNewMatch({ playMode, mySeat = 0, players, playerCues = null, gameType, callPocketMode, bestOf, pushOutEnabled, threeFoulEnabled, seed }) {
  clearBotTimer();
  cancelPendingRemoteSync();
  poolControls.cancelAllGestures();
  app.turnRevision += 1;
  app.playMode = playMode;
  app.mySeat = mySeat;
  app.players = players;
  app.playerCues = playerCues || [prefs.cueSkinId, prefs.cueSkinId];
  app.rackSeed = seed || ((Date.now() ^ (Math.random() * 1e9)) >>> 0);
  if (playMode !== 'online') app.immutableOnlineConfig = null;

  app.matchState = createMatchState({
    gameType,
    callPocketMode,
    bestOf,
    pushOutEnabled: pushOutEnabled ?? prefs.pushOutEnabled,
    threeFoulEnabled: threeFoulEnabled ?? prefs.threeFoulEnabled,
    startingTurn: 0,
  });

  app.balls = gameType === '9ball' ? create9BallRack(app.rackSeed) : create8BallRack(app.rackSeed);
  snapshotPrevBalls(app.balls, app.prevBalls);
  app.aimAngle = 0;
  app.remoteAimTarget = 0;
  app.power = 0;
  app.isDraggingPower = false;
  app.cueVisualPullback = 0;
  app.tipX = 0;
  app.tipY = 0;
  app.isSimulating = false;
  app.accumulator = 0;
  app.lastFrameTime = performance.now();
  app.lastRenderedTimerPct = -1;
  app.cueThrustAnim.active = false;
  app.botRackHot = null;
  renderer.resetTrayAnimations();
  renderer.setWatermark(
    gameType === '9ball' ? '9 BALL POOL' : (gameType === 'practice' ? 'FREE PRACTICE' : '8 BALL POOL')
  );

  app.screen = 'game';
  document.body.classList.add('in-active-match');
  el.lobbyScreen.classList.add('hidden');
  el.gameScreen.classList.remove('hidden');
  el.resultModal.classList.add('hidden');
  el.menuModal.classList.add('hidden');

  if (playMode !== 'online') {
    el.onlineConnBanner.classList.add('hidden');
  }

  resizeRenderer();
  resetTurnClock();
  syncAllUI();
  maybeTriggerBotTurn();
}

function startNextRack(customSeed = null) {
  clearBotTimer();
  cancelPendingRemoteSync();
  poolControls.cancelAllGestures();
  app.turnRevision += 1;
  app.rackSeed = customSeed || ((Date.now() ^ (Math.random() * 1e9)) >>> 0);
  app.matchState = startNextRackState(app.matchState);
  app.balls = app.matchState.gameType === '9ball'
    ? create9BallRack(app.rackSeed)
    : create8BallRack(app.rackSeed);
  snapshotPrevBalls(app.balls, app.prevBalls);

  app.aimAngle = 0;
  app.remoteAimTarget = 0;
  app.power = 0;
  app.isDraggingPower = false;
  app.cueVisualPullback = 0;
  app.tipX = 0;
  app.tipY = 0;
  app.isSimulating = false;
  app.accumulator = 0;
  app.lastFrameTime = performance.now();
  app.lastRenderedTimerPct = -1;
  app.cueThrustAnim.active = false;
  app.botRackHot = null;
  renderer.resetTrayAnimations();
  renderer.setWatermark(
    app.matchState.gameType === '9ball' ? '9 BALL POOL' : (app.matchState.gameType === 'practice' ? 'FREE PRACTICE' : '8 BALL POOL')
  );

  resetTurnClock();
  syncAllUI();
  maybeTriggerBotTurn();
}

function executeShot(angle, power, tipX, tipY, isLocalShooter, cueSkinId = null) {
  audio.init();
  poolControls.cancelAllGestures();
  app.lowestBeforeShot = app.matchState.gameType === '9ball' ? (getLowestBallId(app.balls) || 1) : 0;
  app.onEightBeforeShot = isPlayerOnEightBall(app.matchState, app.balls, app.matchState.currentTurn);
  app.shotOwnerSeat = app.matchState.currentTurn;
  const usedCueId = cueSkinId || getActiveCueId();
  const cue = getBall(app.balls, 0);

  // Smooth strike approach (0..58%) + visible contact follow-through (58..100%) across 125ms
  const actualPullback = app.cueVisualPullback > 0 ? app.cueVisualPullback : Math.max(0, power * 96);
  app.cueThrustAnim = {
    active: true,
    startMs: performance.now(),
    progress: 0,
    startPullback: actualPullback,
    angle,
    power,
    tipX,
    tipY,
    impactX: cue ? cue.x : 250,
    impactY: cue ? cue.y : 250,
    impactFired: false,
    cueSkinId: usedCueId,
    isLocal: isLocalShooter,
  };
  app.power = 0;
  app.isDraggingPower = false;
  app.cueVisualPullback = 0;
  updatePowerGaugeUI();
  syncInteractiveStates();
}

function launchCueImpactFromThrust() {
  const t = app.cueThrustAnim;
  t.impactFired = true;
  audio.playCueStrike(t.power);
  if (t.power > 0.60) {
    renderer.triggerShake((t.power - 0.55) * 11.5, 0.19);
  }
  if (t.power > 0.45) {
    try { if (navigator.vibrate) navigator.vibrate(10); } catch {}
  }

  const cueStats = getCueStatParams(t.cueSkinId || getActiveCueId());
  const fxCol = cueStats.fxColor || '#7dd3fc';
  const cue = getBall(app.balls, 0);
  if (cue) {
    renderer.spawnChalkDust(cue.x, cue.y, fxCol);
    renderer.spawnImpactRing(cue.x, cue.y, 0.4 + t.power * 0.85, fxCol);
    if (app.matchState.isBreakShot && cueStats.breakSpeedMult > 1) {
      renderer.spawnImpactRing(cue.x, cue.y, 1.35, '#fde047');
    }
  }

  applyCueShot(app.balls, t.angle, t.power, t.tipX, t.tipY, cueStats, app.matchState.isBreakShot);
  snapshotPrevBalls(app.balls, app.prevBalls);
  app.shotTelemetry = createShotTelemetry();
  app.isSimulating = true;
  app.accumulator = 0;
  app.lastFrameTime = performance.now();
  app.isLocalShotPendingSync = t.isLocal;

  app.tipX = 0;
  app.tipY = 0;
  updateSpinUI();
  syncInteractiveStates();
}

function finishShotSimulation() {
  app.isSimulating = false;
  app.cueThrustAnim.active = false;

  // Ensure scratched cue ball is cleanly placed back for Ball-in-Hand
  const cue = getBall(app.balls, 0);
  const outcome = evaluateShot(app.matchState, app.balls, app.shotTelemetry, {
    calledPocket: app.matchState.calledPocket,
    lowestBeforeShot: app.lowestBeforeShot,
    onEightBeforeShot: app.onEightBeforeShot,
  });

  if (cue && cue.pocketed) {
    const pos = findValidCueBallPosition(app.balls, HEAD_STRING_X - 20, TABLE_H / 2, app.matchState.kitchenOnly);
    cue.x = pos.x;
    cue.y = pos.y;
    cue.vx = 0;
    cue.vy = 0;
    cue.spinX = 0;
    cue.spinY = 0;
    cue.spinZ = 0;
    cue.pocketed = false;
    cue.pocketIndex = -1;
    cue.dropAnim = 0;
  }

  canonicalizeBalls(app.balls);

  const shooterCueStats = getCueStatParams(app.playerCues[app.shotOwnerSeat] || getActiveCueId());

  if (outcome.foul) {
    audio.playFoul();
    try { if (navigator.vibrate) navigator.vibrate([40, 40, 60]); } catch {}
  } else if (outcome.type === 'rack_win') {
    audio.playWin();
    try { if (navigator.vibrate) navigator.vibrate([80, 50, 120]); } catch {}
    const iWon = app.playMode === 'online'
      ? outcome.winner === app.mySeat
      : (app.playMode === 'bot' ? outcome.winner === 0 : true);
    if (iWon) {
      const rewardCoins = Math.round(100 * (shooterCueStats.winCoinMult || 1));
      prefs.coins += rewardCoins;
      prefs.wins += 1;
      savePrefs(prefs);
    }
  }

  // Re-aim automatically toward nearest legal ball for smooth mobile UX
  autoPointCueAtLegalTarget();

  // Online active shooter publishes exact canonical post-shot state
  if (app.playMode === 'online' && app.shotOwnerSeat === app.mySeat) {
    online.sendPostShotState(serializeBalls(app.balls), app.matchState);
  }

  const timeBonusSec = (!outcome.foul && outcome.type === 'continue' && app.shotTelemetry.pocketedBalls.length > 0)
    ? (shooterCueStats.potTimeBonusSec || 0)
    : 0;
  resetTurnClock(timeBonusSec);
  if (timeBonusSec > 0 && app.matchState.rackWinner === null) {
    app.matchState.lastBanner = `${app.matchState.lastBanner} (+${timeBonusSec}s ${shooterCueStats.ability.name})`;
  }
  syncAllUI();

  if (app.matchState.rackWinner !== null) {
    showResultModal();
  } else {
    maybeTriggerBotTurn();
  }
}

function autoPointCueAtLegalTarget() {
  const cue = getBall(app.balls, 0);
  if (!cue || cue.pocketed) return;
  let bestDist = Infinity;
  let bestAngle = app.aimAngle;
  for (const b of app.balls) {
    if (b.pocketed || b.id === 0) continue;
    if (!isLegalFirstHit(app.matchState, app.balls, b.id)) continue;
    const d = Math.hypot(b.x - cue.x, b.y - cue.y);
    if (d < bestDist) {
      bestDist = d;
      bestAngle = Math.atan2(b.y - cue.y, b.x - cue.x);
    }
  }
  app.aimAngle = bestAngle;
  app.remoteAimTarget = bestAngle;
}

function resetTurnClock(bonusSec = 0) {
  app.turnRevision += 1;
  poolControls.cancelAllGestures();
  const baseDur = getCueStatParams(getActiveCueId()).turnDuration;
  const dur = baseDur + Math.max(0, Number(bonusSec) || 0);
  app.turnDuration = dur;
  app.turnRemaining = dur;
  app.turnDeadlineMs = performance.now() + dur * 1000;
  app.lastTickSecond = dur;
}

function handleTurnTimeout() {
  if (app.isSimulating || (app.cueThrustAnim.active && !app.cueThrustAnim.impactFired) || app.matchState.rackWinner !== null) return;
  if (app.matchState.gameType === 'practice') return;

  // In online mode, only the active turn owner broadcasts timeout so states stay consistent
  if (app.playMode === 'online' && app.matchState.currentTurn !== app.mySeat) return;

  clearBotTimer();
  audio.playFoul();
  const res = applyTurnTimeoutFoul(app.matchState, app.turnDuration);
  canonicalizeBalls(app.balls);

  if (app.playMode === 'online') {
    online.sendPostShotState(serializeBalls(app.balls), app.matchState);
  }

  resetTurnClock();
  syncAllUI();
  if (app.matchState.rackWinner !== null || res.type === 'rack_win') {
    if (app.matchState.rackWinner !== null) audio.playWin();
    showResultModal();
  } else {
    maybeTriggerBotTurn();
  }
}

// =========================================================================
// BOT AI TURN
// =========================================================================
function clearBotTimer() {
  if (app.botTimerId) {
    clearTimeout(app.botTimerId);
    app.botTimerId = null;
  }
  app.botAnimating = false;
}

function maybeTriggerBotTurn() {
  clearBotTimer();
  if (app.playMode !== 'bot') return;
  if (app.matchState.currentTurn !== 1 || app.matchState.rackWinner !== null) return;

  if (app.matchState.pendingPushOutDecision) {
    app.botTimerId = setTimeout(() => {
      applyPushOutDecision(app.matchState, Math.random() < 0.65);
      resetTurnClock();
      syncAllUI();
      maybeTriggerBotTurn();
    }, 900);
    return;
  }

  const botCueStats = getCueStatParams(getActiveCueId());
  const botProfile = BOT_PROFILES[prefs.botDifficulty] || BOT_PROFILES.medium;
  if (app.botRackHot === null) {
    app.botRackHot = Math.random() < (botProfile.runoutFocusRate ?? 0);
  }
  const move = chooseBotMove(app.matchState, app.balls, prefs.botDifficulty, botCueStats, {
    rackHotRunout: app.botRackHot,
  });
  app.botAnimating = true;

  // Step 1: place cue ball if needed (validating against kitchenOnly)
  app.botTimerId = setTimeout(() => {
    if (move.placePos) {
      const cue = getBall(app.balls, 0);
      if (cue) {
        const safePos = clampCueBallToArea(move.placePos.x, move.placePos.y, app.matchState.kitchenOnly);
        cue.x = safePos.x;
        cue.y = safePos.y;
      }
    }
    if (needsCallPocket(app.matchState, app.balls)) {
      app.matchState.calledPocket = move.calledPocket ?? 0;
    }

    app.aimTargetAngle = null;
  app.remoteAimTarget = 0;
  // Smoothly sweep aim angle & pull power cue before shooting
  // (bot animation clears quick-tap target)
    const startAngle = app.aimAngle;
    let diff = move.angle - startAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    const animStart = performance.now();
    const sweepMs = 750;
    const pullMs = 450;

    const stepBotAnim = () => {
      if (app.playMode !== 'bot' || app.matchState.currentTurn !== 1 || app.screen !== 'game') return;
      const elapsed = performance.now() - animStart;
      if (elapsed < sweepMs) {
        const t = 1 - Math.pow(1 - elapsed / sweepMs, 3);
        app.aimAngle = startAngle + diff * t;
        requestAnimationFrame(stepBotAnim);
      } else if (elapsed < sweepMs + pullMs) {
        app.aimAngle = move.angle;
        const pt = (elapsed - sweepMs) / pullMs;
        app.power = move.power * pt;
        app.isDraggingPower = true;
        updatePowerGaugeUI();
        requestAnimationFrame(stepBotAnim);
      } else {
        app.botAnimating = false;
        app.aimAngle = move.angle;
        executeShot(move.angle, move.power, move.tipX, move.tipY, false);
      }
    };
    requestAnimationFrame(stepBotAnim);
  }, 550);
}

// =========================================================================
// MAIN ANIMATION & PHYSICS LOOP (60-120 FPS)
// =========================================================================
function snapshotPrevBalls(src, dst) {
  if (dst.length !== src.length) {
    dst.length = 0;
    for (let i = 0; i < src.length; i++) dst.push({ ...src[i] });
    return;
  }
  for (let i = 0; i < src.length; i++) {
    const s = src[i];
    const d = dst[i];
    d.id = s.id;
    d.x = s.x;
    d.y = s.y;
    d.qw = s.qw;
    d.qx = s.qx;
    d.qy = s.qy;
    d.qz = s.qz;
    d.pocketed = s.pocketed;
  }
}

function mainLoop(nowMs) {
  requestAnimationFrame(mainLoop);
  const rawDt = Math.min(0.034, Math.max(0.001, (nowMs - app.lastFrameTime) / 1000));
  app.lastFrameTime = nowMs;

  if (app.screen !== 'game') return;

  renderer.updateEffects(rawDt);

  // Smooth cue gauge pullback easing so drag movement feels silky on mobile & desktop
  const targetPull = app.isDraggingPower ? app.power * 96 : 0;
  app.cueVisualPullback += (targetPull - app.cueVisualPullback) * Math.min(1, rawDt * 30);

  // Advance pocket drop fade animations
  for (let i = 0; i < app.balls.length; i++) {
    const b = app.balls[i];
    if (b.pocketed && b.dropAnim > 0 && b.dropAnim < 1) {
      b.dropAnim = Math.min(1, b.dropAnim + rawDt * 5.2);
    }
  }

  // Smoothly interpolate opponent cue angle in online mode when stationary
  if (app.playMode === 'online' && !app.isSimulating && !app.cueThrustAnim.active && app.matchState.currentTurn !== app.mySeat) {
    let diff = app.remoteAimTarget - app.aimAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    app.aimAngle += diff * Math.min(1, rawDt * 18);
  } else if (app.aimTargetAngle !== null && !app.isSimulating && !app.cueThrustAnim.active) {
    // Smoothly ease local quick-tap aim target without affecting drag latency
    let diff = app.aimTargetAngle - app.aimAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    if (Math.abs(diff) < 0.002) {
      app.aimAngle = app.aimTargetAngle;
      app.aimTargetAngle = null;
    } else {
      app.aimAngle += diff * Math.min(1, rawDt * 24);
    }
  }

  // Snappy 130ms cue strike (0..45ms impact thrust + 45..130ms smooth follow-through)
  if (app.cueThrustAnim.active) {
    const elapsed = nowMs - app.cueThrustAnim.startMs;
    const totalDur = 130;
    const hitProgress = 0.35;
    if (elapsed >= totalDur) {
      app.cueThrustAnim.progress = 1;
      if (!app.cueThrustAnim.impactFired) launchCueImpactFromThrust();
      app.cueThrustAnim.active = false;
    } else {
      app.cueThrustAnim.progress = elapsed / totalDur;
      if (app.cueThrustAnim.progress >= hitProgress && !app.cueThrustAnim.impactFired) {
        launchCueImpactFromThrust();
      }
    }
  }

  // Run deterministic physics steps with read-only frame interpolation
  if (app.isSimulating) {
    app.turnDeadlineMs = nowMs + app.turnRemaining * 1000;
    app.accumulator += rawDt;
    let steps = 0;
    while (app.accumulator >= PHYSICS_DT && steps < 5) {
      snapshotPrevBalls(app.balls, app.prevBalls);
      stepPhysics(app.balls, app.shotTelemetry, PHYSICS_DT);
      app.accumulator -= PHYSICS_DT;
      steps++;

      // Drain audio, tray & impact ring events generated during this substep
      if (app.shotTelemetry.events.length > 0) {
        for (const evt of app.shotTelemetry.events) {
          if (evt.type === 'ball') {
            audio.playBallHit(evt.speed);
            if (evt.speed > 340) {
              const ba = getBall(app.balls, evt.aId);
              const bb = getBall(app.balls, evt.bId);
              if (ba && bb) {
                renderer.spawnImpactRing((ba.x + bb.x) * 0.5, (ba.y + bb.y) * 0.5, evt.speed / 950, '#fef08a');
              }
            }
          } else if (evt.type === 'rail') {
            audio.playRailHit(evt.speed);
          } else if (evt.type === 'pocket') {
            audio.playPocketDrop();
            if (evt.ballId > 0) {
              renderer.notifyBallPocketedToTray(evt.ballId);
              if (!app.matchState.pocketHistory.includes(evt.ballId)) {
                app.matchState.pocketHistory.push(evt.ballId);
              }
            }
          }
        }
        app.shotTelemetry.events.length = 0;
      }

      if (!areBallsMoving(app.balls)) {
        finishShotSimulation();
        break;
      }
    }
    if (app.isSimulating && app.accumulator > PHYSICS_DT) {
      app.accumulator = PHYSICS_DT * 0.999;
    }
  } else if (!(app.cueThrustAnim.active && !app.cueThrustAnim.impactFired) && app.matchState.rackWinner === null && app.matchState.gameType !== 'practice') {
    // Wall-clock deadline turn countdown (independent of render FPS)
    app.turnRemaining = Math.max(0, (app.turnDeadlineMs - nowMs) / 1000);
    updateTurnTimerVisuals();

    const secCeil = Math.ceil(app.turnRemaining);
    if (secCeil <= 5 && secCeil > 0 && secCeil !== app.lastTickSecond) {
      app.lastTickSecond = secCeil;
      audio.playTick(secCeil <= 2);
    }
    if (app.turnRemaining <= 0) {
      handleTurnTimeout();
    }
  } else {
    app.turnDeadlineMs = nowMs + app.turnRemaining * 1000;
  }

  const isBotTurn = app.playMode === 'bot' && app.matchState.currentTurn === 1;
  const isRemoteTurn = app.playMode === 'online' && app.matchState.currentTurn !== app.mySeat;
  const showCue = !app.isSimulating && app.matchState.rackWinner === null && !app.matchState.pendingPushOutDecision;
  const activeCueId = getActiveCueId();
  const activeCueStats = getCueStatParams(activeCueId);
  const aimPreview = (!app.isSimulating && prefs.showGuidelines)
    ? computeAimPreview(
      app.balls,
      app.aimAngle,
      (ballId) => isLegalFirstHit(app.matchState, app.balls, ballId),
      activeCueStats,
      app.tipX,
      app.tipY
    )
    : null;

  renderer.render({
    balls: app.balls,
    prevBalls: app.prevBalls,
    renderAlpha: app.isSimulating ? Math.max(0, Math.min(1, app.accumulator / PHYSICS_DT)) : 1,
    matchState: app.matchState,
    aimAngle: app.aimAngle,
    power: app.power,
    cuePullback: app.cueVisualPullback,
    isDraggingPower: app.isDraggingPower,
    aimPreview,
    showGuidelines: prefs.showGuidelines,
    cueSkinId: activeCueId,
    canInteract: canLocalUserInteract() && !isBotTurn && !isRemoteTurn,
    showCue,
    ballInHandHover: app.ballInHandHover,
    isPlacingCueBall: app.isPlacingCueBall,
    needsCallPocket: needsCallPocket(app.matchState, app.balls),
    pocketHistory: app.matchState.pocketHistory,
    nowMs,
    isMoving: app.isSimulating,
    cueThrustAnim: app.cueThrustAnim,
  });
}

// =========================================================================
// UI SYNCHRONIZATION
// =========================================================================
function syncAllUI() {
  const ms = app.matchState;
  el.p1Name.textContent = app.players[0].name;
  el.p2Name.textContent = ms.gameType === 'practice' ? 'Tự Luyện' : app.players[1].name;
  renderAvatarContent(el.p1Avatar, app.players[0].avatar);
  renderAvatarContent(el.p2Avatar, ms.gameType === 'practice' ? 'cyber' : app.players[1].avatar);

  el.hudScoreText.textContent = ms.gameType === 'practice'
    ? `${ms.pocketHistory.length} BI`
    : `${ms.scores[0]} - ${ms.scores[1]}`;

  el.hudModeLabel.textContent = ms.gameType === '9ball'
    ? (ms.bestOf > 1 ? `9-BALL • BO${ms.bestOf}` : '9-BALL')
    : (ms.gameType === 'practice' ? 'TỰ LUYỆN' : (ms.bestOf > 1 ? `8-BALL • BO${ms.bestOf}` : '8-BALL'));

  renderBallSlots(el.p1Slots, 0);
  renderBallSlots(el.p2Slots, 1);

  el.p1Frame.classList.toggle('active-turn', ms.currentTurn === 0 && ms.rackWinner === null);
  el.p2Frame.classList.toggle('active-turn', ms.currentTurn === 1 && ms.rackWinner === null && ms.gameType !== 'practice');
  updateTurnTimerVisuals();

  setStatusBanner(ms.lastBanner, ms.lastEventType);
  updatePowerGaugeUI();
  updateSpinUI();
  syncInteractiveStates();
  syncPushOutBar();

  const isPractice = ms.gameType === 'practice';
  if (el.btnSwitch8Ball) {
    el.btnSwitch8Ball.classList.toggle('active', ms.gameType === '8ball');
    el.btnSwitch8Ball.disabled = isPractice;
  }
  if (el.btnSwitch9Ball) {
    el.btnSwitch9Ball.classList.toggle('active', ms.gameType === '9ball');
    el.btnSwitch9Ball.disabled = isPractice;
  }
}

function applyModeSwitch(nextGameType, seed, sourceLabel = '') {
  const gt = nextGameType === '9ball' ? '9ball' : '8ball';
  if (app.playMode === 'online' && app.immutableOnlineConfig) {
    app.immutableOnlineConfig = { ...app.immutableOnlineConfig, gameType: gt };
  }
  prefs.gameType = gt;
  savePrefs(prefs);
  startNewMatch({
    playMode: app.playMode,
    mySeat: app.mySeat,
    players: app.players,
    playerCues: app.playerCues,
    gameType: gt,
    callPocketMode: app.matchState.callPocketMode,
    bestOf: app.matchState.bestOf,
    pushOutEnabled: app.matchState.pushOutEnabled,
    threeFoulEnabled: app.matchState.threeFoulEnabled,
    seed: seed || ((Date.now() ^ (Math.random() * 1e9)) >>> 0),
  });
  const modeLabel = gt === '9ball' ? '9 Bi' : '8 Bi';
  const msg = sourceLabel
    ? `${sourceLabel} đã chuyển sang thể thức ${modeLabel}`
    : `Đã chuyển sang thể thức ${modeLabel}`;
  setStatusBanner(msg, 'good');
  syncLobbyPrefsUI();
}

function requestModeSwitch(nextGameType) {
  if (app.matchState.gameType === 'practice') return;
  const gt = nextGameType === '9ball' ? '9ball' : '8ball';
  el.menuModal.classList.add('hidden');
  el.resultModal.classList.add('hidden');
  const seed = (Date.now() ^ (Math.random() * 1e9)) >>> 0;
  if (app.playMode === 'online') {
    online.sendModeSwitch({ gameType: gt, seed });
  }
  applyModeSwitch(gt, seed, app.playMode === 'online' ? 'Đã gửi yêu cầu' : '');
}

function renderBallSlots(container, playerIdx) {
  const ms = app.matchState;
  container.innerHTML = '';

  if (ms.gameType === 'practice') {
    // Show 7 empty minimal slots on P2 side or remaining summary
    for (let i = 0; i < 7; i++) {
      const slot = document.createElement('div');
      slot.className = 'ball-slot';
      container.appendChild(slot);
    }
    return;
  }

  if (ms.gameType === '9ball') {
    const remaining = getRemainingObjectBallIds(app.balls);
    const lowest = remaining[0] ?? null;
    const showList = ms.currentTurn === playerIdx ? remaining : [];
    const slotCount = showList.length > 7 ? showList.length : 7;
    for (let i = 0; i < slotCount; i++) {
      const slot = document.createElement('div');
      slot.className = slotCount > 7 ? 'ball-slot compact-9' : 'ball-slot';
      if (i < showList.length) {
        const id = showList[i];
        fillBallSlotNode(slot, id, id === lowest);
      }
      container.appendChild(slot);
    }
    return;
  }

  // 8-Ball: 7 slots per player
  const group = ms.groups[playerIdx];
  let displayIds = [];
  if (group) {
    const rem = getRemainingBallsByGroup(app.balls, group);
    displayIds = rem.length > 0 ? rem : (isPlayerOnEightBall(ms, app.balls, playerIdx) ? [8] : []);
  }
  for (let i = 0; i < 7; i++) {
    const slot = document.createElement('div');
    slot.className = 'ball-slot';
    if (i < displayIds.length) {
      fillBallSlotNode(slot, displayIds[i], displayIds[i] === 8);
    }
    container.appendChild(slot);
  }
}

function fillBallSlotNode(slot, ballId, highlight) {
  const info = BALL_COLORS[ballId] || BALL_COLORS[1];
  slot.classList.add('filled');
  if (highlight) slot.classList.add('target-highlight');
  if (info.stripe) {
    slot.style.background = `linear-gradient(180deg, #f8fafc 22%, ${info.base} 22%, ${info.base} 78%, #f8fafc 78%)`;
  } else {
    slot.style.background = info.base;
  }
  const dot = document.createElement('span');
  dot.className = 'ball-slot-dot';
  dot.textContent = String(ballId);
  slot.appendChild(dot);
}

function updateTurnTimerVisuals() {
  const pct = Math.max(0, Math.min(100, (app.turnRemaining / app.turnDuration) * 100));
  const color = app.turnRemaining <= 5 ? '#ef4444' : (app.turnRemaining <= 12 ? '#eab308' : '#22c55e');
  const turnIdx = app.matchState.currentTurn;
  if (
    Math.abs(pct - app.lastRenderedTimerPct) < 0.45
    && color === app.lastRenderedTimerColor
    && turnIdx === app.lastRenderedTurnIdx
  ) {
    return;
  }
  app.lastRenderedTimerPct = pct;
  app.lastRenderedTimerColor = color;
  app.lastRenderedTurnIdx = turnIdx;
  const activeFrame = turnIdx === 0 ? el.p1Frame : el.p2Frame;
  const idleFrame = turnIdx === 0 ? el.p2Frame : el.p1Frame;
  activeFrame.style.setProperty('--timer-pct', `${pct.toFixed(1)}%`);
  activeFrame.style.setProperty('--timer-color', color);
  idleFrame.style.setProperty('--timer-pct', '0%');
}

function updatePowerGaugeUI() {
  const pct = Math.round(app.power * 100);
  el.powerFill.style.height = `${pct}%`;

  const track = el.powerSlider.querySelector('.power-track');
  if (track) {
    const maxOffset = Math.max(20, track.clientHeight - el.powerCueKnob.clientHeight - 8);
    el.powerCueKnob.style.top = `${4 + app.power * maxOffset}px`;
  }

  if (app.isDraggingPower) {
    el.powerPctLabel.textContent = app.power < 0.06 ? 'Hủy' : `${pct}%`;
    el.powerPctLabel.style.color = app.power < 0.06 ? '#f87171' : (app.power > 0.78 ? '#f59e0b' : '#d4a853');
    el.powerSlider.classList.toggle('power-hot', app.power > 0.78);
  } else {
    el.powerPctLabel.textContent = 'Lực';
    el.powerPctLabel.style.color = '#d4a853';
    el.powerSlider.classList.remove('power-hot');
  }
}

function updateSpinUI() {
  const maxOff = getCueStatParams(getActiveCueId()).maxTipOffset;
  const leftPct = 50 + app.tipX * 44;
  const topPct = 50 - app.tipY * 44;
  el.hudSpinDot.style.left = `${leftPct}%`;
  el.hudSpinDot.style.top = `${topPct}%`;
  el.spinPadDot.style.left = `${leftPct}%`;
  el.spinPadDot.style.top = `${topPct}%`;
  if (el.spinSafeRing) {
    el.spinSafeRing.style.inset = `${(50 - maxOff * 44).toFixed(1)}%`;
  }

  const mag = Math.hypot(app.tipX, app.tipY);
  if (mag < 0.08) {
    el.spinLabelText.textContent = 'Đánh Tâm Bi (Stun)';
  } else {
    const v = app.tipY > 0.15 ? 'Cu-lê (Đẩy tới)' : (app.tipY < -0.15 ? 'Trô (Kéo lùi)' : '');
    const h = app.tipX > 0.15 ? 'Ép Phải' : (app.tipX < -0.15 ? 'Ép Trái' : '');
    el.spinLabelText.textContent = [v, h].filter(Boolean).join(' + ') || 'Xoáy Nhẹ';
  }
}

function syncInteractiveStates() {
  const active = canLocalUserInteract();
  el.powerSlider.classList.toggle('disabled', !active);
  el.fineWheel.classList.toggle('disabled', !active);
}

function syncPushOutBar() {
  const ms = app.matchState;
  const isMyTurn = app.playMode !== 'online' || ms.currentTurn === app.mySeat;
  const isBotTurn = app.playMode === 'bot' && ms.currentTurn === 1;

  if (ms.canOfferPushOut && isMyTurn && !isBotTurn && !app.isSimulating) {
    el.pushoutBar.classList.remove('hidden');
    el.btnDoPushout.classList.remove('hidden');
    el.btnPushoutTake.classList.add('hidden');
    el.btnPushoutPass.classList.add('hidden');
  } else if (ms.pendingPushOutDecision && isMyTurn && !isBotTurn && !app.isSimulating) {
    el.pushoutBar.classList.remove('hidden');
    el.btnDoPushout.classList.add('hidden');
    el.btnPushoutTake.classList.remove('hidden');
    el.btnPushoutPass.classList.remove('hidden');
  } else {
    el.pushoutBar.classList.add('hidden');
  }
}

function setStatusBanner(text, kind = 'info') {
  el.statusBanner.textContent = text;
  el.statusBanner.classList.remove('foul', 'good', 'faded');
  if (kind === 'foul') el.statusBanner.classList.add('foul');
  else if (kind === 'good') el.statusBanner.classList.add('good');

  if (app.bannerTimer) clearTimeout(app.bannerTimer);
  const stayMs = kind === 'foul' ? 4200 : 3200;
  app.bannerTimer = setTimeout(() => {
    el.statusBanner.classList.add('faded');
  }, stayMs);
}

function showChatBubble(seat, text) {
  const node = seat === 0 ? el.p1Chat : el.p2Chat;
  node.textContent = text;
  node.classList.remove('hidden');
  if (app.chatTimers[seat]) clearTimeout(app.chatTimers[seat]);
  app.chatTimers[seat] = setTimeout(() => {
    node.classList.add('hidden');
  }, 3200);
}

function showResultModal() {
  const ms = app.matchState;
  const winnerIdx = ms.rackWinner;
  const winnerName = app.players[winnerIdx]?.name || `Người Chơi ${winnerIdx + 1}`;
  const isMatchOver = ms.matchWinner !== null;
  app.pendingNextGameType = ms.gameType === 'practice' ? null : ms.gameType;

  el.resultIcon.innerHTML = isMatchOver ? SVG_TROPHY : SVG_RACK;
  el.resultTitle.textContent = isMatchOver
    ? `${winnerName} vô địch`
    : `${winnerName} thắng ván ${ms.rackNumber}`;
  el.resultDesc.textContent = ms.lastBanner;
  el.resultScorePill.textContent = `${app.players[0].name} ${ms.scores[0]} - ${ms.scores[1]} ${app.players[1].name}`;

  if (el.btnResult8Ball) {
    el.btnResult8Ball.classList.toggle('active', app.pendingNextGameType === '8ball');
    el.btnResult8Ball.classList.toggle('hidden', ms.gameType === 'practice');
  }
  if (el.btnResult9Ball) {
    el.btnResult9Ball.classList.toggle('active', app.pendingNextGameType === '9ball');
    el.btnResult9Ball.classList.toggle('hidden', ms.gameType === 'practice');
  }

  el.btnNextRack.textContent = isMatchOver ? 'Chơi trận mới' : 'Ván tiếp theo';
  el.resultRematchStatus.classList.add('hidden');
  el.resultModal.classList.remove('hidden');
}

// =========================================================================
// ONLINE MODAL HELPERS
// =========================================================================
function showOnlineError(msg) {
  el.onlineErrorBox.textContent = msg;
  el.onlineErrorBox.classList.remove('hidden');
}
function hideOnlineError() {
  el.onlineErrorBox.classList.add('hidden');
}

function renderPublicRooms(rooms) {
  el.publicRoomsList.innerHTML = '';
  if (!rooms || rooms.length === 0) {
    const empty = document.createElement('div');
    empty.style.cssText = 'font-size:12px; color:#94a3b8; text-align:center; padding:8px;';
    empty.textContent = 'Chưa có phòng nào đang mở — bấm "Mở Phòng" để tự hiện cho đối thủ vào luôn không cần mã!';
    el.publicRoomsList.appendChild(empty);
    return;
  }

  for (const r of rooms) {
    const code = sanitizeRoomCode(r.code || '');
    const modeTag = r.gameType === '9ball' ? '9 Bi' : '8 Bi';
    const boTag = `BO${r.bestOf || 1}`;
    const full = (r.playerCount || 1) >= 2;
    const isMine = online.roomCode === code;
    const safeHostName = String(r.hostName || 'Chủ phòng').slice(0, 20);

    const row = document.createElement('div');
    row.className = 'room-row';

    const leftCol = document.createElement('div');
    leftCol.style.minWidth = '0';

    const titleLine = document.createElement('div');
    titleLine.className = 'room-row-title';
    titleLine.textContent = `${safeHostName} `;

    const codeSpan = document.createElement('span');
    codeSpan.className = 'room-row-code';
    codeSpan.textContent = `[${code}]`;
    titleLine.appendChild(codeSpan);

    const subLine = document.createElement('div');
    subLine.className = 'room-row-meta';
    subLine.textContent = `${modeTag} • ${boTag} • ${r.playerCount || 1}/2 người`;

    leftCol.appendChild(titleLine);
    leftCol.appendChild(subLine);

    const joinBtn = document.createElement('button');
    joinBtn.className = `btn ${full || isMine ? 'btn-ghost' : 'btn-green'} room-join-btn`;
    if (full || isMine) joinBtn.disabled = true;
    joinBtn.textContent = isMine ? 'Phòng của bạn' : (full ? 'Đã đủ' : 'Vào luôn');
    if (!isMine && !full) {
      joinBtn.addEventListener('click', () => handleJoinRoom(code));
    }

    row.appendChild(leftCol);
    row.appendChild(joinBtn);
    el.publicRoomsList.appendChild(row);
  }
}

function getEffectiveOnlineName() {
  const raw = el.inputOnlineName?.value?.trim() || el.inputPlayerName?.value?.trim() || prefs.playerName || '';
  const clean = raw.slice(0, 16) || 'Cơ Thủ';
  prefs.playerName = clean;
  if (el.inputPlayerName) el.inputPlayerName.value = clean;
  if (el.inputOnlineName) el.inputOnlineName.value = clean;
  savePrefs(prefs);
  return clean;
}

async function openOnlineModal() {
  el.onlineModal.classList.remove('hidden');
  hideOnlineError();
  if (el.inputOnlineName) {
    el.inputOnlineName.value = prefs.playerName;
  }
  if (!el.inputHostCode.value) {
    el.inputHostCode.value = generateRandomRoomCode();
  }
  if (online.isReady()) {
    el.onlineStatusPill.textContent = 'Sẵn sàng kết nối • Đặt tên rồi Mở Phòng hoặc chọn phòng bên dưới.';
    online.subscribePublicRooms(renderPublicRooms);
    online.refreshPublicRooms(renderPublicRooms).catch(() => {});
  } else {
    el.onlineStatusPill.textContent = 'Chưa kết nối được máy chủ Online (kiểm tra mạng).';
  }
}

async function handleCreateRoom() {
  hideOnlineError();
  try {
    const activeName = getEffectiveOnlineName();
    const code = sanitizeRoomCode(el.inputHostCode.value || generateRandomRoomCode());
    el.inputHostCode.value = code;
    el.inputJoinCode.value = code;
    el.onlineStatusPill.textContent = `Đang mở phòng [${code}]...`;
    const res = await online.createRoom({
      roomCode: code,
      playerName: activeName,
      playerAvatar: AVATAR_LIST[prefs.avatarIdx].id,
      cueSkinId: prefs.cueSkinId,
      gameType: prefs.gameType,
      callPocketMode: prefs.callPocketMode,
      bestOf: prefs.bestOf,
      pushOutEnabled: prefs.pushOutEnabled,
      threeFoulEnabled: prefs.threeFoulEnabled,
      seed: (Date.now() ^ (Math.random() * 1e9)) >>> 0,
    });
    const transport = typeof res === 'object' ? res.transport : 'firebase';
    el.hostWaitBox.classList.remove('hidden');
    el.onlineStatusPill.textContent = transport === 'peerjs'
      ? `Đã mở phòng P2P [${code}] (${activeName}) — đã hiện ở danh sách chờ.`
      : `Đã mở phòng [${code}] (${activeName}) — đối thủ có thể bấm Vào Luôn.`;
    online.refreshPublicRooms(renderPublicRooms).catch(() => {});
  } catch (err) {
    el.onlineStatusPill.textContent = 'Không tạo được phòng.';
    showOnlineError(err?.message || 'Lỗi tạo phòng');
  }
}

async function handleJoinRoom(customCode = null) {
  hideOnlineError();
  try {
    const activeName = getEffectiveOnlineName();
    const code = sanitizeRoomCode(customCode || el.inputJoinCode.value || el.inputHostCode.value);
    el.inputJoinCode.value = code;
    el.onlineStatusPill.textContent = `[${activeName}] đang vào phòng [${code}]...`;
    await online.joinRoom({
      roomCode: code,
      playerName: activeName,
      playerAvatar: AVATAR_LIST[prefs.avatarIdx].id,
      cueSkinId: prefs.cueSkinId,
    });
  } catch (err) {
    el.onlineStatusPill.textContent = 'Sẵn sàng chơi Online';
    showOnlineError(err?.message || 'Không vào được phòng');
  }
}

// =========================================================================
// INITIALIZATION & EVENT BINDINGS
// =========================================================================
function populateThemesAndCues() {
  const buildSwatches = (container) => {
    if (!container) return;
    container.innerHTML = '';
    for (const t of Object.values(TABLE_THEMES)) {
      const btn = document.createElement('button');
      btn.className = `swatch-btn ${t.id === prefs.themeId ? 'active' : ''}`;
      btn.style.background = t.feltCenter;
      btn.title = t.name;
      btn.addEventListener('click', () => {
        prefs.themeId = t.id;
        savePrefs(prefs);
        renderer.setTheme(t.id);
        syncThemesAndCues();
      });
      container.appendChild(btn);
    }
  };

  buildSwatches(el.lobbyThemeSwatches);
  buildSwatches(el.menuThemeSwatches);
  renderCueGallery();
}

function syncThemesAndCues() {
  [el.lobbyThemeSwatches, el.menuThemeSwatches].forEach((wrap) => {
    if (!wrap) return;
    const btns = wrap.querySelectorAll('.swatch-btn');
    const keys = Object.keys(TABLE_THEMES);
    btns.forEach((b, idx) => b.classList.toggle('active', keys[idx] === prefs.themeId));
  });
  const skin = CUE_SKINS[resolveCueSkinId(prefs.cueSkinId)] || CUE_SKINS.classicMaple;
  const p = getCueStatParams(skin.id);
  const svg = cuePreviewSvg(skin);
  if (el.lobbyCuePreview) el.lobbyCuePreview.innerHTML = svg;
  if (el.menuCuePreview) el.menuCuePreview.innerHTML = svg;
  if (el.lobbyCueName) el.lobbyCueName.textContent = skin.name;
  if (el.lobbyCueMiniStats) {
    el.lobbyCueMiniStats.textContent = `Lực ${p.stats.force} • Ngắm ${p.stats.aim} • Xoáy ${p.stats.spin} • ${p.turnDuration}s`;
  }
  const abilitySummary = `${p.ability.name}: ${p.ability.desc}`;
  if (el.lobbyCueAbility) el.lobbyCueAbility.textContent = p.ability.tag + ' — ' + p.ability.name;
  if (el.menuCueAbility) el.menuCueAbility.textContent = abilitySummary;
}

function applySelectedCue(cueId) {
  const skin = CUE_SKINS[cueId];
  if (!skin) return;
  if (skin.secret && !prefs.unlockedSecretCue) return;

  prefs.cueSkinId = skin.id;
  savePrefs(prefs);

  if (app.playMode === 'online') {
    app.playerCues[app.mySeat] = skin.id;
  } else if (app.playMode === 'bot') {
    app.playerCues[0] = skin.id;
  } else {
    app.playerCues = [skin.id, skin.id];
  }

  // Lock active turn's duration once started (prevents mid-turn clock refill exploit); new cue time applies next turn!
  const params = getCueStatParams(skin.id);
  if (app.screen === 'game') {
    const clamped = clampTipOffset(app.tipX, app.tipY, params.maxTipOffset);
    app.tipX = clamped.tipX;
    app.tipY = clamped.tipY;
    updateSpinUI();
    broadcastOnlineAim();
  } else {
    app.turnDuration = params.turnDuration;
    app.turnRemaining = params.turnDuration;
    app.lastTickSecond = params.turnDuration;
  }

  syncThemesAndCues();
  renderCueGallery();
}

function renderCueGallery() {
  if (!el.cueGalleryList) return;
  el.cueGalleryList.innerHTML = '';

  const buildSegs = (val, cls) => {
    let html = '<div class="stat-segs">';
    for (let i = 1; i <= 10; i++) {
      html += `<span class="stat-seg ${i <= val ? `on ${cls}` : ''} ${i <= val && val === 10 ? 'stat-max' : ''}"></span>`;
    }
    html += '</div>';
    return html;
  };

  if (el.cueFilterTabs) {
    el.cueFilterTabs.querySelectorAll('[data-cue-cat]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.cueCat === app.cueCategoryFilter);
    });
  }

  for (const skin of Object.values(CUE_SKINS)) {
    if (app.cueCategoryFilter !== 'all' && skin.category !== app.cueCategoryFilter) {
      if (!(app.cueCategoryFilter === 'special' && skin.secret)) continue;
    }
    const locked = Boolean(skin.secret && !prefs.unlockedSecretCue);
    const equipped = !locked && prefs.cueSkinId === skin.id;
    const params = getCueStatParams(skin.id);
    const ab = params.ability;

    const card = document.createElement('div');
    card.className = `cue-card ${equipped ? 'equipped' : ''} ${skin.secret ? 'secret-card' : ''}`;
    card.dataset.cueId = skin.id;

    card.innerHTML = `
      <div class="cue-card-head">
        <span style="font-size:13px; font-weight:700; color:${skin.secret ? '#fde047' : '#f1f5f9'};">${skin.name}</span>
        <span class="cue-rarity-pill ${skin.secret ? 'secret' : ''}" style="border-color:${skin.fxColor || '#38bdf8'}55; color:${skin.secret ? '#fde047' : (skin.fxColor || '#bae6fd')};">${locked ? 'Bí mật' : ab.tag}</span>
      </div>
      <div class="cue-preview-bar">${cuePreviewSvg(skin)}</div>
      <div class="cue-ability-box">
        <div class="cue-ability-title">${ab.name}</div>
        <div class="cue-ability-desc">${ab.desc}</div>
      </div>
      <div class="stat-row"><span>Lực</span>${buildSegs(skin.stats.force, 'force')}<span>${skin.stats.force}/10</span></div>
      <div class="stat-row"><span>Tia ngắm</span>${buildSegs(skin.stats.aim, 'aim')}<span>${skin.stats.aim}/10</span></div>
      <div class="stat-row"><span>Độ xoáy</span>${buildSegs(skin.stats.spin, 'spin')}<span>${skin.stats.spin}/10</span></div>
      <div class="stat-row"><span>Thời gian</span>${buildSegs(skin.stats.time, 'time')}<span>${params.turnDuration}s</span></div>
    `;

    const actionBtn = document.createElement('button');
    if (locked) {
      actionBtn.className = 'btn btn-ghost cue-action-btn';
      actionBtn.textContent = 'Nhập mật khẩu để mở';
      actionBtn.addEventListener('click', () => {
        el.inputCuePass?.focus();
        if (el.cuePassMsg) {
          el.cuePassMsg.classList.remove('hidden');
          el.cuePassMsg.style.color = '#d4a853';
          el.cuePassMsg.textContent = 'Nhập mật khẩu vào ô phía trên để mở khóa.';
        }
      });
    } else if (equipped) {
      actionBtn.className = 'btn btn-green cue-action-btn';
      actionBtn.textContent = 'Đang trang bị';
    } else {
      actionBtn.className = 'btn btn-blue cue-action-btn';
      actionBtn.textContent = 'Trang bị cơ này';
      actionBtn.addEventListener('click', () => {
        audio.init();
        audio.playUiClick();
        applySelectedCue(skin.id);
      });
    }

    card.appendChild(actionBtn);
    el.cueGalleryList.appendChild(card);
  }

  if (el.secretStatusTag) {
    el.secretStatusTag.textContent = prefs.unlockedSecretCue ? 'Đã mở khóa' : 'Chưa mở khóa';
    el.secretStatusTag.style.color = prefs.unlockedSecretCue ? '#4ade80' : '#d4a853';
  }
  if (el.secretInputRow) {
    el.secretInputRow.classList.toggle('hidden', prefs.unlockedSecretCue);
  }
}

function openCueModal() {
  if (el.cuePassMsg) el.cuePassMsg.classList.add('hidden');
  if (el.inputCuePass && !prefs.unlockedSecretCue) el.inputCuePass.value = '';
  renderCueGallery();
  el.cueModal?.classList.remove('hidden');
}

function tryUnlockSecretCue() {
  const raw = (el.inputCuePass?.value || '').trim().toLowerCase();
  if (raw === SECRET_CUE_PASSWORD) {
    prefs.unlockedSecretCue = true;
    savePrefs(prefs);
    audio.init();
    audio.playWin();
    applySelectedCue('bopbopSupreme');
    if (el.cuePassMsg) {
      el.cuePassMsg.classList.remove('hidden');
      el.cuePassMsg.style.color = '#4ade80';
      el.cuePassMsg.textContent = 'Đã mở khóa & trang bị Cơ Kỳ Lân BopBop (10/10 toàn chỉ số).';
    }
  } else {
    audio.init();
    audio.playFoul();
    if (el.cuePassMsg) {
      el.cuePassMsg.classList.remove('hidden');
      el.cuePassMsg.style.color = '#f87171';
      el.cuePassMsg.textContent = 'Sai mật khẩu. Cơ bí mật vẫn đang khóa.';
    }
  }
}

function syncLobbyPrefsUI() {
  renderAvatarContent(el.btnAvatarCycle, prefs.avatarIdx);
  el.inputPlayerName.value = prefs.playerName;
  if (el.lobbyCoinsText) el.lobbyCoinsText.textContent = String(prefs.coins);

  el.tab8Ball.classList.toggle('active', prefs.gameType === '8ball');
  el.tab9Ball.classList.toggle('active', prefs.gameType === '9ball');
  el.optCallPocketBox.classList.toggle('hidden', prefs.gameType === '9ball');
  el.opt9BallBox.classList.toggle('hidden', prefs.gameType !== '9ball');

  document.querySelectorAll('[data-bestof]').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.bestof) === prefs.bestOf);
  });
  document.querySelectorAll('[data-online-gametype]').forEach((b) => {
    b.classList.toggle('active', b.dataset.onlineGametype === prefs.gameType);
  });
  document.querySelectorAll('[data-online-bestof]').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.onlineBestof) === prefs.bestOf);
  });
  document.querySelectorAll('[data-callpocket]').forEach((b) => {
    b.classList.toggle('active', b.dataset.callpocket === prefs.callPocketMode);
  });
  document.querySelectorAll('[data-bot]').forEach((b) => {
    b.classList.toggle('active', b.dataset.bot === prefs.botDifficulty);
  });

  el.btnTogglePushout.textContent = `Push-Out: ${prefs.pushOutEnabled ? 'Bật' : 'Tắt'}`;
  el.btnTogglePushout.classList.toggle('active', prefs.pushOutEnabled);
  el.btnToggle3Foul.textContent = `3-Foul: ${prefs.threeFoulEnabled ? 'Bật' : 'Tắt'}`;
  el.btnToggle3Foul.classList.toggle('active', prefs.threeFoulEnabled);

  const sndSvg = prefs.muted ? SVG_SOUND_OFF : SVG_SOUND_ON;
  el.btnHudSound.innerHTML = `${sndSvg}<span>Âm thanh: ${prefs.muted ? 'Tắt' : 'Bật'}</span>`;
  el.btnHudSound.classList.toggle('active', !prefs.muted);
  if (el.btnLobbySound) {
    el.btnLobbySound.innerHTML = sndSvg;
    el.btnLobbySound.setAttribute('aria-pressed', String(!prefs.muted));
  }
  el.arenaStage.classList.toggle('power-right', prefs.powerSide === 'right');
  el.btnSwapPower.textContent = `Thanh Lực: ${prefs.powerSide === 'right' ? 'Phải' : 'Trái'}`;
  el.btnToggleGuide.textContent = `Tia Ngắm: ${prefs.showGuidelines ? 'Bật' : 'Tắt'}`;
  el.btnToggleGuide.classList.toggle('active', prefs.showGuidelines);
  if (el.inputOnlineName && document.activeElement !== el.inputOnlineName) {
    el.inputOnlineName.value = prefs.playerName;
  }
}

function populateQuickChat() {
  el.quickChatGrid.innerHTML = '';
  for (const msg of QUICK_CHATS) {
    const btn = document.createElement('button');
    btn.className = 'btn btn-ghost';
    btn.style.fontSize = '12px';
    btn.style.padding = '8px 6px';
    btn.textContent = msg;
    btn.addEventListener('click', () => {
      const seat = app.playMode === 'online' ? app.mySeat : app.matchState.currentTurn;
      showChatBubble(seat, msg);
      if (app.playMode === 'online') online.sendChat(msg);
      el.chatModal.classList.add('hidden');
      audio.playUiClick();
    });
    el.quickChatGrid.appendChild(btn);
  }
}

function resizeRenderer() {
  const wrap = el.canvas.parentElement;
  if (!wrap) return;
  renderer.resize(wrap.clientWidth, wrap.clientHeight);
}

function bindEvents() {
  window.addEventListener('resize', resizeRenderer);
  window.addEventListener('orientationchange', () => setTimeout(resizeRenderer, 120));

  el.btnAvatarCycle.addEventListener('click', () => {
    prefs.avatarIdx = (prefs.avatarIdx + 1) % AVATAR_LIST.length;
    savePrefs(prefs);
    syncLobbyPrefsUI();
    audio.playUiClick();
  });

  if (el.btnLobbySound) {
    el.btnLobbySound.addEventListener('click', () => {
      prefs.muted = !prefs.muted;
      audio.setMuted(prefs.muted);
      savePrefs(prefs);
      syncLobbyPrefsUI();
    });
  }

  const syncPlayerName = (rawValue, source) => {
    const cleaned = String(rawValue || '').trim().slice(0, 16) || 'Cơ Thủ';
    prefs.playerName = cleaned;
    if (source !== 'lobby' && el.inputPlayerName) el.inputPlayerName.value = rawValue;
    if (source !== 'online' && el.inputOnlineName) el.inputOnlineName.value = rawValue;
    savePrefs(prefs);
  };

  el.inputPlayerName.addEventListener('input', () => {
    syncPlayerName(el.inputPlayerName.value, 'lobby');
  });
  el.inputOnlineName?.addEventListener('input', () => {
    syncPlayerName(el.inputOnlineName.value, 'online');
  });

  document.querySelectorAll('[data-gametype]').forEach((btn) => {
    btn.addEventListener('click', () => {
      prefs.gameType = btn.dataset.gametype;
      savePrefs(prefs);
      syncLobbyPrefsUI();
      audio.playUiClick();
    });
  });

  document.querySelectorAll('[data-bestof]').forEach((btn) => {
    btn.addEventListener('click', () => {
      prefs.bestOf = Number(btn.dataset.bestof);
      savePrefs(prefs);
      syncLobbyPrefsUI();
      audio.playUiClick();
    });
  });

  document.querySelectorAll('[data-online-gametype]').forEach((btn) => {
    btn.addEventListener('click', () => {
      prefs.gameType = btn.dataset.onlineGametype === '9ball' ? '9ball' : '8ball';
      savePrefs(prefs);
      syncLobbyPrefsUI();
      audio.playUiClick();
    });
  });

  document.querySelectorAll('[data-online-bestof]').forEach((btn) => {
    btn.addEventListener('click', () => {
      prefs.bestOf = Number(btn.dataset.onlineBestof) || 1;
      savePrefs(prefs);
      syncLobbyPrefsUI();
      audio.playUiClick();
    });
  });

  el.cueFilterTabs?.querySelectorAll('[data-cue-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      app.cueCategoryFilter = btn.dataset.cueCat || 'all';
      renderCueGallery();
      audio.playUiClick();
    });
  });

  el.btnSwitch8Ball?.addEventListener('click', () => {
    if (app.matchState.gameType === '8ball') {
      el.menuModal.classList.add('hidden');
      return;
    }
    audio.playUiClick();
    requestModeSwitch('8ball');
  });

  el.btnSwitch9Ball?.addEventListener('click', () => {
    if (app.matchState.gameType === '9ball') {
      el.menuModal.classList.add('hidden');
      return;
    }
    audio.playUiClick();
    requestModeSwitch('9ball');
  });

  el.btnResult8Ball?.addEventListener('click', () => {
    app.pendingNextGameType = '8ball';
    el.btnResult8Ball.classList.add('active');
    el.btnResult9Ball?.classList.remove('active');
    audio.playUiClick();
  });

  el.btnResult9Ball?.addEventListener('click', () => {
    app.pendingNextGameType = '9ball';
    el.btnResult9Ball.classList.add('active');
    el.btnResult8Ball?.classList.remove('active');
    audio.playUiClick();
  });

  document.querySelectorAll('[data-callpocket]').forEach((btn) => {
    btn.addEventListener('click', () => {
      prefs.callPocketMode = btn.dataset.callpocket;
      savePrefs(prefs);
      syncLobbyPrefsUI();
      audio.playUiClick();
    });
  });

  document.querySelectorAll('[data-bot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      prefs.botDifficulty = btn.dataset.bot;
      savePrefs(prefs);
      syncLobbyPrefsUI();
      audio.playUiClick();
    });
  });

  el.btnTogglePushout.addEventListener('click', () => {
    prefs.pushOutEnabled = !prefs.pushOutEnabled;
    savePrefs(prefs);
    syncLobbyPrefsUI();
  });

  el.btnToggle3Foul.addEventListener('click', () => {
    prefs.threeFoulEnabled = !prefs.threeFoulEnabled;
    savePrefs(prefs);
    syncLobbyPrefsUI();
  });

  // Start Local 2P
  document.getElementById('btn-play-local').addEventListener('click', () => {
    audio.init();
    audio.playUiClick();
    startNewMatch({
      playMode: 'local',
      players: [
        { name: prefs.playerName, avatar: AVATAR_LIST[prefs.avatarIdx].id },
        { name: 'Người Chơi 2', avatar: AVATAR_LIST[(prefs.avatarIdx + 1) % AVATAR_LIST.length].id },
      ],
      gameType: prefs.gameType,
      callPocketMode: prefs.callPocketMode,
      bestOf: prefs.bestOf,
    });
  });

  // Start Online Modal
  document.getElementById('btn-play-online').addEventListener('click', () => {
    audio.init();
    audio.playUiClick();
    openOnlineModal();
  });

  // Start Bot AI
  document.getElementById('btn-play-bot').addEventListener('click', () => {
    audio.init();
    audio.playUiClick();
    const botLabels = { easy: 'Bot Dễ', medium: 'Bot Pro', hard: 'Bot Cao Thủ' };
    const botCueByDiff = { easy: 'classicMaple', medium: 'laserSniper', hard: 'royalDragon' };
    startNewMatch({
      playMode: 'bot',
      players: [
        { name: prefs.playerName, avatar: AVATAR_LIST[prefs.avatarIdx].id },
        { name: botLabels[prefs.botDifficulty], avatar: 'cyber' },
      ],
      playerCues: [prefs.cueSkinId, botCueByDiff[prefs.botDifficulty] || 'sakuraDream'],
      gameType: prefs.gameType,
      callPocketMode: prefs.callPocketMode,
      bestOf: prefs.bestOf,
    });
  });

  // Start Practice
  document.getElementById('btn-play-practice').addEventListener('click', () => {
    audio.init();
    audio.playUiClick();
    startNewMatch({
      playMode: 'practice',
      players: [
        { name: prefs.playerName, avatar: AVATAR_LIST[prefs.avatarIdx].id },
        { name: 'Tự Luyện', avatar: 'cyber' },
      ],
      gameType: 'practice',
      callPocketMode: '8only',
      bestOf: 1,
    });
  });

  // In-game Top HUD & Modals
  el.btnSpinPicker.addEventListener('click', () => {
    updateSpinUI();
    el.spinModal.classList.remove('hidden');
    audio.playUiClick();
  });
  document.getElementById('btn-close-spin').addEventListener('click', () => el.spinModal.classList.add('hidden'));
  document.getElementById('btn-done-spin').addEventListener('click', () => el.spinModal.classList.add('hidden'));
  document.getElementById('btn-reset-spin').addEventListener('click', () => {
    app.tipX = 0;
    app.tipY = 0;
    updateSpinUI();
    broadcastOnlineAim();
  });

  el.btnQuickChat.addEventListener('click', () => {
    el.menuModal.classList.add('hidden');
    el.chatModal.classList.remove('hidden');
    audio.playUiClick();
  });
  document.getElementById('btn-close-chat').addEventListener('click', () => el.chatModal.classList.add('hidden'));

  // Cute Cue Gallery & Secret 'bopbop' Password Unlock
  document.getElementById('btn-open-cue-gallery')?.addEventListener('click', () => {
    audio.init();
    audio.playUiClick();
    openCueModal();
  });
  document.getElementById('btn-menu-cue-gallery')?.addEventListener('click', () => {
    el.menuModal.classList.add('hidden');
    audio.playUiClick();
    openCueModal();
  });
  el.btnCueIngame?.addEventListener('click', () => {
    el.menuModal.classList.add('hidden');
    audio.init();
    audio.playUiClick();
    openCueModal();
  });
  document.getElementById('btn-close-cue')?.addEventListener('click', () => el.cueModal.classList.add('hidden'));
  el.btnUnlockCue?.addEventListener('click', tryUnlockSecretCue);
  el.inputCuePass?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      tryUnlockSecretCue();
    }
  });

  el.btnHudSound.addEventListener('click', () => {
    prefs.muted = !prefs.muted;
    audio.setMuted(prefs.muted);
    savePrefs(prefs);
    syncLobbyPrefsUI();
  });

  el.btnHudMenu.addEventListener('click', () => {
    el.btnRerack.classList.toggle('hidden', app.playMode === 'online');
    el.menuModal.classList.remove('hidden');
  });
  document.getElementById('btn-close-menu').addEventListener('click', () => el.menuModal.classList.add('hidden'));

  el.btnSwapPower.addEventListener('click', () => {
    prefs.powerSide = prefs.powerSide === 'left' ? 'right' : 'left';
    savePrefs(prefs);
    syncLobbyPrefsUI();
    resizeRenderer();
  });

  el.btnToggleGuide.addEventListener('click', () => {
    prefs.showGuidelines = !prefs.showGuidelines;
    savePrefs(prefs);
    syncLobbyPrefsUI();
  });

  const toggleFullscreen = () => {
    const doc = document.documentElement;
    if (!document.fullscreenElement) {
      if (doc.requestFullscreen) doc.requestFullscreen().catch(() => {});
      if (screen.orientation?.lock) screen.orientation.lock('landscape').catch(() => {});
    } else if (document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    setTimeout(resizeRenderer, 90);
  };

  const syncFullscreenUI = () => {
    const isFs = Boolean(document.fullscreenElement);
    el.btnHudFullscreen?.classList.toggle('active', isFs);
    if (el.btnMenuFullscreen) {
      el.btnMenuFullscreen.classList.toggle('active', isFs);
      el.btnMenuFullscreen.textContent = isFs ? 'Thoát toàn màn hình' : 'Toàn màn hình';
    }
    setTimeout(resizeRenderer, 80);
  };

  document.addEventListener('fullscreenchange', syncFullscreenUI);
  el.btnHudFullscreen?.addEventListener('click', toggleFullscreen);
  el.btnMenuFullscreen?.addEventListener('click', toggleFullscreen);

  el.btnRerack.addEventListener('click', () => {
    el.menuModal.classList.add('hidden');
    if (app.playMode === 'practice') {
      app.balls = create8BallRack((Date.now() ^ 0xabcdef) >>> 0);
      app.matchState.pocketHistory = [];
      renderer.resetTrayAnimations();
      syncAllUI();
    } else {
      startNewMatch({
        playMode: app.playMode,
        players: app.players,
        gameType: app.matchState.gameType,
        callPocketMode: app.matchState.callPocketMode,
        bestOf: app.matchState.bestOf,
      });
    }
  });

  const returnToLobby = async () => {
    clearBotTimer();
    cancelPendingRemoteSync();
    poolControls.cancelAllGestures();
    app.turnRevision += 1;
    await online.leaveRoom();
    app.screen = 'lobby';
    app.cueThrustAnim.active = false;
    document.body.classList.remove('in-active-match');
    el.menuModal.classList.add('hidden');
    el.resultModal.classList.add('hidden');
    el.gameScreen.classList.add('hidden');
    el.lobbyScreen.classList.remove('hidden');
    syncLobbyPrefsUI();
  };

  document.getElementById('btn-exit-lobby').addEventListener('click', returnToLobby);
  document.getElementById('btn-result-lobby').addEventListener('click', returnToLobby);

  // Next rack / Rematch
  el.btnNextRack.addEventListener('click', async () => {
    const isMatchOver = app.matchState.matchWinner !== null;
    if (app.playMode === 'online') {
      if (isMatchOver) {
        app.matchState.scores = [0, 0];
        app.matchState.rackNumber = 0;
      }
      const nextSeed = (Date.now() ^ (Math.random() * 1e9)) >>> 0;
      const targetGt = (app.pendingNextGameType === '8ball' || app.pendingNextGameType === '9ball')
        ? app.pendingNextGameType
        : app.matchState.gameType;
      await online.voteRematch(nextSeed, targetGt);
      return;
    }

    el.resultModal.classList.add('hidden');
    const chosenGt = (app.pendingNextGameType === '8ball' || app.pendingNextGameType === '9ball')
      ? app.pendingNextGameType
      : app.matchState.gameType;
    if (chosenGt !== app.matchState.gameType) {
      applyModeSwitch(chosenGt);
      return;
    }
    if (isMatchOver) {
      startNewMatch({
        playMode: app.playMode,
        players: app.players,
        playerCues: app.playerCues,
        gameType: chosenGt,
        callPocketMode: app.matchState.callPocketMode,
        bestOf: app.matchState.bestOf,
      });
    } else {
      startNextRack();
    }
  });

  // 9-Ball Push-Out buttons
  el.btnDoPushout.addEventListener('click', () => {
    app.matchState.pushOutShotActive = true;
    app.matchState.canOfferPushOut = false;
    setStatusBanner('Đang chọn Push-Out — đánh bi cái tới vị trí mới!', 'good');
    syncPushOutBar();
  });
  el.btnPushoutTake.addEventListener('click', () => {
    applyPushOutDecision(app.matchState, true);
    if (app.playMode === 'online') online.sendPushOutChoice(true);
    resetTurnClock();
    syncAllUI();
  });
  el.btnPushoutPass.addEventListener('click', () => {
    applyPushOutDecision(app.matchState, false);
    if (app.playMode === 'online') online.sendPushOutChoice(false);
    resetTurnClock();
    syncAllUI();
    maybeTriggerBotTurn();
  });

  // Online Modal actions
  document.getElementById('btn-close-online').addEventListener('click', () => el.onlineModal.classList.add('hidden'));
  document.getElementById('btn-refresh-rooms').addEventListener('click', () => {
    online.refreshPublicRooms(renderPublicRooms).catch(() => {});
  });
  document.getElementById('btn-random-code').addEventListener('click', () => {
    el.inputHostCode.value = generateRandomRoomCode();
  });
  document.getElementById('btn-create-room').addEventListener('click', handleCreateRoom);
  document.getElementById('btn-join-room').addEventListener('click', () => handleJoinRoom());
  document.getElementById('btn-cancel-host').addEventListener('click', async () => {
    await online.leaveRoom();
    el.hostWaitBox.classList.add('hidden');
    el.onlineStatusPill.textContent = 'Đã hủy phòng chờ.';
  });
  document.getElementById('btn-copy-code').addEventListener('click', () => {
    if (!online.roomCode) return;
    navigator.clipboard?.writeText(online.roomCode).catch(() => {});
    el.onlineStatusPill.textContent = `Đã sao chép mã phòng: ${online.roomCode}`;
  });
  document.getElementById('btn-copy-link').addEventListener('click', () => {
    if (!online.roomCode) return;
    const url = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(online.roomCode)}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    el.onlineStatusPill.textContent = `Đã sao chép link mời [${online.roomCode}]`;
  });

  // Portrait helper dismiss button
  document.getElementById('btn-allow-portrait').addEventListener('click', () => {
    document.body.classList.add('allow-portrait');
    setTimeout(resizeRenderer, 40);
  });
}

function initStaticGraphics() {
  const brandBall = document.getElementById('lobby-brand-ball');
  if (brandBall) brandBall.innerHTML = ballEmblemSvg(8);
  const tab8 = document.getElementById('tab-8ball-icon');
  if (tab8) tab8.innerHTML = ballEmblemSvg(8);
  const tab9 = document.getElementById('tab-9ball-icon');
  if (tab9) tab9.innerHTML = ballEmblemSvg(9);
  const lobbyCoin = document.getElementById('lobby-coin-icon');
  if (lobbyCoin) lobbyCoin.innerHTML = GOLD_COINS_SVG;
  const hudCoin = document.getElementById('hud-coin-icon');
  if (hudCoin) hudCoin.innerHTML = GOLD_COINS_SVG;
  if (el.p1Badge) el.p1Badge.innerHTML = starBadgeSvg('gold', '4');
  if (el.p2Badge) el.p2Badge.innerHTML = starBadgeSvg('gold', '17');
}

// =========================================================================
// BOOTSTRAP
// =========================================================================
initStaticGraphics();
populateThemesAndCues();
syncThemesAndCues();
syncLobbyPrefsUI();
populateQuickChat();
bindEvents();
requestAnimationFrame(mainLoop);

// Deep link ?room=CODE
const urlParams = new URLSearchParams(window.location.search);
const roomParam = urlParams.get('room');
if (roomParam) {
  el.inputJoinCode.value = sanitizeRoomCode(roomParam);
  openOnlineModal();
}
