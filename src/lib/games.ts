/* 모션 메카닉 게임 규칙 (화면과 분리해 시험할 수 있게 둡니다)
   좌표는 MediaPipe 정규화 좌표(0~1). 각도·거리는 화면 비율(aspect)을 보정해서 계산합니다. */

export interface GPt { x: number; y: number; visibility?: number }
export type GFrame = GPt[];

export type GameKind = "attack" | "hold" | "target" | "tempo" | "duel";
export const GAMES: { key: GameKind; name: string; desc: string }[] = [
  { key: "attack", name: "타임 어택", desc: "정해진 시간에 몇 회" },
  { key: "hold", name: "버티기", desc: "자세를 오래 유지" },
  { key: "target", name: "타겟 터치", desc: "뜨는 표적을 손으로" },
  { key: "tempo", name: "템포", desc: "박자에 맞춰 정확하게" },
  { key: "duel", name: "2인 대결", desc: "나란히 서서 동시에" },
];

const I = { nose: 0, lsh: 11, rsh: 12, lel: 13, rel: 14, lwr: 15, rwr: 16, lidx: 19, ridx: 20, lhip: 23, rhip: 24, lkn: 25, rkn: 26, lan: 27, ran: 28 };
const seen = (f: GFrame, i: number, t = 0.35) => (f[i]?.visibility ?? 1) > t;

/** 화면 비율을 보정한 각도 (b가 꼭짓점) */
export function angA(a: GPt, b: GPt, c: GPt, aspect: number): number {
  const v1 = { x: (a.x - b.x) * aspect, y: a.y - b.y };
  const v2 = { x: (c.x - b.x) * aspect, y: c.y - b.y };
  const d = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y) || 1);
  return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
}

/* ══ 버티기 ══ */
export type HoldKey = "hold_squat" | "hold_plank" | "hold_t";
export const HOLDS: { key: HoldKey; name: string; view: "front" | "side"; tip: string }[] = [
  { key: "hold_squat", name: "스쿼트 홀드", view: "front", tip: "정면에서 무릎을 굽힌 채 버티세요. 무릎 각도 130° 이하를 유지해야 시간이 갑니다" },
  { key: "hold_plank", name: "플랭크", view: "side", tip: "카메라 옆으로 엎드려 몸 옆면이 보이게. 어깨·골반·발목이 일직선이어야 합니다" },
  { key: "hold_t", name: "T자 버티기", view: "front", tip: "정면에서 양팔을 어깨 높이로 쭉 벌리고 버티세요" },
];
export const HOLD_OF = (k: HoldKey) => HOLDS.find((h) => h.key === k)!;
export const HOLD_SQUAT_MAX = 130;  // 무릎 각도가 이보다 크면 '서 있는 것'으로 봅니다
export const HOLD_BREAK_MS = 1500;  // 이만큼 연속으로 무너지면 끝
export const HOLD_START_MS = 8000;  // 시작 신호 뒤 이 시간 안에 자세를 잡아야 합니다
export const HOLD_MAX_S = 600;

export type HoldCheck = { ok: boolean; seen: boolean; hint: string };
export function holdCheck(key: HoldKey, f: GFrame | null, aspect: number): HoldCheck {
  if (!f) return { ok: false, seen: false, hint: "화면 안에 들어와 주세요" };
  if (key === "hold_squat") {
    const ks = ([[I.lhip, I.lkn, I.lan], [I.rhip, I.rkn, I.ran]] as const)
      .filter(([a, b, c]) => seen(f, a) && seen(f, b) && seen(f, c))
      .map(([a, b, c]) => angA(f[a], f[b], f[c], aspect));
    if (!ks.length) return { ok: false, seen: false, hint: "무릎과 발목이 보이게 서 주세요" };
    const k = ks.reduce((s, v) => s + v, 0) / ks.length;
    return k <= HOLD_SQUAT_MAX ? { ok: true, seen: true, hint: "" } : { ok: false, seen: true, hint: "무릎을 더 굽히세요" };
  }
  if (key === "hold_plank") {
    // 카메라에 가까운 쪽 (보이는 정도가 더 높은 쪽)
    const sc = (ids: number[]) => ids.reduce((s, i) => s + (f[i]?.visibility ?? 0), 0);
    const left = sc([I.lsh, I.lhip, I.lan, I.lkn]) >= sc([I.rsh, I.rhip, I.ran, I.rkn]);
    const sh = left ? I.lsh : I.rsh, hp = left ? I.lhip : I.rhip;
    const ft = seen(f, left ? I.lan : I.ran) ? (left ? I.lan : I.ran) : (left ? I.lkn : I.rkn);
    if (!seen(f, sh) || !seen(f, hp) || !seen(f, ft)) return { ok: false, seen: false, hint: "어깨·골반·발이 보이게 옆으로 엎드려 주세요" };
    const line = angA(f[sh], f[hp], f[ft], aspect);
    const dx = Math.abs(f[ft].x - f[sh].x) * aspect, dy = Math.abs(f[ft].y - f[sh].y);
    const tilt = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (tilt > 35) return { ok: false, seen: true, hint: "몸을 바닥과 수평으로" };
    if (line < 160) return { ok: false, seen: true, hint: "엉덩이가 처지거나 들렸어요 — 일직선으로" };
    return { ok: true, seen: true, hint: "" };
  }
  // T자: 양팔 어깨 높이 + 팔꿈치 펴기
  const side = (s: number, e: number, w: number, h: number) => {
    if (!seen(f, s) || !seen(f, e) || !seen(f, w) || !seen(f, h)) return null;
    return { abd: angA(f[e], f[s], f[h], aspect), elb: angA(f[s], f[e], f[w], aspect) };
  };
  const a = side(I.lsh, I.lel, I.lwr, I.lhip), b = side(I.rsh, I.rel, I.rwr, I.rhip);
  if (!a || !b) return { ok: false, seen: false, hint: "양팔과 골반이 보이게 서 주세요" };
  if (a.abd < 65 || b.abd < 65) return { ok: false, seen: true, hint: "팔을 어깨 높이까지 올리세요" };
  if (a.abd > 120 || b.abd > 120) return { ok: false, seen: true, hint: "팔을 어깨 높이로 내리세요" };
  if (a.elb < 140 || b.elb < 140) return { ok: false, seen: true, hint: "팔꿈치를 쭉 펴세요" };
  return { ok: true, seen: true, hint: "" };
}

/** 한 프레임만큼 버티기 상태를 진행합니다. 끝나야 하면 true */
export type HoldState = { started: boolean; ms: number; brk: number; runAt: number; last: number; wobble: number };
export const newHold = (now: number): HoldState => ({ started: false, ms: 0, brk: 0, runAt: now, last: now, wobble: 0 });
export function holdStep(s: HoldState, ok: boolean, now: number): boolean {
  const dt = Math.min(200, Math.max(0, now - s.last)); // 탭 전환 등으로 프레임이 끊겨도 한 번에 크게 늘지 않게
  s.last = now;
  if (!s.started) {
    if (ok) s.started = true;
    else return now - s.runAt > HOLD_START_MS;
  }
  if (ok) { s.ms += dt; s.brk = 0; }
  else {
    if (s.brk === 0) s.wobble += 1;
    s.brk += dt;
    if (s.brk > HOLD_BREAK_MS) return true;
  }
  return s.ms >= HOLD_MAX_S * 1000;
}

/* ══ 타겟 터치 ══
   표적 좌표는 '보정 좌표' (X = x * aspect, Y = y). 이 단위의 1 = 화면 높이. */
export type TgtKey = "tgt_upper" | "tgt_full";
export const TGTS: { key: TgtKey; name: string; tip: string }[] = [
  { key: "tgt_upper", name: "손 터치", tip: "제자리에서 손이 닿는 범위에 표적이 뜹니다. 손으로 쳐서 없애세요" },
  { key: "tgt_full", name: "전신 터치", tip: "무릎 높이에도 표적이 떠서 앉거나 숙여야 닿습니다" },
];
export const TGT_OF = (k: TgtKey) => TGTS.find((t) => t.key === k)!;
export const TGT_TIMEOUT = 4000;   // 이 시간 안에 못 맞히면 다른 곳에 새로 뜹니다
export type Target = { X: number; Y: number; r: number };

/** 몸 기준점: 어깨 중앙·골반 중앙·어깨너비·몸통 길이 (보정 좌표) */
export function bodyRef(f: GFrame, aspect: number) {
  if (![I.lsh, I.rsh, I.lhip, I.rhip].every((i) => seen(f, i, 0.5))) return null;
  const S = { X: ((f[I.lsh].x + f[I.rsh].x) / 2) * aspect, Y: (f[I.lsh].y + f[I.rsh].y) / 2 };
  const H = { X: ((f[I.lhip].x + f[I.rhip].x) / 2) * aspect, Y: (f[I.lhip].y + f[I.rhip].y) / 2 };
  const W = Math.abs(f[I.lsh].x - f[I.rsh].x) * aspect;
  const T = Math.hypot(S.X - H.X, S.Y - H.Y);
  if (T < 0.03) return null;
  return { S, H, W: Math.max(W, T * 0.45), T };
}

/** 손이 닿을 만한 곳에 새 표적. 직전 표적·지금 손 위치와는 떨어뜨립니다 */
export function spawnTarget(f: GFrame, key: TgtKey, aspect: number, prev: Target | null, rnd: () => number = Math.random): Target | null {
  const b = bodyRef(f, aspect);
  if (!b) return null;
  const r = Math.max(b.W * 0.42, 0.035);
  const hands = handPts(f, aspect);
  for (let i = 0; i < 30; i++) {
    let X: number, Y: number;
    if (key === "tgt_full" && rnd() < 0.45) {
      // 낮은 표적: 몸 앞쪽 무릎 높이 — 서서 팔을 내린 채로는 닿지 않습니다
      X = b.S.X + (rnd() * 2 - 1) * b.W * 0.9;
      Y = b.H.Y + b.T * (0.75 + rnd() * 0.3);
    } else {
      // 위·옆 표적: 어깨에서 팔 길이 안쪽, 머리 위부터 가슴 높이까지
      const sideSign = rnd() < 0.5 ? -1 : 1;
      X = b.S.X + sideSign * (b.W * 0.5 + b.T * (0.25 + rnd() * 0.75));
      Y = b.S.Y + b.T * (-0.95 + rnd() * 1.15);
    }
    const x = X / aspect;
    if (x < 0.1 || x > 0.9 || Y < 0.08 || Y > 0.92) continue;
    if (prev && Math.hypot(X - prev.X, Y - prev.Y) < b.T * 0.8) continue;
    if (hands.some((h) => Math.hypot(h.X - X, h.Y - Y) < r * 2)) continue;
    return { X, Y, r };
  }
  return null;
}

function handPts(f: GFrame, aspect: number) {
  return [I.lwr, I.rwr, I.lidx, I.ridx].filter((i) => seen(f, i, 0.3)).map((i) => ({ X: f[i].x * aspect, Y: f[i].y }));
}
export function hitTarget(f: GFrame, t: Target, aspect: number): boolean {
  return handPts(f, aspect).some((h) => Math.hypot(h.X - t.X, h.Y - t.Y) <= t.r * 1.15);
}

/* ══ 템포 ══
   3초에 한 번 '박자'. 2초 동안 내려가고(굽히고) 1초 동안 올라와서, 다 올라온 순간이 박자에 맞아야 합니다.
   횟수 판정은 올라오는 도중(가동범위 70%)에 일어나므로 그만큼 늦춰서 비교합니다. */
export const TEMPO_PERIOD = 3000;
export const TEMPO_DOWN = 2000;
export const TEMPO_LEAD = 330;      // 시뮬레이션: 1초에 걸쳐 올라오면 70% 지점이 꼭대기보다 약 370ms 이릅니다
export const TEMPO_PERFECT = 300;
export const TEMPO_GOOD = 650;
export const TEMPO_BEATS = 10;      // 30초 = 박자 10번
export const TEMPO_MAX = TEMPO_BEATS * 2;
export const TEMPO_WORDS: Record<string, [string, string]> = {
  squat: ["앉고", "일어나"], lunge: ["내려가고", "올라와"], press: ["내리고", "밀어 올려"], row: ["당기고", "내려"],
};
// 박자 하나에 한 번만 채점합니다. 같은 박자에 또 하면 -1점 —
// 박자를 무시하고 빠르게 몰아서 하면 우연히 걸리는 점수를 상쇄합니다. 놓친 박자는 0점.
export type TempoGrade = { grade: "perfect" | "good" | "miss" | "double"; pts: number; k: number; off: number };
/** runAt: 시작 시각, t: 횟수가 인정된 시각, usedK: 이미 채점한 박자 번호들 (이 함수가 채웁니다) */
export function gradeTempo(t: number, runAt: number, usedK: Set<number>): TempoGrade {
  const tt = t + TEMPO_LEAD - runAt;
  const k = Math.max(1, Math.min(TEMPO_BEATS, Math.round(tt / TEMPO_PERIOD)));
  const off = Math.round(tt - k * TEMPO_PERIOD);
  const a = Math.abs(off);
  if (usedK.has(k)) return { grade: "double", pts: -1, k, off };
  usedK.add(k);
  if (a <= TEMPO_PERFECT) return { grade: "perfect", pts: 2, k, off };
  if (a <= TEMPO_GOOD) return { grade: "good", pts: 1, k, off };
  return { grade: "miss", pts: 0, k, off };
}

/* ══ 2인 대결 ══
   화면은 거울처럼 보이므로 영상 x가 0.5보다 큰 사람이 화면 왼쪽입니다. */
export function splitDuel<T extends { c: { x: number }; size: number }>(cands: T[]): [T | null, T | null] {
  const big = (xs: T[]) => (xs.length ? xs.reduce((a, b) => (b.size > a.size ? b : a)) : null);
  return [big(cands.filter((c) => c.c.x > 0.5)), big(cands.filter((c) => c.c.x <= 0.5))];
}
