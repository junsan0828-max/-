import { useEffect, useRef, useState } from "react";
import { Camera, Upload, Play, Square, RotateCcw, Download, AlertTriangle, Footprints } from "lucide-react";
import { analyzeGait, analyzeGaitRear, NORMAL_KNEE, type GaitFrame, type GaitPt, type GaitResult, type RearResult, type Grade, type Side } from "../lib/gait";
import { track } from "../lib/counter";

const BONES: [number, number][] = [[11, 12], [11, 23], [12, 24], [23, 24], [11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [29, 31], [27, 31], [28, 30], [30, 32], [28, 32]];
const REC_S = 30, LEAD_S = 5;
const card: React.CSSProperties = { background: "#fff", border: "1px solid #e2e8f0", borderRadius: 14, padding: 16 };
const GRADE: Record<Grade, { t: string; c: string; bg: string }> = {
  good: { t: "정상", c: "#15803d", bg: "#f0fdf4" },
  warn: { t: "주의", c: "#b45309", bg: "#fffbeb" },
  bad: { t: "교정 필요", c: "#b91c1c", bg: "#fef2f2" },
  none: { t: "기록", c: "#475569", bg: "#f8fafc" },
};
const sideKo = (s: Side) => (s === "L" ? "왼쪽" : "오른쪽");

type Lm = { detectForVideo: (v: HTMLVideoElement, t: number) => { landmarks?: GaitPt[][] }; close?: () => void };

export default function GaitAnalysis() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lmRef = useRef<Lm | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef(0);
  const framesRef = useRef<GaitFrame[]>([]);
  const recRef = useRef<"off" | "lead" | "rec">("off");
  const recAtRef = useRef(0);
  const urlRef = useRef<string | null>(null);

  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [src, setSrc] = useState<"camera" | "file" | null>(null);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [err, setErr] = useState("");
  const [phase, setPhase] = useState<"setup" | "lead" | "rec" | "file" | "done">("setup");
  const [left, setLeft] = useState(0);
  const [prog, setProg] = useState(0);
  const [check, setCheck] = useState({ person: false, legs: false, side: false });
  const [res, setRes] = useState<Partial<Record<Side, GaitResult>>>({});
  const [last, setLast] = useState<GaitResult | null>(null);
  const [failMsg, setFailMsg] = useState("");
  const [name, setName] = useState("");
  const [view, setView] = useState<"side" | "rear">("side");
  const viewRef = useRef<"side" | "rear">("side");
  const [rear, setRear] = useState<RearResult | null>(null);

  useEffect(() => () => stopAll(true), []);

  async function loadModel() {
    if (lmRef.current) return;
    const vision = await import("@mediapipe/tasks-vision");
    const files = await vision.FilesetResolver.forVisionTasks("/pose");
    lmRef.current = await vision.PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: "/pose/pose_landmarker_lite.task", delegate: "GPU" },
      runningMode: "VIDEO", numPoses: 1,
    }) as unknown as Lm;
  }

  function stopAll(closeModel = false) {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop()); streamRef.current = null;
    const v = videoRef.current;
    if (v) { v.pause(); v.srcObject = null; v.removeAttribute("src"); v.load(); }
    if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = null; }
    recRef.current = "off";
    if (closeModel) { lmRef.current?.close?.(); lmRef.current = null; }
  }

  function detect(v: HTMLVideoElement): GaitPt[] | null {
    try { return lmRef.current?.detectForVideo(v, performance.now()).landmarks?.[0] ?? null; } catch { return null; }
  }

  function draw(lm: GaitPt[] | null, mirror: boolean) {
    const v = videoRef.current, cv = canvasRef.current; if (!v || !cv) return;
    const w = v.videoWidth || 640, h = v.videoHeight || 480;
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const ctx = cv.getContext("2d")!; ctx.clearRect(0, 0, w, h);
    if (!lm) return;
    const px = (p: GaitPt) => ({ x: (mirror ? 1 - p.x : p.x) * w, y: p.y * h });
    ctx.lineWidth = Math.max(3, w / 220); ctx.strokeStyle = "#4ade80";
    BONES.forEach(([a, b]) => {
      if ((lm[a]?.visibility ?? 0) < 0.4 || (lm[b]?.visibility ?? 0) < 0.4) return;
      const p1 = px(lm[a]), p2 = px(lm[b]); ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
    });
  }

  /** 화면 안에 옆모습 전신이 들어왔는지 */
  function checkPose(lm: GaitPt[] | null) {
    if (!lm) return { person: false, legs: false, side: false };
    const v = (i: number) => (lm[i]?.visibility ?? 0) > 0.5;
    const legs = (v(25) && v(27) && v(29) && v(31)) || (v(26) && v(28) && v(30) && v(32));
    const sw = Math.abs(lm[11].x - lm[12].x), torso = Math.abs((lm[11].y + lm[12].y) / 2 - (lm[23].y + lm[24].y) / 2) || 1;
    const r = sw / torso;
    return { person: true, legs, side: viewRef.current === "rear" ? r >= 0.35 : r < 0.3 };
  }

  async function startCamera(face = facing) {
    stopAll(); setSrc("camera"); setStatus("loading"); setErr(""); setPhase("setup");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: face, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      streamRef.current = stream;
      const v = videoRef.current!; v.srcObject = stream; await v.play();
      await loadModel();
      setStatus("ready");
      let lastCheck = 0;
      const loop = () => {
        const lm = detect(v);
        draw(lm, face === "user");
        const now = performance.now();
        if (now - lastCheck > 300) { lastCheck = now; setCheck(checkPose(lm)); }
        if (recRef.current === "lead") {
          const s = Math.ceil(LEAD_S - (now - recAtRef.current) / 1000);
          if (s <= 0) { recRef.current = "rec"; recAtRef.current = now; framesRef.current = []; setPhase("rec"); setLeft(REC_S); }
          else setLeft(s);
        } else if (recRef.current === "rec") {
          if (lm) framesRef.current.push({ t: now, lm: face === "user" ? lm.map((p) => ({ ...p, x: 1 - p.x })) : lm });
          const s = Math.ceil(REC_S - (now - recAtRef.current) / 1000);
          setLeft(Math.max(0, s));
          if (s <= 0) { recRef.current = "off"; finish(v.videoWidth / v.videoHeight); }
        }
        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);
    } catch (e) {
      setStatus("error");
      const m = String((e as Error)?.name || e);
      setErr(m.includes("NotAllowed") ? "카메라 사용이 거부되었습니다. 브라우저 설정에서 카메라를 허용해 주세요." : "카메라 또는 자세 인식을 시작하지 못했습니다. 크롬·사파리에서 다시 시도해 주세요.");
    }
  }

  function startRec() { recAtRef.current = performance.now(); recRef.current = "lead"; setPhase("lead"); setLeft(LEAD_S); setFailMsg(""); }
  function cancelRec() { recRef.current = "off"; setPhase("setup"); }

  async function onFile(file: File) {
    stopAll(); setSrc("file"); setStatus("loading"); setErr(""); setFailMsg(""); setPhase("file"); setProg(0);
    try {
      await loadModel();
      const v = videoRef.current!;
      const url = URL.createObjectURL(file); urlRef.current = url;
      v.src = url; v.muted = true; v.playbackRate = 1;
      await new Promise<void>((ok, no) => { v.onloadedmetadata = () => ok(); v.onerror = () => no(new Error("load")); });
      setStatus("ready");
      framesRef.current = [];
      const limit = Math.min(v.duration || 60, 60);
      const step = (mediaTime: number) => {
        const lm = detect(v);
        draw(lm, false);
        if (lm) framesRef.current.push({ t: mediaTime * 1000, lm });
        setProg(Math.min(100, Math.round((mediaTime / limit) * 100)));
      };
      const done = () => { v.pause(); finish(v.videoWidth / v.videoHeight); };
      const hasRVFC = typeof (v as unknown as { requestVideoFrameCallback?: unknown }).requestVideoFrameCallback === "function";
      v.onended = done;
      if (hasRVFC) {
        type RV = HTMLVideoElement & { requestVideoFrameCallback: (cb: (n: number, m: { mediaTime: number }) => void) => number };
        const cb = (_: number, m: { mediaTime: number }) => {
          if (m.mediaTime >= limit) { done(); return; }
          step(m.mediaTime);
          if (!v.paused && !v.ended) (v as RV).requestVideoFrameCallback(cb);
        };
        (v as RV).requestVideoFrameCallback(cb);
      } else {
        const tick = () => { if (v.paused || v.ended) return; if (v.currentTime >= limit) { done(); return; } step(v.currentTime); rafRef.current = requestAnimationFrame(tick); };
        v.onplay = () => { rafRef.current = requestAnimationFrame(tick); };
      }
      await v.play();
    } catch {
      setStatus("error"); setPhase("setup");
      setErr("영상을 열지 못했습니다. 휴대폰 기본 카메라로 찍은 mp4·mov 영상을 올려 주세요.");
    }
  }

  function finish(asp: number) {
    if (framesRef.current.length < 60) {
      setFailMsg("사람을 거의 인식하지 못했습니다. 회원의 머리부터 발끝까지 화면에 들어오는지, 위 표시가 모두 초록색인지 확인하고 다시 측정해 주세요.");
      setPhase("setup"); setLast(null); return;
    }
    if (viewRef.current === "rear") {
      const rr = analyzeGaitRear(framesRef.current, asp || 16 / 9);
      track("mc", "u");
      if (!rr.ok) { setFailMsg(rr.reason ?? "분석하지 못했습니다."); setPhase("setup"); return; }
      setRear(rr); setPhase("done"); return;
    }
    const r = analyzeGait(framesRef.current, asp || 16 / 9);
    track("mc", "u");
    if (!r.ok) { setFailMsg(r.reason ?? "분석하지 못했습니다."); setPhase("setup"); setLast(null); return; }
    setRes((p) => ({ ...p, [r.near]: r })); setLast(r); setPhase("done");
  }

  function saveText() {
    const sides = (["L", "R"] as Side[]).filter((s) => res[s]);
    if (!sides.length && !rear) return;
    const lines = [
      "[모션 메카닉 · 보행 분석 (러닝머신)]",
      `회원: ${name || "-"}`, `측정일: ${new Date().toLocaleString("ko-KR")}`, "",
      ...(rear ? [`■ 뒤에서 촬영 (걸음 ${rear.strides}번 분석)`,
        ...rear.pairs.map((x) => `  ${x.name}: 왼발 디딤 ${x.L}${x.unit} [${GRADE[x.gL].t}] / 오른발 디딤 ${x.R}${x.unit} [${GRADE[x.gR].t}] · 좌우 균형 [${GRADE[x.gDiff].t}] · 정상 ${x.normal}`),
        ...rear.metrics.map((m) => `  ${m.name}: ${m.value ?? "-"}${m.value !== null ? m.unit : ""} [${GRADE[m.grade].t}] · 정상 ${m.normal}`), ""] : []),
      ...sides.flatMap((s) => {
        const r = res[s]!;
        return [`■ ${sideKo(s)} 옆에서 촬영 (${sideKo(s)} 다리 기준, 걸음 ${r.strides}번 분석)`,
          ...r.metrics.map((m) => `  ${m.name}: ${m.value ?? "-"}${m.value !== null ? m.unit : ""} [${GRADE[m.grade].t}] · 정상 ${m.normal}`), ""];
      }),
      "※ 카메라 추정값으로 관절 각도는 3~5° 정도 오차가 있으며, 의학적 진단이 아닙니다.",
      "※ 정상 범위 근거: Perry & Burnfield 정상 보행 자료, Patterson et al. 2010 (대칭비), 보행 변동성 연구(변동계수 3% 미만).",
    ].join("\n");
    const blob = new Blob([lines], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = `gait-${name || "member"}-${new Date().toISOString().slice(0, 10)}.txt`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    track("mc", "s");
  }

  const both = res.L && res.R;
  const recording = phase === "lead" || phase === "rec";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        {([["side", "측면", "앞뒤 움직임 · 무릎·고관절·걸음 대칭"], ["rear", "후면", "좌우 움직임 · 골반 처짐·무릎 모임"]] as const).map(([k, t, d]) => {
          const on = view === k;
          return (
            <button key={k} disabled={recording || phase === "file"} onClick={() => { setView(k); viewRef.current = k; setFailMsg(""); }}
              style={{ textAlign: "left", padding: "11px 13px", borderRadius: 12, cursor: "pointer", border: `1px solid ${on ? "#2563eb" : "#e2e8f0"}`, background: on ? "#eff6ff" : "#fff" }}>
              <b style={{ display: "block", fontSize: 14.5, color: on ? "#2563eb" : "#0f172a" }}>{t} 촬영</b>
              <span style={{ fontSize: 11, color: "#64748b" }}>{d}</span>
            </button>
          );
        })}
      </div>
      <div style={{ ...card, background: "#f8fafc", display: "flex", flexDirection: "column", gap: 8 }}>
        <b style={{ fontSize: 14.5, display: "flex", alignItems: "center", gap: 7 }}><Footprints size={17} color="#2563eb" /> 촬영 방법 — 러닝머신 {view === "rear" ? "후면" : "측면"}</b>
        <ol style={{ fontSize: 12.5, color: "#475569", lineHeight: 1.8, margin: 0, paddingLeft: 20, listStyle: "decimal" }}>
          <li>러닝머신 <b>4~5km/h</b>, 회원은 <b>손잡이를 잡지 않고</b> 걷습니다 (몸에 붙는 하의 권장)</li>
          {view === "rear"
            ? <li>휴대폰을 러닝머신 <b>바로 뒤 2~3m</b>, 골반 높이에 <b>세로</b>로 세웁니다. 몸이 화면 가운데 오고 머리부터 발끝까지 다 들어와야 합니다</li>
            : <li>휴대폰을 러닝머신 <b>옆 2~3m</b>, 무릎~골반 높이에 세워 <b>가로</b>로 둡니다. 머리부터 발끝까지 다 들어와야 합니다</li>}
          <li>회원이 1분 정도 걸어 걸음이 자연스러워진 뒤 <b>30초 측정</b>을 누릅니다 (5초 뒤 시작)</li>
          {view === "rear"
            ? <li>휴대폰이 기울지 않게 세워 주세요. 어깨 높이 차는 골반 기준으로 재서 조금 기운 건 괜찮습니다</li>
            : <li><b>반대쪽 옆에서도 한 번 더</b> 찍으면 왼쪽·오른쪽 다리를 나란히 비교합니다</li>}
        </ol>
      </div>

      <div style={{ position: "relative", background: "#0f172a", borderRadius: 16, overflow: "hidden", aspectRatio: "16 / 9" }}>
        <video ref={videoRef} playsInline muted style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", transform: src === "camera" && facing === "user" ? "scaleX(-1)" : "none" }} />
        <canvas ref={canvasRef} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain" }} />
        {status !== "ready" && (
          <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 10, padding: 16, textAlign: "center", color: "#e2e8f0" }}>
            {status === "loading" ? <p style={{ fontSize: 14 }}>준비하고 있습니다…</p> : (
              <>
                {status === "error" && <p style={{ fontSize: 13.5, color: "#fca5a5", lineHeight: 1.6, margin: 0 }}>{err}</p>}
                <p style={{ fontSize: 13, lineHeight: 1.6, margin: 0, color: "#94a3b8" }}>영상은 이 기기 안에서만 처리되고 전송되지 않습니다.</p>
              </>
            )}
          </div>
        )}
        {status === "ready" && src === "camera" && phase === "setup" && (
          <div style={{ position: "absolute", top: 10, left: 10, right: 10, display: "flex", gap: 6, flexWrap: "wrap" }}>
            {([[check.person, "사람 인식"], [check.legs, "발까지 보임"], [check.side, view === "rear" ? "뒷모습" : "옆모습"]] as const).map(([ok, t]) => (
              <span key={t} style={{ background: ok ? "rgba(22,163,74,.9)" : "rgba(234,88,12,.9)", color: "#fff", fontSize: 12, fontWeight: 700, borderRadius: 20, padding: "4px 10px" }}>{ok ? "✓" : "✕"} {t}</span>
            ))}
          </div>
        )}
        {recording && (
          <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", pointerEvents: "none", color: "#fff", textShadow: "0 3px 18px rgba(0,0,0,.7)" }}>
            <div style={{ fontSize: "min(20vw, 130px)", fontWeight: 900, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>{left}</div>
            <div style={{ fontSize: 16, fontWeight: 800 }}>{phase === "lead" ? "초 뒤 측정 시작" : "● 측정 중 — 그대로 걸어 주세요"}</div>
          </div>
        )}
        {phase === "file" && status === "ready" && (
          <div style={{ position: "absolute", left: 12, right: 12, bottom: 12, height: 10, borderRadius: 5, background: "rgba(255,255,255,.25)", overflow: "hidden" }}>
            <div style={{ height: "100%", width: `${prog}%`, background: "#4ade80" }} />
          </div>
        )}
      </div>

      {!recording && phase !== "file" && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          {src === "camera" && status === "ready" ? (
            <button onClick={startRec} style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: 16, borderRadius: 12, border: "none", background: "#2563eb", color: "#fff", fontSize: 16, fontWeight: 700, cursor: "pointer" }}><Play size={17} /> 30초 측정 (5초 뒤 시작)</button>
          ) : (
            <button onClick={() => startCamera()} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 7, padding: 15, borderRadius: 12, border: "none", background: "#2563eb", color: "#fff", fontSize: 15, fontWeight: 700, cursor: "pointer" }}><Camera size={16} /> 카메라로 측정</button>
          )}
          {src === "camera" && status === "ready" ? (
            <button onClick={() => { const f = facing === "user" ? "environment" : "user"; setFacing(f); void startCamera(f); }} style={{ padding: 12, borderRadius: 12, border: "1px solid #e2e8f0", background: "#fff", color: "#475569", fontSize: 13.5, fontWeight: 700, cursor: "pointer" }}>{facing === "user" ? "뒤 카메라로" : "앞 카메라로"}</button>
          ) : null}
          <label style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 7, padding: src === "camera" && status === "ready" ? 12 : 15, borderRadius: 12, border: "1px solid #2563eb", background: "#fff", color: "#2563eb", fontSize: src === "camera" && status === "ready" ? 13.5 : 15, fontWeight: 700, cursor: "pointer" }}>
            <Upload size={16} /> 찍은 영상 올리기
            <input type="file" accept="video/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void onFile(f); }} />
          </label>
        </div>
      )}
      {recording && (
        <button onClick={cancelRec} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: 15, borderRadius: 12, border: "none", background: "#dc2626", color: "#fff", fontSize: 15, fontWeight: 700, cursor: "pointer" }}><Square size={15} /> 취소</button>
      )}
      {phase === "file" && <p style={{ fontSize: 13, color: "#475569", margin: 0, textAlign: "center" }}>영상을 분석하고 있습니다… {prog}% (최대 60초까지 분석)</p>}
      <p style={{ fontSize: 11.5, color: "#64748b", lineHeight: 1.6, margin: 0 }}>
        영상을 올릴 때는 휴대폰 <b>일반 동영상</b>으로 30초 이상 찍어 주세요. 슬로모션 영상은 재생 속도가 달라 걸음 시간이 틀어집니다.
      </p>

      {failMsg && (
        <div style={{ ...card, display: "flex", gap: 10, alignItems: "flex-start", background: "#fff7ed", borderColor: "#fdba74" }}>
          <AlertTriangle size={17} color="#c2410c" style={{ flexShrink: 0, marginTop: 2 }} />
          <p style={{ fontSize: 13.5, color: "#9a3412", lineHeight: 1.6, margin: 0 }}>{failMsg}</p>
        </div>
      )}

      {view === "side" && last && phase === "done" && <ResultCard r={last} />}
      {view === "rear" && rear && <RearCard r={rear} />}

      {view === "side" && both && <CompareCard L={res.L!} R={res.R!} />}

      {(res.L || res.R || rear) && (
        <div style={{ ...card, display: "flex", flexDirection: "column", gap: 10 }}>
          {view === "side" && !both && (res.L || res.R) && <p style={{ fontSize: 13, color: "#1e40af", background: "#eff6ff", borderRadius: 10, padding: "10px 12px", margin: 0, lineHeight: 1.6 }}>
            지금은 <b>{sideKo((res.L ? "L" : "R"))} 다리</b>만 쟀습니다. 휴대폰을 러닝머신 <b>반대쪽 옆</b>으로 옮겨 한 번 더 찍으면 좌우를 나란히 비교합니다.
          </p>}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input value={name} onChange={(e) => setName(e.target.value.slice(0, 20))} placeholder="회원 이름 (저장용)" style={{ flex: 1, minWidth: 140, padding: "12px 13px", borderRadius: 10, border: "1px solid #cbd5e1", fontSize: 15, fontFamily: "inherit" }} />
            <button onClick={saveText} style={{ display: "flex", alignItems: "center", gap: 6, padding: "12px 16px", borderRadius: 10, border: "none", background: "#0f172a", color: "#fff", fontSize: 14, fontWeight: 700, cursor: "pointer" }}><Download size={15} /> 결과 저장</button>
            <button onClick={() => { setRes({}); setLast(null); setRear(null); setFailMsg(""); }} style={{ display: "flex", alignItems: "center", gap: 6, padding: "12px 14px", borderRadius: 10, border: "1px solid #e2e8f0", background: "#fff", color: "#475569", fontSize: 14, fontWeight: 700, cursor: "pointer" }}><RotateCcw size={14} /> 새 회원</button>
          </div>
        </div>
      )}

      <div style={{ ...card, display: "flex", gap: 10, alignItems: "flex-start", background: "#fff7ed", borderColor: "#fed7aa" }}>
        <AlertTriangle size={16} color="#c2410c" style={{ flexShrink: 0, marginTop: 2 }} />
        <p style={{ fontSize: 12, color: "#9a3412", lineHeight: 1.7, margin: 0 }}>
          카메라 추정값이라 관절 각도는 3~5° 정도 오차가 있으며, <b>의학적 진단이 아닙니다.</b> 발목이 안쪽으로 무너지는 정도(과회내)와 발바닥 압력은 이 영상으로 잴 수 없습니다. 후면의 몸통·무릎·보폭 기준은 걷기 중 2D 영상 정상값 자료가 적어 판단 기준으로 잡았고, 왼쪽·오른쪽 차이를 함께 보는 것을 권합니다.
          정상 범위는 정상 보행 연구 자료(Perry &amp; Burnfield), 좌우 대칭비 기준(Patterson et al. 2010), 보행 변동성 연구(변동계수 3% 미만)를 근거로 했습니다.
        </p>
      </div>
    </div>
  );
}

function ResultCard({ r }: { r: GaitResult }) {
  return (
    <div style={{ ...card, border: "2px solid #2563eb", display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <b style={{ fontSize: 16 }}>{sideKo(r.near)} 다리 보행 결과</b>
        <span style={{ fontSize: 12.5, color: "#64748b" }}>걸음 {r.strides}번 · {r.durationS}초 분석 · 인식률 {Math.round(r.quality * 100)}%</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {r.metrics.map((m) => (
          <div key={m.key} style={{ background: GRADE[m.grade].bg, borderRadius: 10, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 3 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <b style={{ fontSize: 13.5 }}>{m.name}</b>
              <span style={{ fontSize: 11, fontWeight: 800, color: GRADE[m.grade].c, border: `1px solid ${GRADE[m.grade].c}`, borderRadius: 20, padding: "1px 8px" }}>{GRADE[m.grade].t}</span>
              <b style={{ marginLeft: "auto", fontSize: 18, color: GRADE[m.grade].c, fontVariantNumeric: "tabular-nums" }}>{m.value ?? "—"}<span style={{ fontSize: 12, fontWeight: 600 }}>{m.value !== null ? m.unit : ""}</span></b>
            </div>
            <span style={{ fontSize: 11.5, color: "#64748b" }}>정상: {m.normal}</span>
            <span style={{ fontSize: 12, color: "#334155", lineHeight: 1.6 }}>{m.meaning}</span>
          </div>
        ))}
      </div>
      <KneeChart series={[{ v: r.curve, c: "#2563eb", label: `${sideKo(r.near)} 무릎` }]} />
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        {r.hsPose && <Stick lm={r.hsPose} near={r.near} title="발이 닿는 순간" />}
        {r.swingPose && <Stick lm={r.swingPose} near={r.near} title="무릎을 가장 접은 순간" />}
      </div>
    </div>
  );
}

function CompareCard({ L, R }: { L: GaitResult; R: GaitResult }) {
  const keys = ["swing", "lr", "hipext", "heel"];
  const name = (k: string) => L.metrics.find((m) => m.key === k)!.name.replace(/^왼 /, "");
  return (
    <div style={{ ...card, display: "flex", flexDirection: "column", gap: 12 }}>
      <b style={{ fontSize: 16 }}>왼쪽 · 오른쪽 비교</b>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5, fontVariantNumeric: "tabular-nums" }}>
          <thead><tr style={{ color: "#64748b", fontSize: 12 }}><th style={{ textAlign: "left", padding: 6 }}>항목</th><th style={{ padding: 6 }}>왼쪽</th><th style={{ padding: 6 }}>오른쪽</th><th style={{ padding: 6 }}>차이</th></tr></thead>
          <tbody>
            {keys.map((k) => {
              const a = L.metrics.find((m) => m.key === k)!, b = R.metrics.find((m) => m.key === k)!;
              const d = a.value !== null && b.value !== null ? Math.abs(a.value - b.value) : null;
              return (
                <tr key={k} style={{ borderTop: "1px solid #eef2f7" }}>
                  <td style={{ padding: 6 }}>{name(k)}</td>
                  <td style={{ padding: 6, textAlign: "center", color: GRADE[a.grade].c, fontWeight: 700 }}>{a.value}{a.unit}</td>
                  <td style={{ padding: 6, textAlign: "center", color: GRADE[b.grade].c, fontWeight: 700 }}>{b.value}{b.unit}</td>
                  <td style={{ padding: 6, textAlign: "center", fontWeight: 800, color: d !== null && d >= 8 ? "#b91c1c" : d !== null && d >= 5 ? "#b45309" : "#15803d" }}>{d ?? "—"}°</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p style={{ fontSize: 11.5, color: "#64748b", margin: 0, lineHeight: 1.6 }}>카메라 오차(3~5°)를 감안해 차이 5° 이상은 주의, 8° 이상은 좌우 불균형으로 봅니다. 두 번 촬영 사이 속도가 같아야 비교가 정확합니다.</p>
      <KneeChart series={[{ v: L.curve, c: "#2563eb", label: "왼 무릎" }, { v: R.curve, c: "#ea580c", label: "오른 무릎" }]} />
    </div>
  );
}

function KneeChart({ series }: { series: { v: number[]; c: string; label: string }[] }) {
  const W = 320, H = 170, pl = 30, pr = 8, pt = 10, pb = 26;
  const x = (k: number) => pl + (k / 50) * (W - pl - pr);
  const y = (d: number) => pt + (1 - Math.max(0, Math.min(80, d)) / 80) * (H - pt - pb);
  const path = (v: number[]) => v.map((d, k) => `${k ? "L" : "M"}${x(k).toFixed(1)},${y(d).toFixed(1)}`).join("");
  return (
    <div>
      <b style={{ fontSize: 13.5, display: "block", marginBottom: 4 }}>한 걸음 동안 무릎 굽힘</b>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", maxWidth: 520, display: "block" }} role="img" aria-label="한 걸음 동안 무릎 굽힘 그래프">
        <rect x={x(31)} y={pt} width={x(50) - x(31)} height={H - pt - pb} fill="#f1f5f9" />
        <text x={x(40.5)} y={pt + 12} fontSize="9" textAnchor="middle" fill="#64748b">발이 떠 있는 구간</text>
        {[0, 20, 40, 60, 80].map((d) => (
          <g key={d}><line x1={pl} x2={W - pr} y1={y(d)} y2={y(d)} stroke="#e2e8f0" /><text x={pl - 4} y={y(d) + 3} fontSize="9" textAnchor="end" fill="#64748b">{d}°</text></g>
        ))}
        {[0, 25, 50, 75, 100].map((p) => <text key={p} x={x(p / 2)} y={H - 10} fontSize="9" textAnchor="middle" fill="#64748b">{p}%</text>)}
        <path d={path(NORMAL_KNEE)} fill="none" stroke="#94a3b8" strokeWidth="2" strokeDasharray="5 4" />
        {series.map((s) => <path key={s.label} d={path(s.v)} fill="none" stroke={s.c} strokeWidth="2.6" />)}
      </svg>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 11.5, color: "#475569" }}>
        <span><span style={{ display: "inline-block", width: 14, borderTop: "2px dashed #94a3b8", verticalAlign: "middle" }} /> 정상 보행(대략)</span>
        {series.map((s) => <span key={s.label}><span style={{ display: "inline-block", width: 14, borderTop: `3px solid ${s.c}`, verticalAlign: "middle" }} /> {s.label}</span>)}
      </div>
    </div>
  );
}

/** 측정한 다리를 강조한 막대 인형 (사진 대신 — 회원 얼굴이 남지 않습니다) */
function Stick({ lm, near, title }: { lm: GaitPt[]; near: Side; title: string }) {
  const ids = [0, 11, 12, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];
  const xs = ids.map((i) => lm[i].x), ys = ids.map((i) => lm[i].y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const s = 140 / Math.max(maxY - minY, (maxX - minX) * 1.6, 0.01);
  const P = (i: number) => ({ x: 60 + (lm[i].x - (minX + maxX) / 2) * s * 1.6, y: 10 + (lm[i].y - minY) * s });
  const nearIds = near === "L" ? [23, 25, 27, 29, 31] : [24, 26, 28, 30, 32];
  const seg = (a: number, b: number, c: string, w: number) => { const p = P(a), q = P(b); return <line key={`${a}-${b}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={c} strokeWidth={w} strokeLinecap="round" />; };
  const ang = (() => {
    const [h, k, a] = [nearIds[0], nearIds[1], nearIds[2]].map((i) => P(i));
    const v1 = { x: h.x - k.x, y: h.y - k.y }, v2 = { x: a.x - k.x, y: a.y - k.y };
    const d = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y) || 1);
    return Math.round(180 - (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI);
  })();
  const kp = P(nearIds[1]);
  return (
    <div style={{ background: "#f8fafc", borderRadius: 10, padding: 8, textAlign: "center" }}>
      <svg viewBox="0 0 120 160" style={{ width: "100%", maxWidth: 160 }} role="img" aria-label={title}>
        {BONES.filter(([a, b]) => !nearIds.includes(a) || !nearIds.includes(b)).filter(([a, b]) => a !== 13 && a !== 14 && b !== 15 && b !== 16).map(([a, b]) => seg(a, b, "#cbd5e1", 3))}
        {[[nearIds[0], nearIds[1]], [nearIds[1], nearIds[2]], [nearIds[2], nearIds[3]], [nearIds[3], nearIds[4]], [nearIds[2], nearIds[4]]].map(([a, b]) => seg(a, b, "#2563eb", 4))}
        <text x={kp.x + 8} y={kp.y + 3} fontSize="11" fontWeight="700" fill="#2563eb">{ang}°</text>
      </svg>
      <span style={{ fontSize: 11.5, color: "#475569" }}>{title}</span>
    </div>
  );
}

function RearCard({ r }: { r: RearResult }) {
  const cell = (v: number | null, g: Grade, unit: string) => <span style={{ color: GRADE[g].c, fontWeight: 800 }}>{v ?? "—"}{v !== null ? unit : ""}</span>;
  return (
    <div style={{ ...card, border: "2px solid #2563eb", display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <b style={{ fontSize: 16 }}>후면 보행 결과</b>
        <span style={{ fontSize: 12.5, color: "#64748b" }}>걸음 {r.strides}번 · {r.durationS}초 분석 · 인식률 {Math.round(r.quality * 100)}%</span>
      </div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5, fontVariantNumeric: "tabular-nums" }}>
          <thead><tr style={{ color: "#64748b", fontSize: 11.5 }}><th style={{ textAlign: "left", padding: 6 }}>항목</th><th style={{ padding: 6 }}>왼발 디딜 때</th><th style={{ padding: 6 }}>오른발 디딜 때</th><th style={{ padding: 6 }}>좌우 균형</th></tr></thead>
          <tbody>
            {r.pairs.map((x) => (
              <tr key={x.key} style={{ borderTop: "1px solid #eef2f7" }}>
                <td style={{ padding: 6 }}>{x.name}</td>
                <td style={{ padding: 6, textAlign: "center" }}>{cell(x.L, x.gL, x.unit)}</td>
                <td style={{ padding: 6, textAlign: "center" }}>{cell(x.R, x.gR, x.unit)}</td>
                <td style={{ padding: 6, textAlign: "center" }}><span style={{ fontSize: 11, fontWeight: 800, color: GRADE[x.gDiff].c, border: `1px solid ${GRADE[x.gDiff].c}`, borderRadius: 20, padding: "1px 7px", whiteSpace: "nowrap" }}>{x.gDiff === "good" ? "고름" : x.gDiff === "warn" ? "차이 있음" : "불균형"}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {r.pairs.map((x) => (
          <p key={x.key} style={{ fontSize: 12, color: "#334155", lineHeight: 1.6, margin: 0 }}><b>{x.name}</b> — {x.meaning} <span style={{ color: "#64748b" }}>(정상: {x.normal})</span></p>
        ))}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {r.metrics.map((m) => (
          <div key={m.key} style={{ background: GRADE[m.grade].bg, borderRadius: 10, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 3 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <b style={{ fontSize: 13.5 }}>{m.name}</b>
              <span style={{ fontSize: 11, fontWeight: 800, color: GRADE[m.grade].c, border: `1px solid ${GRADE[m.grade].c}`, borderRadius: 20, padding: "1px 8px" }}>{GRADE[m.grade].t}</span>
              <b style={{ marginLeft: "auto", fontSize: 17, color: GRADE[m.grade].c, fontVariantNumeric: "tabular-nums" }}>{m.value ?? "—"}<span style={{ fontSize: 11.5, fontWeight: 600 }}> {m.value !== null ? m.unit : ""}</span></b>
            </div>
            <span style={{ fontSize: 11.5, color: "#64748b" }}>정상: {m.normal}</span>
            <span style={{ fontSize: 12, color: "#334155", lineHeight: 1.6 }}>{m.meaning}</span>
          </div>
        ))}
      </div>
      <TiltChart pelvis={r.pelvisCurve} trunk={r.trunkCurve} />
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        {r.poseL && <BackStick lm={r.poseL} stance="L" title="왼발로 디딜 때" />}
        {r.poseR && <BackStick lm={r.poseR} stance="R" title="오른발로 디딜 때" />}
      </div>
    </div>
  );
}

function TiltChart({ pelvis, trunk }: { pelvis: number[]; trunk: number[] }) {
  const W = 320, H = 170, pl = 30, pr = 8, pt = 10, pb = 26, M = 12;
  const x = (k: number) => pl + (k / 50) * (W - pl - pr);
  const y = (d: number) => pt + (1 - (Math.max(-M, Math.min(M, d)) + M) / (2 * M)) * (H - pt - pb);
  const path = (v: number[]) => v.map((d, k) => `${k ? "L" : "M"}${x(k).toFixed(1)},${y(d).toFixed(1)}`).join("");
  return (
    <div>
      <b style={{ fontSize: 13.5, display: "block", marginBottom: 4 }}>한 걸음 동안 골반·몸통 기울기</b>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", maxWidth: 520, display: "block" }} role="img" aria-label="한 걸음 동안 골반과 몸통 기울기 그래프">
        {[-10, -5, 0, 5, 10].map((d) => (
          <g key={d}><line x1={pl} x2={W - pr} y1={y(d)} y2={y(d)} stroke={d === 0 ? "#94a3b8" : "#e2e8f0"} /><text x={pl - 4} y={y(d) + 3} fontSize="9" textAnchor="end" fill="#64748b">{d}°</text></g>
        ))}
        <text x={x(0) + 2} y={H - 10} fontSize="9" fill="#64748b">왼발 디딤</text>
        <text x={x(25)} y={H - 10} fontSize="9" textAnchor="middle" fill="#64748b">오른발 디딤</text>
        <text x={x(50)} y={H - 10} fontSize="9" textAnchor="end" fill="#64748b">왼발 디딤</text>
        <path d={path(pelvis)} fill="none" stroke="#2563eb" strokeWidth="2.6" />
        <path d={path(trunk)} fill="none" stroke="#ea580c" strokeWidth="2.2" strokeDasharray="6 4" />
      </svg>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 11.5, color: "#475569" }}>
        <span><span style={{ display: "inline-block", width: 14, borderTop: "3px solid #2563eb", verticalAlign: "middle" }} /> 골반 (+ = 오른쪽 낮음)</span>
        <span><span style={{ display: "inline-block", width: 14, borderTop: "2px dashed #ea580c", verticalAlign: "middle" }} /> 몸통 (+ = 오른쪽으로 기움)</span>
      </div>
    </div>
  );
}

/** 뒤에서 본 막대 인형. 디딘 다리와 골반선을 강조합니다 */
function BackStick({ lm, stance, title }: { lm: GaitPt[]; stance: Side; title: string }) {
  const ids = [11, 12, 23, 24, 25, 26, 27, 28];
  const xs = ids.map((i) => lm[i].x), ys = ids.map((i) => lm[i].y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const s = 130 / Math.max(maxY - minY, 0.01);
  const P = (i: number) => ({ x: 60 + (lm[i].x - (minX + maxX) / 2) * s * 1.6, y: 15 + (lm[i].y - minY) * s });
  const seg = (a: number, b: number, c: string, w: number) => { const p = P(a), q = P(b); return <line key={`${a}-${b}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={c} strokeWidth={w} strokeLinecap="round" />; };
  const leg = stance === "L" ? [23, 25, 27] : [24, 26, 28];
  return (
    <div style={{ background: "#f8fafc", borderRadius: 10, padding: 8, textAlign: "center" }}>
      <svg viewBox="0 0 120 160" style={{ width: "100%", maxWidth: 160 }} role="img" aria-label={title}>
        {[[11, 12], [11, 23], [12, 24], [23, 25], [25, 27], [24, 26], [26, 28]].map(([a, b]) => seg(a, b, "#cbd5e1", 3))}
        {seg(leg[0], leg[1], "#2563eb", 4)}{seg(leg[1], leg[2], "#2563eb", 4)}
        {seg(23, 24, "#ea580c", 4)}
      </svg>
      <span style={{ fontSize: 11.5, color: "#475569" }}>{title} <span style={{ color: "#ea580c" }}>— 골반선</span></span>
    </div>
  );
}
