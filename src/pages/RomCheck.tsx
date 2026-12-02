import { useEffect, useRef, useState } from "react";
import { Camera, RotateCcw, Download, Maximize2, Minimize2, AlertTriangle, Plus, SwitchCamera } from "lucide-react";
import { ROMS, ROM_OF, romAngle, romGeom, viewOf, nearSideOf, feed, newTracker, romGrade, type RomKey, type RSide, type RPt, type Tracker } from "../lib/rom";
import { track } from "../lib/counter";

const BONES: [number, number][] = [[11, 12], [11, 23], [12, 24], [23, 24], [11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28], [0, 11], [0, 12]];
const card: React.CSSProperties = { background: "#fff", border: "1px solid #e2e8f0", borderRadius: 14, padding: 16 };
const GC = { good: "#16a34a", warn: "#d97706", bad: "#dc2626" };
const ko = (s: RSide) => (s === "L" ? "왼쪽" : "오른쪽");
type Lm = { detectForVideo: (v: HTMLVideoElement, t: number) => { landmarks?: RPt[][] }; close?: () => void };
type Saved = { key: RomKey; L: number | null; R: number | null; at: number };

export default function RomCheck() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const lmRef = useRef<Lm | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef(0);
  const keyRef = useRef<RomKey>("shFlex");
  const trRef = useRef<Record<RSide, Tracker>>({ L: newTracker(), R: newTracker() });
  const mirrorRef = useRef(true);

  const [key, setKey] = useState<RomKey>("shFlex");
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [err, setErr] = useState("");
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [full, setFull] = useState(false);
  const [live, setLive] = useState<{ view: "front" | "side" | null; near: RSide; cur: Record<RSide, number | null>; max: Record<RSide, number> }>({ view: null, near: "L", cur: { L: null, R: null }, max: { L: 0, R: 0 } });
  const [saved, setSaved] = useState<Saved[]>([]);
  const [name, setName] = useState("");

  const m = ROM_OF(key);

  useEffect(() => () => stop(true), []);
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  function stop(closeModel = false) {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop()); streamRef.current = null;
    if (closeModel) { lmRef.current?.close?.(); lmRef.current = null; }
  }

  function pick(k: RomKey) {
    setKey(k); keyRef.current = k;
    trRef.current = { L: newTracker(), R: newTracker() };
  }
  function resetMax() { trRef.current = { L: newTracker(), R: newTracker() }; }

  async function start(face = facing) {
    stop(); setStatus("loading"); setErr("");
    mirrorRef.current = face === "user";
    // 전체화면은 탭 직후에 바로 요청해야 합니다
    const el = stageRef.current;
    if (el && !document.fullscreenElement && el.requestFullscreen) el.requestFullscreen({ navigationUI: "hide" }).catch(() => setFull(true));
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: face, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      streamRef.current = stream;
      const v = videoRef.current!; v.srcObject = stream; await v.play();
      if (!lmRef.current) {
        const vision = await import("@mediapipe/tasks-vision");
        const files = await vision.FilesetResolver.forVisionTasks("/pose");
        lmRef.current = await vision.PoseLandmarker.createFromOptions(files, {
          baseOptions: { modelAssetPath: "/pose/pose_landmarker_lite.task", delegate: "GPU" }, runningMode: "VIDEO", numPoses: 1,
        }) as unknown as Lm;
      }
      setStatus("ready"); track("mc", "u");
      let lastUi = 0;
      const loop = () => {
        let lm: RPt[] | null = null;
        try { lm = lmRef.current?.detectForVideo(v, performance.now()).landmarks?.[0] ?? null; } catch { lm = null; }
        const asp = (v.videoWidth || 640) / (v.videoHeight || 480), now = performance.now(), k = keyRef.current, mv = ROM_OF(k);
        const view = lm ? viewOf(lm, asp) : null;
        const near = lm ? nearSideOf(lm, k) : "L";
        // 측면 동작은 카메라 쪽 팔·다리만, 정면 동작은 양쪽을 잽니다
        (["L", "R"] as RSide[]).forEach((s) => {
          const measure = !!lm && (mv.view === "front" ? view !== "side" : view !== "front" && s === near);
          feed(trRef.current[s], measure ? romAngle(k, lm!, s, asp) : null, now);
        });
        draw(lm, k, mv.view === "front" ? ["L", "R"] : [near]);
        if (now - lastUi > 80) {
          lastUi = now;
          const T = trRef.current;
          setLive({ view, near, cur: { L: T.L.cur, R: T.R.cur }, max: { L: T.L.max, R: T.R.max } });
        }
        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);
    } catch (e) {
      setStatus("error");
      setErr(String((e as Error)?.name || e).includes("NotAllowed") ? "카메라 사용이 거부되었습니다. 브라우저 설정에서 카메라를 허용해 주세요." : "카메라 또는 자세 인식을 시작하지 못했습니다. 크롬·사파리에서 다시 시도해 주세요.");
    }
  }

  function draw(lm: RPt[] | null, k: RomKey, sides: RSide[]) {
    const v = videoRef.current, cv = canvasRef.current; if (!v || !cv) return;
    const w = v.videoWidth || 640, h = v.videoHeight || 480;
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const ctx = cv.getContext("2d")!; ctx.clearRect(0, 0, w, h);
    if (!lm) return;
    const mir = mirrorRef.current;
    const px = (p: RPt) => ({ x: (mir ? 1 - p.x : p.x) * w, y: p.y * h });
    const lw = Math.max(3, w / 240);
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(226,232,240,.55)"; ctx.lineWidth = lw;
    BONES.forEach(([a, b]) => {
      if ((lm![a]?.visibility ?? 0) < 0.45 || (lm![b]?.visibility ?? 0) < 0.45) return;
      const p = px(lm![a]), q = px(lm![b]); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
    });
    sides.forEach((s) => {
      const g = romGeom(k, lm!, s, w / h); const cur = trRef.current[s].cur;
      if (!g || cur === null) return;
      const color = s === "L" ? "#38bdf8" : "#fb923c";
      ctx.strokeStyle = color; ctx.lineWidth = lw * 1.8;
      g.seg.forEach(([a, b]) => { if ((lm![a]?.visibility ?? 0) < 0.45 || (lm![b]?.visibility ?? 0) < 0.45) return; const p = px(lm![a]), q = px(lm![b]); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); });
      // 기준선(몸통 방향 등)과 각도 호
      const o = px(g.v), R = Math.max(40, w / 11);
      const toScr = (d: [number, number]) => Math.atan2(d[1] * h, (mir ? -d[0] : d[0]) * w);
      const a0 = toScr(g.a), a1 = toScr(g.b);
      ctx.setLineDash([8, 8]); ctx.lineWidth = lw; ctx.strokeStyle = "rgba(255,255,255,.85)";
      ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(o.x + Math.cos(a0) * R * 1.6, o.y + Math.sin(a0) * R * 1.6); ctx.stroke(); ctx.setLineDash([]);
      let d = a1 - a0; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      ctx.fillStyle = color + "55"; ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.arc(o.x, o.y, R, a0, a0 + d, d < 0); ctx.closePath(); ctx.fill();
      ctx.font = `800 ${Math.round(Math.max(22, w / 16))}px 'Noto Sans KR', sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const mid = a0 + d / 2, tx = o.x + Math.cos(mid) * R * 1.55, ty = o.y + Math.sin(mid) * R * 1.55;
      const t = `${Math.round(cur)}°`, tw = ctx.measureText(t).width;
      ctx.fillStyle = "rgba(15,23,42,.8)"; ctx.fillRect(tx - tw / 2 - 8, ty - w / 30, tw + 16, w / 15);
      ctx.fillStyle = "#fff"; ctx.fillText(t, tx, ty);
    });
  }

  function keep() {
    const T = trRef.current;
    const L = T.L.max > 0 ? Math.round(T.L.max) : null, R = T.R.max > 0 ? Math.round(T.R.max) : null;
    if (L === null && R === null) return;
    setSaved((p) => {
      const prev = p.find((x) => x.key === key);
      const next: Saved = { key, L: L ?? prev?.L ?? null, R: R ?? prev?.R ?? null, at: Date.now() };
      return [...p.filter((x) => x.key !== key), next];
    });
    resetMax();
  }

  function saveText() {
    if (!saved.length) return;
    const lines = [
      "[모션 메카닉 · 관절 가동범위]", `회원: ${name || "-"}`, `측정일: ${new Date().toLocaleString("ko-KR")}`, "",
      ...ROMS.filter((r) => saved.some((s) => s.key === r.key)).map((r) => {
        const s = saved.find((x) => x.key === r.key)!;
        const f = (v: number | null) => (v === null ? "-" : `${v}° (정상 대비 ${romGrade(v, r.normal).pct}%, ${romGrade(v, r.normal).label})`);
        const diff = s.L !== null && s.R !== null ? ` · 좌우 차이 ${Math.abs(s.L - s.R)}°` : "";
        return `${r.name} [정상 ${r.normal}°]\n  왼쪽 ${f(s.L)}\n  오른쪽 ${f(s.R)}${diff}`;
      }),
      "", "※ 정상 가동범위: AAOS(미국정형외과학회) 기준값.", "※ 카메라 추정값으로 몇 도 오차가 있으며, 의학적 진단이 아닙니다.",
    ].join("\n");
    const blob = new Blob([lines], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = `rom-${name || "member"}-${new Date().toISOString().slice(0, 10)}.txt`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    track("mc", "s");
  }

  async function toggleFull() {
    try {
      if (document.fullscreenElement) { await document.exitFullscreen(); setFull(false); }
      else if (full) setFull(false);
      else if (stageRef.current?.requestFullscreen) await stageRef.current.requestFullscreen({ navigationUI: "hide" });
      else setFull(true);
    } catch { setFull((x) => !x); }
  }

  const wrongView = live.view !== null && live.view !== m.view;
  // 거울 화면이면 사람의 오른쪽이 화면 오른쪽에 보입니다
  const panelOrder: RSide[] = m.view === "front" ? (facing === "user" ? ["L", "R"] : ["R", "L"]) : [live.near];
  const sv = saved.find((x) => x.key === key);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
        {ROMS.map((r) => {
          const on = r.key === key;
          return (
            <button key={r.key} onClick={() => pick(r.key)} style={{ textAlign: "left", padding: "11px 12px", borderRadius: 12, cursor: "pointer", border: `1px solid ${on ? "#2563eb" : "#e2e8f0"}`, background: on ? "#eff6ff" : "#fff" }}>
              <b style={{ display: "block", fontSize: 13.5, color: on ? "#2563eb" : "#0f172a", wordBreak: "keep-all" }}>{r.name}</b>
              <span style={{ fontSize: 11, color: "#64748b" }}>{r.view === "side" ? "측면" : "정면"} · 정상 {r.normal}°{saved.some((s) => s.key === r.key) ? " · ✓ 기록함" : ""}</span>
            </button>
          );
        })}
      </div>
      <div style={{ ...card, padding: "11px 14px", background: "#f8fafc", fontSize: 12.5, color: "#475569", lineHeight: 1.7 }}>
        <b>{m.name}</b> — {m.how}. {m.view === "side" ? "카메라 쪽 팔·다리를 잽니다. 반대쪽은 돌아서서 한 번 더 하세요." : "양쪽을 동시에 잽니다."}
      </div>

      <div ref={stageRef} style={full
        ? { position: "fixed", inset: 0, zIndex: 50, background: "#000" }
        : { position: "relative", background: "#0f172a", borderRadius: 16, overflow: "hidden", aspectRatio: "3 / 4", maxHeight: "78vh", width: "100%", margin: "0 auto" }}>
        <video ref={videoRef} playsInline muted style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", transform: facing === "user" ? "scaleX(-1)" : "none" }} />
        <canvas ref={canvasRef} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain" }} />
        {status !== "ready" && (
          <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, padding: 20, textAlign: "center", color: "#e2e8f0" }}>
            <Camera size={32} color="#64748b" />
            {status === "loading" ? <p style={{ fontSize: 14 }}>준비하고 있습니다…</p> : (
              <>
                {status === "error" && <p style={{ fontSize: 13.5, color: "#fca5a5", lineHeight: 1.6, margin: 0 }}>{err}</p>}
                <p style={{ fontSize: 13.5, lineHeight: 1.7, margin: 0 }}>휴대폰을 세로로 세우고 2~3m 떨어져 서세요.<br />영상은 이 기기 안에서만 처리됩니다.</p>
                <button onClick={() => start()} style={{ background: "#2563eb", color: "#fff", border: "none", borderRadius: 10, padding: "14px 24px", fontSize: 16, fontWeight: 700, cursor: "pointer" }}>카메라 켜기</button>
              </>
            )}
          </div>
        )}
        {status === "ready" && (
          <>
            <div style={{ position: "absolute", top: "calc(10px + env(safe-area-inset-top, 0px))", left: 10, right: 110, display: "flex", gap: 6, flexWrap: "wrap" }}>
              <span style={{ background: "rgba(37,99,235,.9)", color: "#fff", fontSize: 12.5, fontWeight: 800, borderRadius: 20, padding: "5px 11px" }}>{m.name}</span>
              {live.view === null
                ? <span style={{ background: "rgba(234,88,12,.92)", color: "#fff", fontSize: 12.5, fontWeight: 700, borderRadius: 20, padding: "5px 11px" }}>몸 전체가 보이게 서 주세요</span>
                : wrongView && <span style={{ background: "rgba(220,38,38,.92)", color: "#fff", fontSize: 12.5, fontWeight: 700, borderRadius: 20, padding: "5px 11px" }}>{m.view === "side" ? "옆으로 돌아서 주세요" : "카메라를 정면으로 봐 주세요"}</span>}
            </div>
            <div style={{ position: "absolute", top: "calc(10px + env(safe-area-inset-top, 0px))", right: 10, display: "flex", gap: 6 }}>
              <button onClick={() => { const f = facing === "user" ? "environment" : "user"; setFacing(f); void start(f); }} aria-label="카메라 전환" style={{ background: "rgba(15,23,42,.85)", border: "1px solid rgba(255,255,255,.2)", borderRadius: 10, padding: 9, color: "#fff", cursor: "pointer", display: "flex" }}><SwitchCamera size={16} /></button>
              <button onClick={toggleFull} aria-label={full ? "화면 작게" : "전체화면"} style={{ background: "rgba(15,23,42,.85)", border: "1px solid rgba(255,255,255,.2)", borderRadius: 10, padding: 9, color: "#fff", cursor: "pointer", display: "flex" }}>{full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
            </div>
            <div style={{ position: "absolute", left: 10, right: 10, bottom: full ? "calc(80px + env(safe-area-inset-bottom, 0px))" : 10, display: "flex", gap: 8, justifyContent: "center", pointerEvents: "none" }}>
              {panelOrder.map((s) => {
                const cur = live.cur[s], mx = live.max[s], g = mx > 0 ? romGrade(mx, m.normal) : null;
                return (
                  <div key={s} style={{ flex: 1, maxWidth: 220, background: "rgba(15,23,42,.82)", borderRadius: 14, padding: "8px 12px", color: "#fff", borderTop: `4px solid ${s === "L" ? "#38bdf8" : "#fb923c"}` }}>
                    <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.85 }}>{ko(s)}</div>
                    <div style={{ fontSize: "min(13vw, 64px)", fontWeight: 900, lineHeight: 1.05, fontVariantNumeric: "tabular-nums" }}>{cur === null ? "—" : Math.round(cur)}<span style={{ fontSize: "0.4em" }}>°</span></div>
                    <div style={{ fontSize: 13, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>최대 {mx > 0 ? `${Math.round(mx)}°` : "—"} {g && <span style={{ color: GC[g.grade] === "#16a34a" ? "#4ade80" : GC[g.grade] === "#d97706" ? "#fbbf24" : "#f87171" }}>· {g.pct}%</span>}</div>
                    <div style={{ height: 6, borderRadius: 3, background: "rgba(255,255,255,.2)", marginTop: 5, overflow: "hidden", position: "relative" }}>
                      <div style={{ height: "100%", width: `${Math.min(100, ((cur ?? 0) / m.normal) * 100)}%`, background: s === "L" ? "#38bdf8" : "#fb923c" }} />
                      <div style={{ position: "absolute", top: 0, bottom: 0, left: `${Math.min(100, (mx / m.normal) * 100)}%`, width: 2, background: "#fff" }} />
                    </div>
                  </div>
                );
              })}
            </div>
            {full && (
              <div style={{ position: "absolute", left: 16, right: 16, bottom: "calc(16px + env(safe-area-inset-bottom, 0px))", display: "flex", gap: 8, justifyContent: "center" }}>
                <button onClick={resetMax} style={{ flex: 1, maxWidth: 160, padding: 14, borderRadius: 12, border: "1px solid rgba(255,255,255,.3)", background: "rgba(15,23,42,.85)", color: "#fff", fontSize: 15, fontWeight: 700, cursor: "pointer" }}>다시 재기</button>
                <button onClick={keep} style={{ flex: 1, maxWidth: 160, padding: 14, borderRadius: 12, border: "none", background: "#2563eb", color: "#fff", fontSize: 15, fontWeight: 700, cursor: "pointer" }}>기록하기</button>
              </div>
            )}
          </>
        )}
      </div>

      {status === "ready" && (
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={resetMax} style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, padding: 14, borderRadius: 12, border: "1px solid #e2e8f0", background: "#fff", color: "#475569", fontSize: 15, fontWeight: 700, cursor: "pointer" }}><RotateCcw size={15} /> 다시 재기</button>
          <button onClick={keep} style={{ flex: 2, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, padding: 14, borderRadius: 12, border: "none", background: "#2563eb", color: "#fff", fontSize: 15, fontWeight: 700, cursor: "pointer" }}><Plus size={16} /> 이 최대 각도 기록하기</button>
        </div>
      )}
      {sv && <p style={{ fontSize: 12.5, color: "#475569", margin: 0 }}>기록된 {m.name}: 왼쪽 {sv.L ?? "—"}{sv.L !== null ? "°" : ""} · 오른쪽 {sv.R ?? "—"}{sv.R !== null ? "°" : ""} {m.view === "side" && (sv.L === null || sv.R === null) ? `— ${sv.L === null ? "왼쪽" : "오른쪽"}도 돌아서서 재 주세요` : ""}</p>}

      {saved.length > 0 && (
        <div style={{ ...card, display: "flex", flexDirection: "column", gap: 10 }}>
          <b style={{ fontSize: 15 }}>측정 기록</b>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, fontVariantNumeric: "tabular-nums" }}>
              <thead><tr style={{ color: "#64748b", fontSize: 11.5 }}><th style={{ textAlign: "left", padding: 6 }}>동작 (정상)</th><th style={{ padding: 6 }}>왼쪽</th><th style={{ padding: 6 }}>오른쪽</th><th style={{ padding: 6 }}>좌우 차이</th></tr></thead>
              <tbody>
                {ROMS.filter((r) => saved.some((s) => s.key === r.key)).map((r) => {
                  const s = saved.find((x) => x.key === r.key)!;
                  const cell = (v: number | null) => {
                    if (v === null) return <span style={{ color: "#94a3b8" }}>—</span>;
                    const g = romGrade(v, r.normal);
                    return <span style={{ color: GC[g.grade], fontWeight: 800 }}>{v}° <span style={{ fontSize: 11, fontWeight: 600 }}>{g.pct}%</span></span>;
                  };
                  const d = s.L !== null && s.R !== null ? Math.abs(s.L - s.R) : null;
                  return (
                    <tr key={r.key} style={{ borderTop: "1px solid #eef2f7" }}>
                      <td style={{ padding: 6 }}>{r.name} <span style={{ color: "#94a3b8", fontSize: 11 }}>({r.normal}°)</span></td>
                      <td style={{ padding: 6, textAlign: "center" }}>{cell(s.L)}</td>
                      <td style={{ padding: 6, textAlign: "center" }}>{cell(s.R)}</td>
                      <td style={{ padding: 6, textAlign: "center", fontWeight: 800, color: d === null ? "#94a3b8" : d >= 15 ? GC.bad : d >= 8 ? GC.warn : GC.good }}>{d === null ? "—" : `${d}°`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p style={{ fontSize: 11.5, color: "#64748b", margin: 0, lineHeight: 1.6 }}>
            색: 정상 가동범위의 <b style={{ color: GC.good }}>90% 이상 정상</b> · <b style={{ color: GC.warn }}>75~90% 약간 제한</b> · <b style={{ color: GC.bad }}>75% 미만 제한</b>. 좌우 차이 8° 이상 주의, 15° 이상 불균형.
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input value={name} onChange={(e) => setName(e.target.value.slice(0, 20))} placeholder="회원 이름 (저장용)" style={{ flex: 1, minWidth: 140, padding: "12px 13px", borderRadius: 10, border: "1px solid #cbd5e1", fontSize: 15, fontFamily: "inherit" }} />
            <button onClick={saveText} style={{ display: "flex", alignItems: "center", gap: 6, padding: "12px 16px", borderRadius: 10, border: "none", background: "#0f172a", color: "#fff", fontSize: 14, fontWeight: 700, cursor: "pointer" }}><Download size={15} /> 결과 저장</button>
            <button onClick={() => setSaved([])} style={{ padding: "12px 14px", borderRadius: 10, border: "1px solid #e2e8f0", background: "#fff", color: "#475569", fontSize: 14, fontWeight: 700, cursor: "pointer" }}>새 회원</button>
          </div>
        </div>
      )}

      <div style={{ ...card, display: "flex", gap: 10, alignItems: "flex-start", background: "#fff7ed", borderColor: "#fed7aa" }}>
        <AlertTriangle size={16} color="#c2410c" style={{ flexShrink: 0, marginTop: 2 }} />
        <p style={{ fontSize: 12, color: "#9a3412", lineHeight: 1.7, margin: 0 }}>
          정상 가동범위는 AAOS(미국정형외과학회) 기준값입니다. 카메라 추정값이라 몇 도 오차가 있고, 몸이 카메라와 비스듬하면 각도가 실제보다 작게 나옵니다. 허리를 젖히거나 상체를 기울여 보상하면 값이 커지니 자세를 잡아 주세요. <b>의학적 진단이 아닙니다.</b>
        </p>
      </div>
    </div>
  );
}
