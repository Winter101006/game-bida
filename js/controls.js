// Unified Mobile-First Touch & Desktop Controls
// Handles: Direct Canvas Aiming, Pocket Call Tap, Ball-in-Hand Finger-Offset Drag,
// Left/Right Vertical Power Gauge (with drag-up Cancel), Fine-Aim Wheel, and Spin Picker.

import {
  BALL_R,
  POCKETS,
  CANCEL_POWER_THRESHOLD,
} from './constants.js';
import {
  getBall,
  clampCueBallToArea,
  isValidCueBallPosition,
  clampTipOffset,
} from './physics.js';

function normalizeAngleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export class PoolControls {
  constructor(opts) {
    this.canvas = opts.canvas;
    this.renderer = opts.renderer;
    this.powerSliderEl = opts.powerSliderEl;
    this.fineWheelEl = opts.fineWheelEl;
    this.spinPadEl = opts.spinPadEl;

    this.getState = opts.getState; // () => { canInteract, isMoving, balls, matchState, aimAngle, power, tipX, tipY, needsCallPocket }
    this.onAimChange = opts.onAimChange;
    this.onPowerChange = opts.onPowerChange;
    this.onShoot = opts.onShoot;
    this.onSpinChange = opts.onSpinChange;
    this.onCuePlace = opts.onCuePlace;
    this.onPocketCall = opts.onPocketCall;
    this.onPlacingStateChange = opts.onPlacingStateChange;
    this.onWheelVisualDelta = opts.onWheelVisualDelta || (() => {});
    this.onPowerDetent = opts.onPowerDetent || (() => {});
    this.onPowerCancel = opts.onPowerCancel || (() => {});

    this.canvasMode = null; // 'aim' | 'place'
    this.canvasPointerId = null;
    this.canvasGestureTurnRev = -1;
    this.canvasDownClient = null;
    this.canvasLastClient = null;
    this.canvasMaxMoveCss = 0;
    this.canvasDownMs = 0;
    this.lastTouchAngle = 0;
    this.touchDistanceRatio = 1;
    this.lastPointerPos = null;
    this.touchOffsetY = 0; // Lift cue ball slightly above finger on touch drag

    this.powerPointerId = null;
    this.powerGestureTurnRev = -1;
    this.powerStartY = 0;
    this.powerRangePx = 180;
    this.powerPeak = 0;
    this.lastDetentBucket = 0;

    this.wheelPointerId = null;
    this.wheelGestureTurnRev = -1;
    this.wheelLastY = 0;

    this.spinPointerId = null;

    this._bindEvents();
  }

  cancelAllGestures() {
    if (this.canvasMode === 'place') {
      this.onPlacingStateChange(false, null);
    }
    if (this.canvasPointerId !== null) {
      try { this.canvas.releasePointerCapture(this.canvasPointerId); } catch {}
    }
    if (this.powerPointerId !== null) {
      try { this.powerSliderEl.releasePointerCapture(this.powerPointerId); } catch {}
      this.onPowerChange(0, false);
    }
    if (this.wheelPointerId !== null) {
      try { this.fineWheelEl?.releasePointerCapture(this.wheelPointerId); } catch {}
    }
    if (this.spinPointerId !== null) {
      try { this.spinPadEl?.releasePointerCapture(this.spinPointerId); } catch {}
    }
    this.canvasMode = null;
    this.canvasPointerId = null;
    this.canvasGestureTurnRev = -1;
    this.canvasDownClient = null;
    this.canvasMaxMoveCss = 0;
    this.lastPointerPos = null;
    this.powerPointerId = null;
    this.powerGestureTurnRev = -1;
    this.wheelPointerId = null;
    this.wheelGestureTurnRev = -1;
    this.spinPointerId = null;
  }

  _bindEvents() {
    // 1. CANVAS POINTER EVENTS
    this.canvas.addEventListener('pointerdown', (e) => this._onCanvasDown(e), { passive: false });
    this.canvas.addEventListener('pointermove', (e) => this._onCanvasMove(e), { passive: false });
    this.canvas.addEventListener('pointerup', (e) => this._onCanvasUp(e), { passive: false });
    this.canvas.addEventListener('pointercancel', (e) => this._onCanvasUp(e), { passive: false });

    // Mouse wheel fine-aim on desktop
    this.canvas.addEventListener('wheel', (e) => {
      const st = this.getState();
      if (!st.canInteract || st.isMoving) return;
      e.preventDefault();
      const delta = Math.sign(e.deltaY) * 0.006;
      this.onAimChange(st.aimAngle + delta);
    }, { passive: false });

    // 2. POWER SLIDER POINTER EVENTS
    this.powerSliderEl.addEventListener('pointerdown', (e) => this._onPowerDown(e), { passive: false });
    this.powerSliderEl.addEventListener('pointermove', (e) => this._onPowerMove(e), { passive: false });
    this.powerSliderEl.addEventListener('pointerup', (e) => this._onPowerUp(e), { passive: false });
    this.powerSliderEl.addEventListener('pointercancel', (e) => this._onPowerCancel(e), { passive: false });

    // 3. FINE-AIM WHEEL POINTER EVENTS
    if (this.fineWheelEl) {
      this.fineWheelEl.addEventListener('pointerdown', (e) => this._onWheelDown(e), { passive: false });
      this.fineWheelEl.addEventListener('pointermove', (e) => this._onWheelMove(e), { passive: false });
      this.fineWheelEl.addEventListener('pointerup', (e) => this._onWheelUp(e), { passive: false });
      this.fineWheelEl.addEventListener('pointercancel', (e) => this._onWheelUp(e), { passive: false });
    }

    // 4. SPIN PAD POINTER EVENTS
    if (this.spinPadEl) {
      this.spinPadEl.addEventListener('pointerdown', (e) => this._onSpinDown(e), { passive: false });
      this.spinPadEl.addEventListener('pointermove', (e) => this._onSpinMove(e), { passive: false });
      this.spinPadEl.addEventListener('pointerup', (e) => this._onSpinUp(e), { passive: false });
      this.spinPadEl.addEventListener('pointercancel', (e) => this._onSpinUp(e), { passive: false });
    }

    // 5. DESKTOP KEYBOARD SHORTCUTS
    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      if (e.code === 'KeyF') {
        e.preventDefault();
        document.getElementById('btn-hud-fullscreen')?.click();
        return;
      }
      const st = this.getState();
      if (!st.canInteract || st.isMoving) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.onAimChange(st.aimAngle - (e.shiftKey ? 0.0025 : 0.015));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.onAimChange(st.aimAngle + (e.shiftKey ? 0.0025 : 0.015));
      }
    });
  }

  _onCanvasDown(e) {
    e.preventDefault();
    const st = this.getState();
    if (!st.canInteract || st.isMoving) return;
    if (this.canvasPointerId !== null) return;

    this.canvasPointerId = e.pointerId;
    this.canvasGestureTurnRev = st.turnRevision ?? 0;
    this.canvasDownClient = { x: e.clientX, y: e.clientY };
    this.canvasLastClient = { x: e.clientX, y: e.clientY };
    this.canvasMaxMoveCss = 0;
    this.canvasDownMs = performance.now();
    try { this.canvas.setPointerCapture(e.pointerId); } catch {}

    const tablePt = this.renderer.screenToTable(e.clientX, e.clientY);
    const viewScale = Math.max(0.15, this.renderer.scale || 1);

    // 1. Prioritize Cue Ball grab during Ball-in-Hand so corner placement cannot be hijacked by pocket taps
    const cue = getBall(st.balls, 0);
    if (st.matchState.ballInHand && cue && !cue.pocketed) {
      const grabDist = Math.hypot(tablePt.x - cue.x, tablePt.y - cue.y);
      const cssGrabPx = e.pointerType === 'touch' ? 48 : 32;
      const hitRadius = Math.max(BALL_R * 2.0, cssGrabPx / viewScale);
      if (grabDist <= hitRadius) {
        this.canvasMode = 'place';
        this.touchOffsetY = e.pointerType === 'touch' ? -32 / viewScale : 0;
        this.onPlacingStateChange(true, { x: cue.x, y: cue.y });
        return;
      }
    }

    // 2. Check Pocket Tap when Call Pocket is active
    if (st.needsCallPocket) {
      const pocketTapR = Math.max(48, 42 / viewScale);
      for (let i = 0; i < POCKETS.length; i++) {
        const pk = POCKETS[i];
        const d = Math.hypot(tablePt.x - pk.x, tablePt.y - pk.y);
        if (d <= pocketTapR) {
          this.onPocketCall(i);
          this.canvasPointerId = null;
          this.canvasGestureTurnRev = -1;
          try { this.canvas.releasePointerCapture(e.pointerId); } catch {}
          return;
        }
      }
    }

    // 3. Enter smooth direct aiming mode
    this.canvasMode = 'aim';
    if (cue) {
      this.lastTouchAngle = Math.atan2(tablePt.y - cue.y, tablePt.x - cue.x);
      const dist = Math.hypot(tablePt.x - cue.x, tablePt.y - cue.y);
      this.touchDistanceRatio = Math.min(1, Math.max(0.4, dist / 60));
      this.lastPointerPos = tablePt;
    }
  }

  _onCanvasMove(e) {
    if (e.pointerId !== this.canvasPointerId) return;
    e.preventDefault();
    const st = this.getState();
    if (!st.canInteract || st.isMoving || (st.turnRevision ?? 0) !== this.canvasGestureTurnRev) {
      this.cancelAllGestures();
      return;
    }

    if (this.canvasDownClient) {
      const cssMoved = Math.hypot(e.clientX - this.canvasDownClient.x, e.clientY - this.canvasDownClient.y);
      if (cssMoved > this.canvasMaxMoveCss) this.canvasMaxMoveCss = cssMoved;
    }
    const stepCss = this.canvasLastClient
      ? Math.hypot(e.clientX - this.canvasLastClient.x, e.clientY - this.canvasLastClient.y)
      : 8;
    this.canvasLastClient = { x: e.clientX, y: e.clientY };

    const tablePt = this.renderer.screenToTable(e.clientX, e.clientY);
    const cue = getBall(st.balls, 0);
    if (!cue) return;

    if (this.canvasMode === 'place') {
      const clamped = clampCueBallToArea(
        tablePt.x,
        tablePt.y + this.touchOffsetY,
        st.matchState.kitchenOnly
      );
      this.onPlacingStateChange(true, clamped);
      if (isValidCueBallPosition(st.balls, clamped.x, clamped.y, st.matchState.kitchenOnly)) {
        this.onCuePlace(clamped.x, clamped.y, false);
      }
      return;
    }

    if (this.canvasMode === 'aim') {
      const dist = Math.hypot(tablePt.x - cue.x, tablePt.y - cue.y);
      if (dist < 10) return;

      const curAngle = Math.atan2(tablePt.y - cue.y, tablePt.x - cue.x);
      const delta = normalizeAngleDiff(curAngle, this.lastTouchAngle);
      this.lastTouchAngle = curAngle;

      // Smooth continuous velocity + distance sensitivity: micro-movements give surgical precision, sweeps respond fluidly
      const speedT = Math.min(1, Math.max(0, (stepCss - 2.2) / 11.8));
      const speedFactor = 0.38 + 0.62 * speedT * speedT * (3 - 2 * speedT);
      const distFactor = Math.min(1.0, Math.max(0.72, 210 / Math.max(120, dist)));
      this.onAimChange(st.aimAngle + delta * speedFactor * distFactor, false);
    }
  }

  _onCanvasUp(e) {
    if (e.pointerId !== this.canvasPointerId) return;
    e.preventDefault();
    const st = this.getState();
    const sameTurn = (st.turnRevision ?? 0) === this.canvasGestureTurnRev;

    if (this.canvasDownClient) {
      const cssMoved = Math.hypot(e.clientX - this.canvasDownClient.x, e.clientY - this.canvasDownClient.y);
      if (cssMoved > this.canvasMaxMoveCss) this.canvasMaxMoveCss = cssMoved;
    }

    if (sameTurn && st.canInteract && !st.isMoving) {
      if (this.canvasMode === 'place') {
        const cue = getBall(st.balls, 0);
        if (cue) this.onCuePlace(cue.x, cue.y, true);
        this.onPlacingStateChange(false, null);
      } else if (
        this.canvasMode === 'aim'
        && e.type === 'pointerup'
        && this.canvasMaxMoveCss < 7
        && (performance.now() - this.canvasDownMs) < 260
      ) {
        // Pure quick tap (under 7 CSS px drag and <260ms): point cue toward tapped spot
        const tablePt = this.renderer.screenToTable(e.clientX, e.clientY);
        const cue = getBall(st.balls, 0);
        if (cue && Math.hypot(tablePt.x - cue.x, tablePt.y - cue.y) > BALL_R * 2) {
          this.onAimChange(Math.atan2(tablePt.y - cue.y, tablePt.x - cue.x), true);
        }
      }
    } else if (this.canvasMode === 'place') {
      this.onPlacingStateChange(false, null);
    }

    this.canvasMode = null;
    this.canvasPointerId = null;
    this.canvasGestureTurnRev = -1;
    this.canvasDownClient = null;
    this.canvasLastClient = null;
    this.lastPointerPos = null;
    try { this.canvas.releasePointerCapture(e.pointerId); } catch {}
  }

  _calcPowerFromClientY(clientY) {
    const dy = Math.max(0, clientY - this.powerStartY);
    return Math.min(1, dy / this.powerRangePx);
  }

  _onPowerDown(e) {
    e.preventDefault();
    const st = this.getState();
    if (!st.canInteract || st.isMoving) return;

    this.powerPointerId = e.pointerId;
    this.powerGestureTurnRev = st.turnRevision ?? 0;
    this.powerStartY = e.clientY;
    this.powerPeak = 0;
    this.lastDetentBucket = 0;
    const rect = this.powerSliderEl.getBoundingClientRect();
    this.powerRangePx = Math.max(115, rect.height * 0.78);
    try { this.powerSliderEl.setPointerCapture(e.pointerId); } catch {}
    this.onPowerChange(0, true);
  }

  _onPowerMove(e) {
    if (e.pointerId !== this.powerPointerId) return;
    e.preventDefault();
    const st = this.getState();
    if (!st.canInteract || st.isMoving || (st.turnRevision ?? 0) !== this.powerGestureTurnRev) {
      this._onPowerCancel(e);
      return;
    }
    const p = this._calcPowerFromClientY(e.clientY);
    if (p > this.powerPeak) this.powerPeak = p;
    const bucket = p >= 0.98 ? 4 : Math.floor(p * 4);
    if (bucket !== this.lastDetentBucket) {
      if (bucket > this.lastDetentBucket && bucket > 0) {
        this.onPowerDetent(bucket);
      }
      this.lastDetentBucket = bucket;
    }
    this.onPowerChange(p, true);
  }

  _onPowerUp(e) {
    if (e.pointerId !== this.powerPointerId) return;
    e.preventDefault();
    const st = this.getState();
    const sameTurn = (st.turnRevision ?? 0) === this.powerGestureTurnRev;
    const p = this._calcPowerFromClientY(e.clientY);
    const peaked = this.powerPeak;
    this.powerPointerId = null;
    this.powerGestureTurnRev = -1;
    this.powerPeak = 0;
    this.lastDetentBucket = 0;
    try { this.powerSliderEl.releasePointerCapture(e.pointerId); } catch {}

    if (sameTurn && p >= CANCEL_POWER_THRESHOLD && st.canInteract && !st.isMoving) {
      this.onShoot(p);
    } else {
      if (sameTurn && p < CANCEL_POWER_THRESHOLD && peaked >= 0.14) {
        this.onPowerCancel();
      }
      this.onPowerChange(0, false);
    }
  }

  _onPowerCancel(e) {
    if (e.pointerId !== this.powerPointerId) return;
    this.powerPointerId = null;
    this.powerGestureTurnRev = -1;
    this.powerPeak = 0;
    this.lastDetentBucket = 0;
    try { this.powerSliderEl.releasePointerCapture(e.pointerId); } catch {}
    this.onPowerChange(0, false);
  }

  _onWheelDown(e) {
    e.preventDefault();
    const st = this.getState();
    if (!st.canInteract || st.isMoving) return;
    this.wheelPointerId = e.pointerId;
    this.wheelGestureTurnRev = st.turnRevision ?? 0;
    this.wheelLastY = e.clientY;
    try { this.fineWheelEl.setPointerCapture(e.pointerId); } catch {}
  }

  _onWheelMove(e) {
    if (e.pointerId !== this.wheelPointerId) return;
    e.preventDefault();
    const st = this.getState();
    if (!st.canInteract || st.isMoving || (st.turnRevision ?? 0) !== this.wheelGestureTurnRev) {
      this._onWheelUp(e);
      return;
    }
    const dy = e.clientY - this.wheelLastY;
    this.wheelLastY = e.clientY;
    this.onWheelVisualDelta(dy);
    // Ultra-fine 0.045 degrees per pixel
    this.onAimChange(st.aimAngle + dy * 0.0008);
  }

  _onWheelUp(e) {
    if (e.pointerId !== this.wheelPointerId) return;
    this.wheelPointerId = null;
    this.wheelGestureTurnRev = -1;
    try { this.fineWheelEl.releasePointerCapture(e.pointerId); } catch {}
  }

  _onSpinDown(e) {
    e.preventDefault();
    this.spinPointerId = e.pointerId;
    try { this.spinPadEl.setPointerCapture(e.pointerId); } catch {}
    this._updateSpinFromPointer(e);
  }

  _onSpinMove(e) {
    if (e.pointerId !== this.spinPointerId) return;
    e.preventDefault();
    this._updateSpinFromPointer(e);
  }

  _onSpinUp(e) {
    if (e.pointerId !== this.spinPointerId) return;
    this.spinPointerId = null;
    try { this.spinPadEl.releasePointerCapture(e.pointerId); } catch {}
  }

  _updateSpinFromPointer(e) {
    const st = this.getState();
    const maxOffset = st.maxTipOffset || 0.85;
    const rect = this.spinPadEl.getBoundingClientRect();
    // Exact inverse of 50 +/- tip * 44% UI rendering transform
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) / 0.44;
    const ny = -(((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) / 0.44);
    const clamped = clampTipOffset(nx, ny, maxOffset);
    this.onSpinChange(clamped.tipX, clamped.tipY);
  }
}
