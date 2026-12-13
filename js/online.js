// Hybrid Online Multiplayer: Firebase Realtime Database (child subpaths) + Automatic PeerJS WebRTC P2P Fallback

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyArzpml9rqk5VFHUjjjTLmwbgUw_7FexsU',
  authDomain: 'kawaii-craft-c7663.firebaseapp.com',
  databaseURL: 'https://kawaii-craft-c7663-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'kawaii-craft-c7663',
  storageBucket: 'kawaii-craft-c7663.firebasestorage.app',
  messagingSenderId: '777250961866',
  appId: '1:777250961866:web:210c6644aaea6e59e6f733',
  measurementId: 'G-T2E17CNTTN',
};

const ROOT_PUBLIC_ROOMS = 'rooms/BIDA_DIRECTORY/players';
const ROOT_ROOMS = 'rooms';

function fbMatchRoomPath(code) {
  return `${ROOT_ROOMS}/BIDA_MATCH_${code}`;
}

function peerIdForRoom(code) {
  return `bida8bp-room-${sanitizeRoomCode(code).toLowerCase()}`;
}

export const RULES_STATE_VERSION = 2;

export function sanitizeRoomCode(raw) {
  const cleaned = (raw || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return cleaned || 'BIDA-888';
}

export function generateMatchGen() {
  return Math.random().toString(36).substring(2, 10) + '_' + Date.now().toString(36);
}

// Preserve nullable slots ([null, null], rackWinner: null) and empty arrays through Firebase RTDB strips
export function encodeMatchState(ms) {
  if (!ms || typeof ms !== 'object') return null;
  const clean = {
    v: RULES_STATE_VERSION,
    gameType: ms.gameType || '8ball',
    callPocketMode: ms.callPocketMode === 'all' ? 'all' : '8only',
    bestOf: Math.max(1, Math.min(9, Number(ms.bestOf) || 1)),
    pushOutEnabled: ms.pushOutEnabled !== false,
    threeFoulEnabled: ms.threeFoulEnabled !== false,
    scores: [Number(ms.scores?.[0] || 0), Number(ms.scores?.[1] || 0)],
    rackNumber: Math.max(1, Number(ms.rackNumber) || 1),
    currentTurn: ms.currentTurn === 1 ? 1 : 0,
    isBreakShot: Boolean(ms.isBreakShot),
    tableOpen: Boolean(ms.tableOpen),
    groups: [
      ms.groups?.[0] === 'solids' || ms.groups?.[0] === 'stripes' ? ms.groups[0] : null,
      ms.groups?.[1] === 'solids' || ms.groups?.[1] === 'stripes' ? ms.groups[1] : null,
    ],
    ballInHand: Boolean(ms.ballInHand),
    kitchenOnly: Boolean(ms.kitchenOnly),
    calledPocket: Number.isInteger(ms.calledPocket) && ms.calledPocket >= 0 && ms.calledPocket <= 5 ? ms.calledPocket : null,
    consecutiveFouls: [Number(ms.consecutiveFouls?.[0] || 0), Number(ms.consecutiveFouls?.[1] || 0)],
    canOfferPushOut: Boolean(ms.canOfferPushOut),
    pendingPushOutDecision: Boolean(ms.pendingPushOutDecision),
    pushOutShotActive: Boolean(ms.pushOutShotActive),
    rackWinner: ms.rackWinner === 0 || ms.rackWinner === 1 ? ms.rackWinner : null,
    matchWinner: ms.matchWinner === 0 || ms.matchWinner === 1 ? ms.matchWinner : null,
    lastBanner: String(ms.lastBanner || '').slice(0, 140),
    lastEventType: String(ms.lastEventType || 'info'),
    pocketHistory: Array.isArray(ms.pocketHistory)
      ? ms.pocketHistory.filter((id) => Number.isInteger(id) && id >= 1 && id <= 15)
      : [],
  };
  return { ...clean, stateJson: JSON.stringify(clean) };
}

export function decodeMatchState(raw, fallbackConfig = null) {
  if (!raw || typeof raw !== 'object') return null;
  let parsed = raw;
  if (typeof raw.stateJson === 'string') {
    try {
      const jsonObj = JSON.parse(raw.stateJson);
      if (jsonObj && typeof jsonObj === 'object') parsed = jsonObj;
    } catch {
      return null;
    }
  }
  const gt = parsed.gameType;
  if (gt !== '8ball' && gt !== '9ball' && gt !== 'practice') return null;
  const g0 = parsed.groups?.[0] === 'solids' || parsed.groups?.[0] === 'stripes' ? parsed.groups[0] : null;
  const g1 = parsed.groups?.[1] === 'solids' || parsed.groups?.[1] === 'stripes' ? parsed.groups[1] : null;
  const histRaw = Array.isArray(parsed.pocketHistory)
    ? parsed.pocketHistory
    : (parsed.pocketHistory && typeof parsed.pocketHistory === 'object' ? Object.values(parsed.pocketHistory) : []);

  const fb = fallbackConfig || {};
  return {
    gameType: fb.gameType || gt,
    callPocketMode: fb.callPocketMode || (parsed.callPocketMode === 'all' ? 'all' : '8only'),
    bestOf: fb.bestOf || Math.max(1, Math.min(9, Number(parsed.bestOf) || 1)),
    pushOutEnabled: fb.pushOutEnabled !== undefined ? Boolean(fb.pushOutEnabled) : parsed.pushOutEnabled !== false,
    threeFoulEnabled: fb.threeFoulEnabled !== undefined ? Boolean(fb.threeFoulEnabled) : parsed.threeFoulEnabled !== false,
    scores: [
      Math.max(0, Math.min(99, Number(parsed.scores?.[0] || 0))),
      Math.max(0, Math.min(99, Number(parsed.scores?.[1] || 0))),
    ],
    rackNumber: Math.max(1, Math.min(99, Number(parsed.rackNumber) || 1)),
    currentTurn: parsed.currentTurn === 1 ? 1 : 0,
    isBreakShot: Boolean(parsed.isBreakShot),
    tableOpen: Boolean(parsed.tableOpen),
    groups: [g0, g1],
    ballInHand: Boolean(parsed.ballInHand),
    kitchenOnly: Boolean(parsed.kitchenOnly),
    calledPocket: Number.isInteger(parsed.calledPocket) && parsed.calledPocket >= 0 && parsed.calledPocket <= 5 ? parsed.calledPocket : null,
    consecutiveFouls: [
      Math.max(0, Math.min(10, Number(parsed.consecutiveFouls?.[0] || 0))),
      Math.max(0, Math.min(10, Number(parsed.consecutiveFouls?.[1] || 0))),
    ],
    canOfferPushOut: Boolean(parsed.canOfferPushOut),
    pendingPushOutDecision: Boolean(parsed.pendingPushOutDecision),
    pushOutShotActive: Boolean(parsed.pushOutShotActive),
    rackWinner: parsed.rackWinner === 0 || parsed.rackWinner === 1 ? parsed.rackWinner : null,
    matchWinner: parsed.matchWinner === 0 || parsed.matchWinner === 1 ? parsed.matchWinner : null,
    lastBanner: String(parsed.lastBanner || '').slice(0, 140),
    lastEventType: ['info', 'good', 'foul', 'win'].includes(parsed.lastEventType) ? parsed.lastEventType : 'info',
    pocketHistory: histRaw.map(Number).filter((id) => Number.isInteger(id) && id >= 1 && id <= 15),
  };
}

export function generateRandomRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `BIDA-${suffix}`;
}

export class OnlineManager {
  constructor(callbacks) {
    this.cb = callbacks || {};
    this.db = null;
    this.transport = 'peerjs'; // 'firebase' | 'peerjs'
    this.myId = 'b_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now();
    this.mySeat = 0; // 0 = host (P1), 1 = guest (P2)
    this.roomCode = null;
    this.matchGen = '';
    this.isHost = false;
    this.isConnected = false; // both players in room
    this.opponent = null;
    this.pingMs = 28;

    // Firebase refs
    this.publicRoomsRef = null;
    this.publishedRoomPath = null;
    this.roomRef = null;
    this.myPlayerRef = null;
    this.listeners = [];

    // PeerJS state
    this.peer = null;
    this.conn = null;
    this.localMeta = null;
    this.localPlayer = null;
    this.myRematchVoted = false;
    this.oppRematchVoted = false;
    this.rematchSeed = null;

    // Sequence & timers
    this.lastAimSentAt = 0;
    this.lastShotSeqSeen = 0;
    this.lastStateSeqSeen = 0;
    this.lastPushChoiceSeqSeen = 0;
    this.lastChatSeqSeen = 0;
    this.shotSeqCounter = 0;
    this.lastModeSwitchSeqSeen = 0;
    this.rematchGameType = null;
    this.hostWaitTimer = null;
    this.heartbeatTimer = null;

    this._initFirebase();
  }

  _initFirebase() {
    try {
      if (typeof window !== 'undefined' && typeof window.firebase !== 'undefined') {
        if (!window.firebase.apps.length) {
          window.firebase.initializeApp(FIREBASE_CONFIG);
        }
        this.db = window.firebase.database();
      }
    } catch {
      this.db = null;
    }
  }

  isFirebaseReady() {
    if (!this.db) this._initFirebase();
    return Boolean(this.db);
  }

  isPeerReady() {
    return typeof window !== 'undefined' && typeof window.Peer !== 'undefined';
  }

  isReady() {
    return this.isPeerReady() || this.isFirebaseReady();
  }

  _fbTimestamp() {
    try {
      if (window.firebase?.database?.ServerValue?.TIMESTAMP) {
        return window.firebase.database.ServerValue.TIMESTAMP;
      }
    } catch {}
    return Date.now();
  }

  async _publishPublicRoom(code, info, transport) {
    if (!this.isFirebaseReady()) return false;
    const payload = {
      app: 'bida',
      code,
      transport: transport || this.transport || 'firebase',
      hostId: this.myId,
      hostName: info.playerName || 'Cơ Thủ',
      hostAvatar: info.playerAvatar || 'pro_shades',
      gameType: info.gameType || '8ball',
      callPocketMode: info.callPocketMode || '8only',
      bestOf: info.bestOf || 1,
      playerCount: 1,
      createdClientAt: Date.now(),
      updatedAt: this._fbTimestamp(),
    };

    const path = `${ROOT_PUBLIC_ROOMS}/${code}`;
    try {
      const pubRef = this.db.ref(path);
      await pubRef.set(payload);
      try { pubRef.onDisconnect().remove(); } catch {}
      this.publishedRoomPath = path;
      return true;
    } catch {
      return false;
    }
  }

  _updatePublicRoomPlayerCount(count, codeOverride = null) {
    if (!this.db) return;
    const patch = { playerCount: count, updatedAt: this._fbTimestamp() };
    if (this.publishedRoomPath) {
      this.db.ref(this.publishedRoomPath).update(patch).catch(() => {});
      return;
    }
    const code = codeOverride || this.roomCode;
    if (!code) return;
    this.db.ref(`${ROOT_PUBLIC_ROOMS}/${code}`).update(patch).catch(() => {});
  }

  async _unpublishPublicRoom() {
    const path = this.publishedRoomPath;
    this.publishedRoomPath = null;
    if (!path || !this.db) return;
    try {
      const pubRef = this.db.ref(path);
      pubRef.onDisconnect().cancel().catch(() => {});
      await pubRef.remove();
    } catch {}
  }

  _filterPublicRooms(dirRaw, fallbackRaw = null) {
    const now = Date.now();
    const byCode = new Map();

    const addEntries = (raw, requireAppTag) => {
      for (const [key, data] of Object.entries(raw || {})) {
        if (!data || typeof data !== 'object') continue;
        if (requireAppTag && data.app !== 'bida') continue;
        const cleanCode = sanitizeRoomCode(data.code || key.replace(/^BIDA_/, ''));
        if (!cleanCode) continue;
        const ts = typeof data.updatedAt === 'number' ? data.updatedAt : (data.createdClientAt || now);
        if (now - ts >= 1200000) continue;
        const prev = byCode.get(cleanCode);
        const prevTs = prev ? (prev.updatedAt || prev.createdClientAt || 0) : -1;
        if (!prev || ts >= prevTs) {
          byCode.set(cleanCode, { ...data, code: cleanCode });
        }
      }
    };

    addEntries(dirRaw, false);
    addEntries(fallbackRaw, true);

    return Array.from(byCode.values()).sort((a, b) => {
      const aOpen = (a.playerCount || 1) < 2 ? 0 : 1;
      const bOpen = (b.playerCount || 1) < 2 ? 0 : 1;
      if (aOpen !== bOpen) return aOpen - bOpen;
      return (b.updatedAt || b.createdClientAt || 0) - (a.updatedAt || a.createdClientAt || 0);
    });
  }

  subscribePublicRooms(onRoomsUpdate) {
    if (!this.isFirebaseReady()) {
      onRoomsUpdate([]);
      return;
    }
    if (this.publicRoomsRef) this.publicRoomsRef.off();

    this.publicRoomsRef = this.db.ref(ROOT_PUBLIC_ROOMS);
    this.publicRoomsRef.on(
      'value',
      (snap) => {
        onRoomsUpdate(this._filterPublicRooms(snap.val(), null));
      },
      () => {
        onRoomsUpdate([]);
      }
    );
  }

  async refreshPublicRooms(onRoomsUpdate) {
    if (!this.isFirebaseReady()) {
      if (onRoomsUpdate) onRoomsUpdate([]);
      return [];
    }
    const dirSnap = await this.db.ref(ROOT_PUBLIC_ROOMS).once('value').catch(() => null);
    const list = this._filterPublicRooms(dirSnap ? dirSnap.val() : null, null);
    if (onRoomsUpdate) onRoomsUpdate(list);
    return list;
  }

  _detachRoomListeners() {
    for (const { ref, event, fn } of this.listeners) {
      try { ref.off(event, fn); } catch {}
    }
    this.listeners = [];
    if (this.hostWaitTimer) {
      clearInterval(this.hostWaitTimer);
      this.hostWaitTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  _listen(ref, event, fn) {
    ref.on(event, fn);
    this.listeners.push({ ref, event, fn });
  }

  _resetMatchSyncState() {
    this.lastShotSeqSeen = 0;
    this.lastStateSeqSeen = 0;
    this.lastPushChoiceSeqSeen = 0;
    this.lastChatSeqSeen = 0;
    this.lastModeSwitchSeqSeen = 0;
    this.shotSeqCounter = 0;
    this.myRematchVoted = false;
    this.oppRematchVoted = false;
    this.rematchSeed = null;
    this.rematchGameType = null;
  }

  async createRoom(opts) {
    await this.leaveRoom();
    const code = sanitizeRoomCode(opts.roomCode);
    this._resetMatchSyncState();
    this.matchGen = generateMatchGen();

    // 1. Try Firebase child subpaths first (meta, players, minigames)
    if (this.isFirebaseReady()) {
      let roomRef = null;
      let myPlayerRef = null;
      try {
        roomRef = this.db.ref(fbMatchRoomPath(code));
        // Guard against clobbering an active room occupied by other players
        try {
          const existingPlayersSnap = await roomRef.child('players').once('value');
          const existingPlayers = existingPlayersSnap.val() || {};
          const now = Date.now();
          const liveOthers = Object.values(existingPlayers).filter(
            (p) => p && p.id !== this.myId && typeof p.lastSeen === 'number' && (now - p.lastSeen) < 60000
          );
          if (liveOthers.length >= 2) {
            throw new Error(`Phòng [${code}] đang có trận đấu diễn ra!`);
          }
        } catch (occErr) {
          if (occErr?.message?.includes('đang có trận')) throw occErr;
        }

        const metaData = {
          hostId: this.myId,
          matchGen: this.matchGen,
          createdAt: this._fbTimestamp(),
          gameType: opts.gameType,
          callPocketMode: opts.callPocketMode,
          bestOf: opts.bestOf,
          pushOutEnabled: opts.pushOutEnabled !== false,
          threeFoulEnabled: opts.threeFoulEnabled !== false,
          seed: opts.seed,
          cueSkinId: opts.cueSkinId || 'classicMaple',
        };
        await roomRef.child('meta').set(metaData);

        // Clear stale minigame events from earlier rooms sharing this code before attaching listeners
        await Promise.all([
          roomRef.child('minigames/aim').remove().catch(() => {}),
          roomRef.child('minigames/shot').remove().catch(() => {}),
          roomRef.child('minigames/state').remove().catch(() => {}),
          roomRef.child('minigames/pushOutChoice').remove().catch(() => {}),
          roomRef.child('minigames/chat').remove().catch(() => {}),
          roomRef.child('minigames/rematch').remove().catch(() => {}),
          roomRef.child('minigames/modeSwitch').remove().catch(() => {}),
        ]);

        myPlayerRef = roomRef.child(`players/${this.myId}`);
        await myPlayerRef.set({
          id: this.myId,
          name: opts.playerName,
          avatar: opts.playerAvatar,
          cueSkinId: opts.cueSkinId || 'classicMaple',
          seat: 0,
          joinedAt: this._fbTimestamp(),
          lastSeen: this._fbTimestamp(),
        });
        myPlayerRef.onDisconnect().remove();

        // Verify minigames subpath write succeeds before committing Host to Firebase transport
        await roomRef.child('minigames/init').set({ ok: true, matchGen: this.matchGen, ts: this._fbTimestamp() });

        // Publish room to directory (never breaks match creation if directory rule differs)
        await this._publishPublicRoom(code, opts, 'firebase');

        this.transport = 'firebase';
        this.roomCode = code;
        this.isHost = true;
        this.mySeat = 0;
        this.isConnected = false;
        this.opponent = null;
        this.roomRef = roomRef;
        this.myPlayerRef = myPlayerRef;

        this._attachFirebaseListeners(metaData);
        this._startHostWaitCountdown();
        this._startHeartbeat();
        return { code, transport: 'firebase' };
      } catch {
        // Firebase match write denied -> clean up any partial nodes and use PeerJS P2P cleanly
        this._detachRoomListeners();
        await this._unpublishPublicRoom();
        try { myPlayerRef?.onDisconnect().cancel(); } catch {}
        try { await myPlayerRef?.remove(); } catch {}
        try { await roomRef?.child('meta').remove(); } catch {}
        try { await roomRef?.remove(); } catch {}
        this.roomRef = null;
        this.myPlayerRef = null;
      }
    }

    // 2. PeerJS WebRTC P2P fallback (zero backend configuration needed)
    return await this._createPeerRoom({ ...opts, code });
  }

  _createPeerRoom({ code, playerName, playerAvatar, cueSkinId, gameType, callPocketMode, bestOf, pushOutEnabled, threeFoulEnabled, seed }) {
    if (!this.isPeerReady()) {
      throw new Error('Không thể kết nối mạng Online (thiếu PeerJS).');
    }

    return new Promise((resolve, reject) => {
      const peerId = peerIdForRoom(code);
      const peer = new window.Peer(peerId, { debug: 0 });
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { peer.destroy(); } catch {}
          reject(new Error('Hết thời gian kết nối máy chủ P2P, vui lòng thử lại.'));
        }
      }, 8000);

      peer.on('open', async () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);

        this.transport = 'peerjs';
        this.peer = peer;
        this.roomCode = code;
        this.isHost = true;
        this.mySeat = 0;
        this.isConnected = false;
        this.opponent = null;
        this.localMeta = {
          matchGen: this.matchGen,
          gameType,
          callPocketMode,
          bestOf,
          pushOutEnabled: pushOutEnabled !== false,
          threeFoulEnabled: threeFoulEnabled !== false,
          seed,
          cueSkinId: cueSkinId || 'classicMaple',
        };
        this.localPlayer = {
          id: this.myId,
          name: playerName,
          avatar: playerAvatar,
          cueSkinId: cueSkinId || 'classicMaple',
          seat: 0,
        };

        peer.on('connection', (conn) => {
          if (this.isConnected) {
            conn.on('open', () => {
              try { conn.send({ t: 'full' }); } catch {}
              setTimeout(() => { try { conn.close(); } catch {} }, 150);
            });
            return;
          }
          this._attachPeerConn(conn);
        });

        peer.on('error', () => {
          // Keep host alive cleanly unless fatal
        });

        this._startHostWaitCountdown();
        this._startHeartbeat();
        await Promise.race([
          this._publishPublicRoom(code, {
            playerName,
            playerAvatar,
            gameType,
            callPocketMode,
            bestOf,
          }, 'peerjs'),
          new Promise((r) => setTimeout(r, 2500)),
        ]);
        resolve({ code, transport: 'peerjs' });
      });

      peer.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { peer.destroy(); } catch {}
        if (err?.type === 'unavailable-id') {
          reject(new Error(`Mã phòng [${code}] đang được sử dụng, hãy chọn mã khác!`));
        } else {
          reject(new Error(`Không mở được phòng P2P (${err?.type || 'network'}).`));
        }
      });
    });
  }

  async joinRoom(opts) {
    await this.leaveRoom();
    const code = sanitizeRoomCode(opts.roomCode);
    this._resetMatchSyncState();

    // 1. Try Firebase room if it exists and accepts writes
    if (this.isFirebaseReady()) {
      try {
        const t0 = Date.now();
        const roomRef = this.db.ref(fbMatchRoomPath(code));
        const metaSnap = await roomRef.child('meta').once('value');
        if (metaSnap.exists()) {
          const meta = metaSnap.val() || {};
          const playersSnap = await roomRef.child('players').once('value');
          const players = playersSnap.val() || {};
          const otherIds = Object.keys(players).filter((id) => id !== this.myId);
          if (otherIds.length >= 2) {
            throw new Error(`Phòng [${code}] đã đủ 2 người chơi!`);
          }
          if (otherIds.length === 1) {
            this.pingMs = Math.max(12, Math.min(250, Date.now() - t0));
            const hostPlayer = players[otherIds[0]];
            const mySeat = hostPlayer && hostPlayer.seat === 1 ? 0 : 1;

            const myPlayerRef = roomRef.child(`players/${this.myId}`);
            await myPlayerRef.set({
              id: this.myId,
              name: opts.playerName,
              avatar: opts.playerAvatar,
              cueSkinId: opts.cueSkinId || 'classicMaple',
              seat: mySeat,
              joinedAt: this._fbTimestamp(),
              lastSeen: this._fbTimestamp(),
            });
            myPlayerRef.onDisconnect().remove();

            this._updatePublicRoomPlayerCount(2, code);

            this.transport = 'firebase';
            this.roomCode = code;
            this.matchGen = meta.matchGen || '';
            this.isHost = false;
            this.mySeat = mySeat;
            this.roomRef = roomRef;
            this.myPlayerRef = myPlayerRef;

            this._attachFirebaseListeners(meta);
            this._startHeartbeat();
            return { code, meta, transport: 'firebase' };
          }
        }
      } catch (err) {
        if (err?.message?.includes('đã đủ 2 người')) throw err;
        // Otherwise fall through to PeerJS P2P seamlessly
      }
    }

    // 2. PeerJS WebRTC P2P Join
    return await this._joinPeerRoom({ ...opts, code });
  }

  _joinPeerRoom({ code, playerName, playerAvatar, cueSkinId }) {
    if (!this.isPeerReady()) {
      throw new Error('Không thể kết nối mạng Online (thiếu PeerJS).');
    }

    return new Promise((resolve, reject) => {
      const peer = new window.Peer(undefined, { debug: 0 });
      const targetId = peerIdForRoom(code);
      let settled = false;
      let conn = null;

      const fail = (msg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { conn?.close(); } catch {}
        try { peer.destroy(); } catch {}
        reject(new Error(msg));
      };

      const timer = setTimeout(() => {
        fail(`Không tìm thấy phòng [${code}] đang mở. Hãy kiểm tra lại mã phòng!`);
      }, 7500);

      peer.on('open', () => {
        const t0 = Date.now();
        conn = peer.connect(targetId, { reliable: true });

        conn.on('open', () => {
          conn.send({
            t: 'hello',
            player: {
              id: this.myId,
              name: playerName,
              avatar: playerAvatar,
              cueSkinId: cueSkinId || 'classicMaple',
            },
          });
        });

        conn.on('data', (msg) => {
          if (!msg || typeof msg !== 'object') return;
          if (!settled && msg.t === 'full') {
            fail(`Phòng [${code}] đã đủ 2 người chơi!`);
            return;
          }
          if (!settled && msg.t === 'welcome') {
            settled = true;
            clearTimeout(timer);
            this.pingMs = Math.max(10, Math.min(280, Date.now() - t0));
            this.transport = 'peerjs';
            this.peer = peer;
            this.conn = conn;
            this.roomCode = code;
            this.matchGen = msg.meta?.matchGen || '';
            this.isHost = false;
            this.mySeat = msg.seat ?? 1;
            this.opponent = msg.hostPlayer;
            this.isConnected = true;
            this.localMeta = msg.meta;

            // Hand remaining traffic cleanly to standard PeerJS message router
            this._startHeartbeat();

            if (this.cb.onMatchReady) {
              this.cb.onMatchReady({
                roomCode: code,
                mySeat: this.mySeat,
                opponent: this.opponent,
                meta: msg.meta,
              });
            }
            resolve({ code, meta: msg.meta, transport: 'peerjs' });
            return;
          }
          if (settled) {
            this._handlePeerMessage(msg);
          }
        });

        conn.on('close', () => {
          if (!settled) {
            fail(`Kết nối tới phòng [${code}] đã đóng.`);
          } else if (this.isConnected) {
            this.isConnected = false;
            if (this.cb.onOpponentLeft) this.cb.onOpponentLeft();
          }
        });
      });

      peer.on('error', (err) => {
        if (!settled) {
          if (err?.type === 'peer-unavailable') {
            fail(`Không tìm thấy phòng [${code}] đang mở. Hãy kiểm tra lại mã phòng!`);
          } else {
            fail(`Lỗi kết nối P2P (${err?.type || 'network'}).`);
          }
        }
      });
    });
  }

  _attachPeerConn(conn) {
    this.conn = conn;
    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'hello' && this.isHost && !this.isConnected) {
        this.opponent = { ...msg.player, seat: 1 };
        this.isConnected = true;
        this._updatePublicRoomPlayerCount(2);
        if (this.hostWaitTimer) {
          clearInterval(this.hostWaitTimer);
          this.hostWaitTimer = null;
        }
        try {
          conn.send({
            t: 'welcome',
            seat: 1,
            hostPlayer: this.localPlayer,
            meta: this.localMeta,
          });
        } catch {}

        this._startHeartbeat();
        if (this.cb.onMatchReady) {
          this.cb.onMatchReady({
            roomCode: this.roomCode,
            mySeat: 0,
            opponent: this.opponent,
            meta: this.localMeta,
          });
        }
        return;
      }
      this._handlePeerMessage(msg);
    });

    conn.on('close', () => {
      if (this.isConnected) {
        this.isConnected = false;
        if (this.isHost) this._updatePublicRoomPlayerCount(1);
        if (this.cb.onOpponentLeft) this.cb.onOpponentLeft();
      }
    });
  }

  _handlePeerMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.data && this.matchGen && msg.data.gen && msg.data.gen !== this.matchGen) return;
    switch (msg.t) {
      case 'aim':
        if (msg.data && msg.data.by !== this.myId && this.cb.onRemoteAim) this.cb.onRemoteAim(msg.data);
        break;
      case 'shot':
        if (msg.data && msg.data.by !== this.myId && msg.data.seq > this.lastShotSeqSeen) {
          this.lastShotSeqSeen = msg.data.seq;
          if (this.cb.onRemoteShot) this.cb.onRemoteShot(msg.data);
        }
        break;
      case 'state':
        if (msg.data && msg.data.by !== this.myId && msg.data.seq > this.lastStateSeqSeen) {
          this.lastStateSeqSeen = msg.data.seq;
          if (this.cb.onRemoteState) this.cb.onRemoteState(msg.data);
        }
        break;
      case 'pushOutChoice':
        if (msg.data && msg.data.by !== this.myId && msg.data.seq > this.lastPushChoiceSeqSeen) {
          this.lastPushChoiceSeqSeen = msg.data.seq;
          if (this.cb.onRemotePushOutChoice) this.cb.onRemotePushOutChoice(msg.data);
        }
        break;
      case 'chat':
        if (msg.data && msg.data.by !== this.myId && msg.data.seq > this.lastChatSeqSeen) {
          this.lastChatSeqSeen = msg.data.seq;
          if (this.cb.onRemoteChat) this.cb.onRemoteChat(msg.data);
        }
        break;
      case 'modeSwitch':
        if (msg.data && msg.data.by !== this.myId && msg.data.seq > this.lastModeSwitchSeqSeen) {
          this.lastModeSwitchSeqSeen = msg.data.seq;
          if (this.localMeta && (msg.data.gameType === '8ball' || msg.data.gameType === '9ball')) {
            this.localMeta = { ...this.localMeta, gameType: msg.data.gameType, seed: msg.data.seed || this.localMeta.seed };
          }
          if (this.cb.onRemoteModeSwitch) this.cb.onRemoteModeSwitch(msg.data);
        }
        break;
      case 'rematch':
        this.oppRematchVoted = Boolean(msg.voted);
        if (msg.seed) this.rematchSeed = msg.seed;
        if (msg.gameType === '8ball' || msg.gameType === '9ball') {
          this.rematchGameType = msg.gameType;
        }
        if (this.cb.onRematchUpdate) {
          this.cb.onRematchUpdate({
            myVoted: this.myRematchVoted,
            opponentVoted: this.oppRematchVoted,
            bothReady: this.myRematchVoted && this.oppRematchVoted && Boolean(this.rematchSeed),
            seed: this.rematchSeed,
            gameType: this.rematchGameType,
          });
        }
        break;
      case 'ping':
        try { this.conn?.send({ t: 'pong', ts: msg.ts }); } catch {}
        break;
      case 'pong':
        if (typeof msg.ts === 'number') {
          this.pingMs = Math.max(8, Math.min(350, Date.now() - msg.ts));
          if (this.cb.onPingUpdate) this.cb.onPingUpdate(this.pingMs);
        }
        break;
      default:
        break;
    }
  }

  _startHostWaitCountdown() {
    let remainSec = 300;
    if (this.cb.onWaitTick) this.cb.onWaitTick(remainSec);
    this.hostWaitTimer = setInterval(() => {
      if (this.isConnected) {
        clearInterval(this.hostWaitTimer);
        this.hostWaitTimer = null;
        return;
      }
      remainSec--;
      if (remainSec <= 0) {
        this.leaveRoom();
        if (this.cb.onWaitExpired) this.cb.onWaitExpired();
      } else if (this.cb.onWaitTick) {
        this.cb.onWaitTick(remainSec);
      }
    }, 1000);
  }

  _startHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      if (this.isHost && !this.isConnected && this.publishedRoomPath && this.db) {
        this.db.ref(this.publishedRoomPath).update({ updatedAt: this._fbTimestamp() }).catch(() => {});
      }
      if (this.transport === 'peerjs') {
        if (this.conn?.open) {
          try { this.conn.send({ t: 'ping', ts: Date.now() }); } catch {}
        }
        return;
      }
      if (!this.myPlayerRef) return;
      const t0 = Date.now();
      this.myPlayerRef.update({ lastSeen: this._fbTimestamp() }).then(() => {
        this.pingMs = Math.max(10, Math.min(350, Date.now() - t0));
        if (this.cb.onPingUpdate) this.cb.onPingUpdate(this.pingMs);
      }).catch(() => {});
    }, 4500);
  }

  _attachFirebaseListeners(meta) {
    if (!this.roomRef) return;

    this._listen(this.roomRef.child('players'), 'value', (snap) => {
      const players = snap.val() || {};
      const otherId = Object.keys(players).find((id) => id !== this.myId);
      const other = otherId ? players[otherId] : null;
      const wasConnected = this.isConnected;
      this.opponent = other;
      this.isConnected = Boolean(other);

      if (this.isConnected && !wasConnected) {
        if (this.isHost) this._updatePublicRoomPlayerCount(2);
        if (this.hostWaitTimer) {
          clearInterval(this.hostWaitTimer);
          this.hostWaitTimer = null;
        }
        if (this.cb.onMatchReady) {
          this.cb.onMatchReady({
            roomCode: this.roomCode,
            mySeat: this.mySeat,
            opponent: other,
            meta,
          });
        }
      } else if (!this.isConnected && wasConnected) {
        if (this.isHost) this._updatePublicRoomPlayerCount(1);
        if (this.cb.onOpponentLeft) this.cb.onOpponentLeft();
      }
    });

    const mgRef = this.roomRef.child('minigames');
    const isFreshMsg = (val) => {
      if (!val || val.by === this.myId) return false;
      if (this.matchGen && val.gen !== this.matchGen) return false;
      return true;
    };

    this._listen(mgRef.child('aim'), 'value', (snap) => {
      const val = snap.val();
      if (!isFreshMsg(val)) return;
      if (this.cb.onRemoteAim) this.cb.onRemoteAim(val);
    });

    this._listen(mgRef.child('shot'), 'value', (snap) => {
      const val = snap.val();
      if (!isFreshMsg(val)) return;
      if (val.seq <= this.lastShotSeqSeen) return;
      this.lastShotSeqSeen = val.seq;
      if (this.cb.onRemoteShot) this.cb.onRemoteShot(val);
    });

    this._listen(mgRef.child('state'), 'value', (snap) => {
      const val = snap.val();
      if (!isFreshMsg(val)) return;
      if (val.seq <= this.lastStateSeqSeen) return;
      this.lastStateSeqSeen = val.seq;
      if (this.cb.onRemoteState) this.cb.onRemoteState(val);
    });

    this._listen(mgRef.child('pushOutChoice'), 'value', (snap) => {
      const val = snap.val();
      if (!isFreshMsg(val)) return;
      if (val.seq <= this.lastPushChoiceSeqSeen) return;
      this.lastPushChoiceSeqSeen = val.seq;
      if (this.cb.onRemotePushOutChoice) this.cb.onRemotePushOutChoice(val);
    });

    this._listen(mgRef.child('chat'), 'value', (snap) => {
      const val = snap.val();
      if (!isFreshMsg(val)) return;
      if (val.seq <= this.lastChatSeqSeen) return;
      this.lastChatSeqSeen = val.seq;
      if (this.cb.onRemoteChat) this.cb.onRemoteChat(val);
    });

    this._listen(mgRef.child('modeSwitch'), 'value', (snap) => {
      const val = snap.val();
      if (!isFreshMsg(val)) return;
      if (val.seq <= this.lastModeSwitchSeqSeen) return;
      this.lastModeSwitchSeqSeen = val.seq;
      if (this.cb.onRemoteModeSwitch) this.cb.onRemoteModeSwitch(val);
    });

    this._listen(mgRef.child('rematch'), 'value', (snap) => {
      const val = snap.val();
      if (!val) return;
      const voterKeys = Object.keys(val).filter((k) => k !== 'seed' && k !== 'gameType' && val[k]);
      const bothReady = voterKeys.length >= 2 && Boolean(val.seed);
      if (this.cb.onRematchUpdate) {
        this.cb.onRematchUpdate({
          myVoted: Boolean(val[this.myId]),
          opponentVoted: voterKeys.some((k) => k !== this.myId),
          bothReady,
          seed: val.seed || null,
          gameType: (val.gameType === '8ball' || val.gameType === '9ball') ? val.gameType : null,
        });
      }
    });
  }

  sendAim(payload) {
    if (!this.isConnected) return;
    const now = performance.now();
    if (now - this.lastAimSentAt < 65) return;
    this.lastAimSentAt = now;

    const data = {
      gen: this.matchGen,
      by: this.myId,
      seat: this.mySeat,
      angle: Number(payload.angle.toFixed(4)),
      power: Number(payload.power.toFixed(3)),
      tipX: Number(payload.tipX.toFixed(3)),
      tipY: Number(payload.tipY.toFixed(3)),
      cueX: Number(payload.cueX.toFixed(2)),
      cueY: Number(payload.cueY.toFixed(2)),
      calledPocket: payload.calledPocket ?? null,
      cueSkinId: payload.cueSkinId || 'classicMaple',
      isDragging: Boolean(payload.isDragging),
      ts: Date.now(),
    };

    if (this.transport === 'peerjs') {
      try { if (this.conn?.open) this.conn.send({ t: 'aim', data }); } catch {}
      return;
    }
    this.roomRef?.child('minigames/aim').set(data).catch(() => {});
  }

  sendShot(payload) {
    if (!this.isConnected) return;
    this.shotSeqCounter += 1;
    const data = {
      gen: this.matchGen,
      seq: this.shotSeqCounter,
      by: this.myId,
      seat: this.mySeat,
      angle: payload.angle,
      power: payload.power,
      tipX: payload.tipX,
      tipY: payload.tipY,
      cueX: payload.cueX,
      cueY: payload.cueY,
      calledPocket: payload.calledPocket ?? null,
      cueSkinId: payload.cueSkinId || 'classicMaple',
      pushOut: Boolean(payload.pushOut),
    };
    if (this.transport === 'peerjs') {
      try { if (this.conn?.open) this.conn.send({ t: 'shot', data }); } catch {}
      return;
    }
    this.roomRef?.child('minigames/shot').set(data).catch(() => {});
  }

  sendPostShotState(balls, matchState) {
    if (!this.isConnected) return;
    this.shotSeqCounter += 1;
    const encodedState = encodeMatchState(matchState);
    const data = {
      gen: this.matchGen,
      seq: this.shotSeqCounter,
      by: this.myId,
      seat: this.mySeat,
      balls,
      matchState: encodedState,
    };
    if (this.transport === 'peerjs') {
      try { if (this.conn?.open) this.conn.send({ t: 'state', data }); } catch {}
      return;
    }
    this.roomRef?.child('minigames/state').set(data).catch(() => {});
  }

  sendPushOutChoice(takeShot) {
    if (!this.isConnected) return;
    this.shotSeqCounter += 1;
    const data = {
      gen: this.matchGen,
      seq: this.shotSeqCounter,
      by: this.myId,
      seat: this.mySeat,
      takeShot: Boolean(takeShot),
    };
    if (this.transport === 'peerjs') {
      try { if (this.conn?.open) this.conn.send({ t: 'pushOutChoice', data }); } catch {}
      return;
    }
    this.roomRef?.child('minigames/pushOutChoice').set(data).catch(() => {});
  }

  sendChat(text) {
    if (!this.isConnected) return;
    this.shotSeqCounter += 1;
    const data = {
      gen: this.matchGen,
      seq: this.shotSeqCounter,
      by: this.myId,
      seat: this.mySeat,
      text: String(text || '').slice(0, 80),
      ts: Date.now(),
    };
    if (this.transport === 'peerjs') {
      try { if (this.conn?.open) this.conn.send({ t: 'chat', data }); } catch {}
      return;
    }
    this.roomRef?.child('minigames/chat').set(data).catch(() => {});
  }

  sendModeSwitch(payload) {
    if (!this.isConnected) return;
    this.shotSeqCounter += 1;
    const gameType = payload?.gameType === '9ball' ? '9ball' : '8ball';
    const data = {
      gen: this.matchGen,
      seq: this.shotSeqCounter,
      by: this.myId,
      seat: this.mySeat,
      gameType,
      seed: Number(payload?.seed) || Date.now(),
      ts: Date.now(),
    };
    if (this.localMeta) {
      this.localMeta = { ...this.localMeta, gameType, seed: data.seed };
    }
    if (this.publishedRoomPath && this.db) {
      this.db.ref(this.publishedRoomPath).update({ gameType, updatedAt: this._fbTimestamp() }).catch(() => {});
    }
    if (this.transport === 'peerjs') {
      try { if (this.conn?.open) this.conn.send({ t: 'modeSwitch', data }); } catch {}
      return;
    }
    if (this.roomRef) {
      this.roomRef.child('meta/gameType').set(gameType).catch(() => {});
      this.roomRef.child('minigames/modeSwitch').set(data).catch(() => {});
    }
  }

  async voteRematch(nextSeed, nextGameType = null) {
    const cleanGt = (nextGameType === '8ball' || nextGameType === '9ball') ? nextGameType : null;
    if (cleanGt) this.rematchGameType = cleanGt;
    if (this.transport === 'peerjs') {
      this.myRematchVoted = true;
      if (this.isHost) this.rematchSeed = nextSeed;
      try {
        if (this.conn?.open) {
          this.conn.send({
            t: 'rematch',
            voted: true,
            seed: this.isHost ? this.rematchSeed : undefined,
            gameType: cleanGt || undefined,
          });
        }
      } catch {}
      if (this.cb.onRematchUpdate) {
        this.cb.onRematchUpdate({
          myVoted: this.myRematchVoted,
          opponentVoted: this.oppRematchVoted,
          bothReady: this.myRematchVoted && this.oppRematchVoted && Boolean(this.rematchSeed),
          seed: this.rematchSeed,
          gameType: this.rematchGameType,
        });
      }
      return;
    }

    if (!this.roomRef) return;
    const remRef = this.roomRef.child('minigames/rematch');
    if (cleanGt) {
      await remRef.child('gameType').set(cleanGt);
    }
    await remRef.child(this.myId).set(true);
    if (this.isHost) {
      await remRef.child('seed').set(nextSeed);
    }
  }

  async clearRematch() {
    this.myRematchVoted = false;
    this.oppRematchVoted = false;
    this.rematchSeed = null;
    this.rematchGameType = null;
    if (this.transport === 'firebase' && this.roomRef) {
      await this.roomRef.child('minigames/rematch').remove().catch(() => {});
    }
  }

  async leaveRoom() {
    this._detachRoomListeners();
    if (this.conn) {
      try { this.conn.close(); } catch {}
      this.conn = null;
    }
    if (this.peer) {
      try { this.peer.destroy(); } catch {}
      this.peer = null;
    }
    if (this.myPlayerRef) {
      try {
        this.myPlayerRef.onDisconnect().cancel();
        await this.myPlayerRef.remove();
      } catch {}
      this.myPlayerRef = null;
    }
    await this._unpublishPublicRoom();
    if (this.isHost && !this.isConnected && this.roomRef && this.transport === 'firebase') {
      try {
        await this.roomRef.remove();
      } catch {}
    }
    this.roomRef = null;
    this.roomCode = null;
    this.matchGen = '';
    this.isHost = false;
    this.isConnected = false;
    this.opponent = null;
  }
}
