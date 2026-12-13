// Game constants, table geometry, ball catalog, themes, and deterministic PRNG

export const TABLE_W = 1000;
export const TABLE_H = 500;
export const BALL_R = 15.5;
export const BALL_DIAMETER = BALL_R * 2;
export const RAIL_THICK = 58;
export const HEAD_STRING_X = 250;
export const FOOT_SPOT = { x: 750, y: 250 };

// Physics constants (deterministic 960Hz multi-pass accumulated-impulse solver)
export const PHYSICS_DT = 1 / 120;
export const MICRO_STEPS = 8;            // 960 Hz internal micro-stepping
export const SOLVER_ITERS = 14;          // Damped Jacobi constraint iterations per micro-step
export const RESTITUTION_BALL = 0.965;
export const RESTITUTION_RAIL = 0.84;
export const RESTITUTION_JAW = 0.80;
export const MU_RAIL = 0.19;             // Real worsted cushion rubber friction (45deg banks + sharp reverse/running English)
export const MU_JAW = 0.19;              // Pocket jaw rubber friction
export const MU_BALL = 0.048;            // Polished phenolic ball-ball friction (authentic CIT/SIT throw & gear spin)
export const CLOTH_ROLL_DECEL = 64;      // px/s^2 fast Simonis tournament worsted cloth
export const CLOTH_SETTLE_DECEL = 96;    // px/s^2 crisp final settle under 90 px/s
export const CLOTH_SLIDE_MU = 245;       // px/s^2 sliding friction coupling (Follow/Draw)
export const SPIN_Z_DECEL = 3.8;         // rad/s^2 side spin decay
export const STOP_SPEED = 1.6;           // px/s smooth velvet settle threshold
export const STOP_SPIN = 0.08;
export const MIN_SHOT_SPEED = 28;        // Delicate feather-touch roll minimum
export const MAX_SHOT_SPEED = 2350;
export const POWER_CURVE = 1.62;         // Smooth quadratic-like control curve from touch to break
export const MAX_TIP_OFFSET = 0.85;      // clamped spin circle radius (0..1)
export const CANCEL_POWER_THRESHOLD = 0.06;

// Pocket & cushion geometry
export const CORNER_GAP = 42;
export const SIDE_GAP = 35;
export const JAW_R = 7.5;
export const CORNER_CAPTURE_R = 27.5;
export const SIDE_CAPTURE_R = 25.5;

export const POCKETS = [
  { id: 0, name: 'Góc Trên Trái',  x: -2,        y: -2,        r: CORNER_CAPTURE_R, kind: 'corner', visualR: 29 },
  { id: 1, name: 'Giữa Trên',      x: 500,       y: -11,       r: SIDE_CAPTURE_R,   kind: 'side',   visualR: 25 },
  { id: 2, name: 'Góc Trên Phải',  x: TABLE_W+2, y: -2,        r: CORNER_CAPTURE_R, kind: 'corner', visualR: 29 },
  { id: 3, name: 'Góc Dưới Trái',  x: -2,        y: TABLE_H+2, r: CORNER_CAPTURE_R, kind: 'corner', visualR: 29 },
  { id: 4, name: 'Giữa Dưới',      x: 500,       y: TABLE_H+11,r: SIDE_CAPTURE_R,   kind: 'side',   visualR: 25 },
  { id: 5, name: 'Góc Dưới Phải',  x: TABLE_W+2, y: TABLE_H+2, r: CORNER_CAPTURE_R, kind: 'corner', visualR: 29 },
];

// Build cushion wall segments + rounded jaw knuckle posts + pocket backstops
function buildTableGeometry() {
  const cg = CORNER_GAP;
  const sg = SIDE_GAP;
  const jr = JAW_R;
  const W = TABLE_W;
  const H = TABLE_H;
  const d45 = Math.SQRT1_2 * jr;

  // Flat main rails + angled pocket throat jaws + backstops behind pockets
  const segments = [
    // Main flat rails (inward normal nx, ny points toward playable felt)
    { x1: cg,     y1: 0,  x2: W/2 - sg, y2: 0,  nx: 0,  ny: 1,  isRail: true }, // Top-left
    { x1: W/2+sg, y1: 0,  x2: W - cg,   y2: 0,  nx: 0,  ny: 1,  isRail: true }, // Top-right
    { x1: cg,     y1: H,  x2: W/2 - sg, y2: H,  nx: 0,  ny: -1, isRail: true }, // Bottom-left
    { x1: W/2+sg, y1: H,  x2: W - cg,   y2: H,  nx: 0,  ny: -1, isRail: true }, // Bottom-right
    { x1: 0,      y1: cg, x2: 0,        y2: H - cg, nx: 1, ny: 0, isRail: true }, // Left
    { x1: W,      y1: cg, x2: W,        y2: H - cg, nx: -1,ny: 0, isRail: true }, // Right

    // Top-Left corner pocket throats & backstop
    { x1: cg - d45, y1: -jr + d45, x2: cg - d45 - 24, y2: -jr + d45 - 24, isRail: false },
    { x1: -jr + d45, y1: cg - d45, x2: -jr + d45 - 24, y2: cg - d45 - 24, isRail: false },
    { x1: cg - d45 - 24, y1: -jr + d45 - 24, x2: -jr + d45 - 24, y2: cg - d45 - 24, isRail: false },

    // Top-Right corner pocket throats & backstop
    { x1: W - cg + d45, y1: -jr + d45, x2: W - cg + d45 + 24, y2: -jr + d45 - 24, isRail: false },
    { x1: W + jr - d45, y1: cg - d45, x2: W + jr - d45 + 24, y2: cg - d45 - 24, isRail: false },
    { x1: W - cg + d45 + 24, y1: -jr + d45 - 24, x2: W + jr - d45 + 24, y2: cg - d45 - 24, isRail: false },

    // Bottom-Left corner pocket throats & backstop
    { x1: cg - d45, y1: H + jr - d45, x2: cg - d45 - 24, y2: H + jr - d45 + 24, isRail: false },
    { x1: -jr + d45, y1: H - cg + d45, x2: -jr + d45 - 24, y2: H - cg + d45 + 24, isRail: false },
    { x1: cg - d45 - 24, y1: H + jr - d45 + 24, x2: -jr + d45 - 24, y2: H - cg + d45 + 24, isRail: false },

    // Bottom-Right corner pocket throats & backstop
    { x1: W - cg + d45, y1: H + jr - d45, x2: W - cg + d45 + 24, y2: H + jr - d45 + 24, isRail: false },
    { x1: W + jr - d45, y1: H - cg + d45, x2: W + jr - d45 + 24, y2: H - cg + d45 + 24, isRail: false },
    { x1: W - cg + d45 + 24, y1: H + jr - d45 + 24, x2: W + jr - d45 + 24, y2: H - cg + d45 + 24, isRail: false },

    // Top-Side pocket throats & backstop
    { x1: W/2 - sg + 6, y1: -jr, x2: W/2 - sg + 14, y2: -38, isRail: false },
    { x1: W/2 + sg - 6, y1: -jr, x2: W/2 + sg - 14, y2: -38, isRail: false },
    { x1: W/2 - sg + 14, y1: -38, x2: W/2 + sg - 14, y2: -38, isRail: false },

    // Bottom-Side pocket throats & backstop
    { x1: W/2 - sg + 6, y1: H + jr, x2: W/2 - sg + 14, y2: H + 38, isRail: false },
    { x1: W/2 + sg - 6, y1: H + jr, x2: W/2 + sg - 14, y2: H + 38, isRail: false },
    { x1: W/2 - sg + 14, y1: H + 38, x2: W/2 + sg - 14, y2: H + 38, isRail: false },
  ];

  // 12 cushion jaw knuckles seamlessly tangent to main rail surfaces
  const jaws = [
    { x: cg,       y: -jr,    r: jr }, // Top-Left horizontal jaw
    { x: W/2 - sg, y: -jr,    r: jr }, // Top-Side left jaw
    { x: W/2 + sg, y: -jr,    r: jr }, // Top-Side right jaw
    { x: W - cg,   y: -jr,    r: jr }, // Top-Right horizontal jaw
    { x: cg,       y: H + jr, r: jr }, // Bottom-Left horizontal jaw
    { x: W/2 - sg, y: H + jr, r: jr }, // Bottom-Side left jaw
    { x: W/2 + sg, y: H + jr, r: jr }, // Bottom-Side right jaw
    { x: W - cg,   y: H + jr, r: jr }, // Bottom-Right horizontal jaw
    { x: -jr,      y: cg,     r: jr }, // Left-Top vertical jaw
    { x: -jr,      y: H - cg, r: jr }, // Left-Bottom vertical jaw
    { x: W + jr,   y: cg,     r: jr }, // Right-Top vertical jaw
    { x: W + jr,   y: H - cg, r: jr }, // Right-Bottom vertical jaw
  ];

  return { segments, jaws };
}

export const TABLE_GEOMETRY = buildTableGeometry();

// Official Aramith Tournament Phenolic Ball Palette (3-stop translucent resin depth)
export const BALL_COLORS = {
  0:  { hi: '#fffef9', base: '#f5f0e1', deep: '#cbc3ad', stripe: false, name: 'Bi Cái' },
  1:  { hi: '#ffe566', base: '#f6ad0b', deep: '#9c5600', stripe: false, name: 'Bi 1 Vàng' },
  2:  { hi: '#4e91ff', base: '#1552cc', deep: '#072268', stripe: false, name: 'Bi 2 Xanh Dương' },
  3:  { hi: '#ff5e5e', base: '#dc1f26', deep: '#6c070b', stripe: false, name: 'Bi 3 Đỏ' },
  4:  { hi: '#a364ff', base: '#6222b8', deep: '#280758', stripe: false, name: 'Bi 4 Tím' },
  5:  { hi: '#ff944d', base: '#ec5b0e', deep: '#7a2500', stripe: false, name: 'Bi 5 Cam' },
  6:  { hi: '#3ad174', base: '#12853e', deep: '#053b19', stripe: false, name: 'Bi 6 Xanh Lá' },
  7:  { hi: '#d43f52', base: '#871625', deep: '#3b040c', stripe: false, name: 'Bi 7 Đỏ Đô' },
  8:  { hi: '#3a3f4d', base: '#161820', deep: '#030406', stripe: false, name: 'Bi 8 Đen' },
  9:  { hi: '#ffe566', base: '#f6ad0b', deep: '#9c5600', stripe: true,  name: 'Bi 9 Sọc Vàng' },
  10: { hi: '#4e91ff', base: '#1552cc', deep: '#072268', stripe: true,  name: 'Bi 10 Sọc Xanh Dương' },
  11: { hi: '#ff5e5e', base: '#dc1f26', deep: '#6c070b', stripe: true,  name: 'Bi 11 Sọc Đỏ' },
  12: { hi: '#a364ff', base: '#6222b8', deep: '#280758', stripe: true,  name: 'Bi 12 Sọc Tím' },
  13: { hi: '#ff944d', base: '#ec5b0e', deep: '#7a2500', stripe: true,  name: 'Bi 13 Sọc Cam' },
  14: { hi: '#3ad174', base: '#12853e', deep: '#053b19', stripe: true,  name: 'Bi 14 Sọc Xanh Lá' },
  15: { hi: '#d43f52', base: '#871625', deep: '#3b040c', stripe: true,  name: 'Bi 15 Sọc Đỏ Đô' },
};

export const SECRET_CUE_PASSWORD = 'bopbop';

// Table felt & ornate rail themes (Sydney Emerald matches reference 8BP screenshot)
export const TABLE_THEMES = {
  sydneyEmerald: {
    id: 'sydneyEmerald',
    name: 'Sydney Xanh Ngọc (Mẫu)',
    railArt: 'sydney',
    feltCenter: '#18b55c',
    feltMid: '#0b8c42',
    feltEdge: '#055326',
    cushion: '#0d8842',
    cushionLight: '#24c868',
    cushionDark: '#065527',
    cushionHighlight: '#67f5a3',
    railTop: '#f3c67f',
    railMid: '#ba6c23',
    railDark: '#632e09',
    railAccent: '#fde6b6',
  },
  classic8bp: {
    id: 'classic8bp',
    name: 'London Xanh Dương',
    railArt: 'classic',
    feltCenter: '#2e9ed0',
    feltMid: '#2183b2',
    feltEdge: '#155c82',
    cushion: '#114d6e',
    cushionLight: '#1c6d99',
    cushionDark: '#0b364f',
    cushionHighlight: '#4cc4f4',
    railTop: '#8f2c27',
    railMid: '#6d1d1a',
    railDark: '#47100e',
    railAccent: '#b0423b',
  },
  sakuraPastel: {
    id: 'sakuraPastel',
    name: 'Tokyo Sakura Cute',
    railArt: 'sakura',
    feltCenter: '#20a89a',
    feltMid: '#158377',
    feltEdge: '#0c574f',
    cushion: '#107066',
    cushionLight: '#2fc2b2',
    cushionDark: '#084740',
    cushionHighlight: '#64ebdc',
    railTop: '#fbcfe8',
    railMid: '#db2777',
    railDark: '#701a45',
    railAccent: '#fdf2f8',
  },
  royalCrimson: {
    id: 'royalCrimson',
    name: 'Vegas Đỏ Đô Vàng',
    railArt: 'crimson',
    feltCenter: '#b32d3f',
    feltMid: '#8a1e2e',
    feltEdge: '#5e111d',
    cushion: '#540e18',
    cushionLight: '#cf3e52',
    cushionDark: '#36070d',
    cushionHighlight: '#f47285',
    railTop: '#3e4452',
    railMid: '#232732',
    railDark: '#12151c',
    railAccent: '#facc15',
  },
};

// Specialist High-Tech & Luxury Cue Sticks with Gameplay Abilities & Stats (1..10)
export const CUE_SKINS = {
  classicMaple: {
    id: 'classicMaple',
    name: 'Carbon Core MK-I',
    rarity: 'CÂN BẰNG',
    category: 'balanced',
    secret: false,
    motif: 'classic',
    stats: { force: 5, aim: 5, spin: 5, time: 5 },
    ability: {
      id: 'balanced',
      name: 'Khung Carbon Cân Bằng',
      tag: 'CÂN BẰNG',
      desc: 'Phản hồi lực tuyến tính ổn định, cân bằng toàn diện.',
    },
    fxColor: '#38bdf8',
    shaft: '#f1f5f9',
    forearm: '#1e293b',
    wrap: '#0f172a',
    butt: '#334155',
    ring: '#38bdf8',
    accent: '#bae6fd',
    tipColor: '#0284c7',
  },
  titanBreaker: {
    id: 'titanBreaker',
    name: 'Titan Pulse X-10',
    rarity: 'FULL LỰC',
    category: 'power',
    secret: false,
    motif: 'titan',
    stats: { force: 10, aim: 5, spin: 5, time: 5 },
    ability: {
      id: 'breakSurge',
      name: 'Xung Kích Phá Bi',
      tag: 'FULL LỰC',
      desc: '10/10 lực tối đa + tăng 12% uy lực cú phá bi mở bàn cùng sóng xung kích.',
    },
    fxColor: '#f97316',
    shaft: '#fed7aa',
    forearm: '#431407',
    wrap: '#18181b',
    butt: '#9a3412',
    ring: '#f97316',
    accent: '#fdba74',
    tipColor: '#ea580c',
  },
  laserSniper: {
    id: 'laserSniper',
    name: 'Aegis Optic S-10',
    rarity: 'TIA NGẮM DÀI',
    category: 'aim',
    secret: false,
    motif: 'optic',
    stats: { force: 6, aim: 10, spin: 6, time: 6 },
    ability: {
      id: 'opticSight',
      name: 'Tâm Ngắm Quang Học',
      tag: 'TIA NGẮM DÀI',
      desc: 'Kéo dài tia ngắm mục tiêu vượt trội (46% đường lỗ) + tia bật bi cái dài 1.7x.',
    },
    fxColor: '#22d3ee',
    shaft: '#ecfeff',
    forearm: '#083344',
    wrap: '#0f172a',
    butt: '#155e75',
    ring: '#22d3ee',
    accent: '#67e8f9',
    tipColor: '#06b6d4',
  },
  chronoMaster: {
    id: 'chronoMaster',
    name: 'Chronos Quantum T-10',
    rarity: 'SIÊU THỜI GIAN',
    category: 'time',
    secret: false,
    motif: 'chrono',
    stats: { force: 6, aim: 7, spin: 7, time: 10 },
    ability: {
      id: 'timeExtend',
      name: 'Đồng Hồ Thời Không',
      tag: 'SIÊU THỜI GIAN',
      desc: '56 giây mỗi lượt đánh + thưởng ngay +8 giây mỗi lần ăn bi hợp lệ.',
    },
    fxColor: '#34d399',
    shaft: '#ecfdf5',
    forearm: '#064e3b',
    wrap: '#0f172a',
    butt: '#047857',
    ring: '#34d399',
    accent: '#a7f3d0',
    tipColor: '#10b981',
  },
  vortexSpin: {
    id: 'vortexSpin',
    name: 'Vortex Magnet V-10',
    rarity: 'FULL XOÁY',
    category: 'spin',
    secret: false,
    motif: 'vortex',
    stats: { force: 7, aim: 6, spin: 10, time: 6 },
    ability: {
      id: 'zeroSquirt',
      name: 'Khử Lệch Ép Phê',
      tag: 'FULL XOÁY',
      desc: 'Vùng đặt xoáy rộng tối đa + giảm 55% độ lệch đầu cơ khi ép phê trái/phải mạnh.',
    },
    fxColor: '#a855f7',
    shaft: '#f5f3ff',
    forearm: '#3b0764',
    wrap: '#18181b',
    butt: '#6b21a8',
    ring: '#c084fc',
    accent: '#e9d5ff',
    tipColor: '#9333ea',
  },
  bankPhantom: {
    id: 'bankPhantom',
    name: 'Phantom Prism B-9',
    rarity: 'ĐỌC BĂNG',
    category: 'special',
    secret: false,
    motif: 'prism',
    stats: { force: 8, aim: 9, spin: 8, time: 6 },
    ability: {
      id: 'bankRadar',
      name: 'Radar Phản Xạ Băng',
      tag: 'ĐỌC BĂNG',
      desc: 'Phóng dài tia phản xạ băng 2.4x (185px) kèm tính xoáy khi đánh băng & chạy bi.',
    },
    fxColor: '#818cf8',
    shaft: '#e0e7ff',
    forearm: '#1e1b4b',
    wrap: '#0f172a',
    butt: '#312e81',
    ring: '#818cf8',
    accent: '#c7d2fe',
    tipColor: '#4f46e5',
  },
  royalDragon: {
    id: 'royalDragon',
    name: 'Imperial Apex Gold',
    rarity: 'HOÀNG KIM',
    category: 'special',
    secret: false,
    motif: 'dragon',
    stats: { force: 9, aim: 8, spin: 9, time: 8 },
    ability: {
      id: 'goldBonus',
      name: 'Uy Lực Hoàng Kim',
      tag: 'HOÀNG KIM',
      desc: 'Chỉ số cao toàn diện, tia băng tăng cường 1.6x + thưởng thêm 50% xu thắng trận.',
    },
    fxColor: '#eab308',
    shaft: '#fef3c7',
    forearm: '#450a0a',
    wrap: '#18181b',
    butt: '#92400e',
    ring: '#facc15',
    accent: '#fde68a',
    tipColor: '#b91c1c',
  },
  bopbopSupreme: {
    id: 'bopbopSupreme',
    name: 'Hyperion BopBop Ω',
    rarity: 'BÍ MẬT',
    category: 'secret',
    secret: true,
    motif: 'bopbop',
    stats: { force: 10, aim: 10, spin: 10, time: 10 },
    ability: {
      id: 'omniSupreme',
      name: 'Toàn Năng Tối Thượng',
      tag: 'TỐI THƯỢNG',
      desc: 'Kích hoạt toàn bộ năng lực: Phá bi +12%, Tia ngắm 50%, Radar băng 210px, Khử lệch 60%, 58s (+8s/bi) & +100% xu.',
    },
    fxColor: '#38bdf8',
    shaft: '#f8fafc',
    forearm: '#312e81',
    wrap: '#1e1b4b',
    butt: '#831843',
    ring: '#fde047',
    accent: '#67e8f9',
    tipColor: '#22d3ee',
  },
};

export const LEGACY_CUE_MAP = {
  kittyPaw: 'titanBreaker',
  sakuraDream: 'laserSniper',
  bunnyCloud: 'chronoMaster',
  honeyBee: 'vortexSpin',
  galaxyCrystal: 'bankPhantom',
};

export function resolveCueSkinId(cueSkinId) {
  const mapped = LEGACY_CUE_MAP[cueSkinId] || cueSkinId;
  return CUE_SKINS[mapped] ? mapped : 'classicMaple';
}

export function getCueStatParams(cueSkinId) {
  const resolvedId = resolveCueSkinId(cueSkinId);
  const skin = CUE_SKINS[resolvedId] || CUE_SKINS.classicMaple;
  const st = skin.stats || { force: 5, aim: 5, spin: 5, time: 5 };
  const ability = skin.ability || { id: 'balanced', name: 'Cân Bằng', tag: 'CÂN BẰNG', desc: '' };
  const abId = ability.id;

  const baseMaxSpeed = 1650 + st.force * 115;
  const maxShotSpeed = abId === 'omniSupreme' ? 2860 : baseMaxSpeed;
  const breakSpeedMult = (abId === 'breakSurge' || abId === 'omniSupreme') ? 1.12 : 1.0;

  let aimTargetFrac = Math.min(1 / 3, 0.11 + st.aim * 0.022);
  let aimTargetLen = Math.round(42 + st.aim * 15);
  let aimDeflectLen = Math.round(24 + st.aim * 5.2);
  let aimRailReflectLen = Math.round(26 + st.aim * 5.6);

  if (abId === 'opticSight') {
    aimTargetFrac = 0.46;
    aimTargetLen = 265;
    aimDeflectLen = 115;
  } else if (abId === 'bankRadar') {
    aimRailReflectLen = 185;
  } else if (abId === 'goldBonus') {
    aimRailReflectLen = 115;
  } else if (abId === 'omniSupreme') {
    aimTargetFrac = 0.50;
    aimTargetLen = 295;
    aimDeflectLen = 130;
    aimRailReflectLen = 210;
  }

  let squirtRad = Math.max(0.0085, 0.021 - st.spin * 0.0011);
  if (abId === 'zeroSquirt') squirtRad *= 0.45;
  else if (abId === 'omniSupreme') squirtRad *= 0.40;

  let turnDuration = Math.round(18 + st.time * 2.8);
  if (abId === 'timeExtend') turnDuration = 56;
  else if (abId === 'omniSupreme') turnDuration = 58;

  return {
    cueId: skin.id,
    stats: st,
    abilityId: abId,
    ability,
    fxColor: skin.fxColor || '#38bdf8',
    maxShotSpeed,
    breakSpeedMult,
    aimTargetFrac,
    aimTargetLen,
    aimDeflectLen,
    aimRailReflectLen,
    maxTipOffset: 0.58 + st.spin * 0.035,
    spinMult: 0.74 + st.spin * 0.052,
    squirtRad,
    turnDuration,
    potTimeBonusSec: (abId === 'timeExtend' || abId === 'omniSupreme') ? 8 : 0,
    winCoinMult: abId === 'omniSupreme' ? 2.0 : (abId === 'goldBonus' ? 1.5 : 1.0),
  };
}

export const QUICK_CHATS = [
  'Đánh hay lắm!',
  'Đường bi quá chuẩn!',
  'Hơi xui một chút!',
  'Cẩn thận pha này nhé!',
  'Chúc may mắn!',
  'Phá bi mở màn!',
  'Đổi sang 9 Bi không?',
  'Đổi sang 8 Bi nhé!',
];

export const AVATAR_CHOICES = ['😎', '🤠', '🦊', '🐯', '🦁', '🐼', '👑', '🔥'];

export function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
