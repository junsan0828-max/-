import { useState, type ReactNode } from "react";
import { Newspaper, Lock, ArrowRight, CheckCircle2, Loader2, Gift } from "lucide-react";

// 피트니스경영신문 평생구독자 전용 잠금.
// /posture · /contract(작성 화면)는 이 확인을 통과해야 열립니다.
// 한 번 인증하면 localStorage에 남아 다음 방문부터는 바로 열립니다(두 페이지 공유).
const STORE_KEY = "ifk_subscriber_verified";

type Verified = { name: string; at: number };

function readVerified(): Verified | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    if (raw === "1" || raw === "true") return { name: "", at: 0 };
    const j = JSON.parse(raw) as Partial<Verified>;
    if (j && typeof j === "object" && (j.name || j.at)) return { name: String(j.name || ""), at: Number(j.at) || 0 };
    return null;
  } catch {
    return null;
  }
}

export default function SubscriberGate({ children }: { children: ReactNode }) {
  // 처음 그릴 때 바로 읽어, 인증된 사용자에게 빈 화면이 잠깐 스치지 않게 합니다.
  const [verified, setVerified] = useState<Verified | null>(() => readVerified());
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const contact = value.trim();
    if (!contact || busy) return;
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/verify-subscriber", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contact }),
      });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; name?: string; message?: string };
      if (j.ok) {
        const v = { name: j.name || "", at: Date.now() };
        try { localStorage.setItem(STORE_KEY, JSON.stringify(v)); } catch { /* 저장 실패해도 이번 방문은 그대로 */ }
        setVerified(v);
      } else {
        setError(j.message || "인증하지 못했습니다. 잠시 후 다시 시도해 주세요.");
      }
    } catch {
      setError("인터넷 연결을 확인하고 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  }

  if (verified) return <>{children}</>;

  return (
    <div style={{ minHeight: "100vh", background: "#0b1f44", fontFamily: "'Noto Sans KR', sans-serif", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div style={{ width: "100%", maxWidth: 420, background: "#ffffff", borderRadius: 20, padding: "28px 22px 22px", boxShadow: "0 18px 50px rgba(4, 14, 36, .45)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#3b6fd8", fontWeight: 700, fontSize: 13, letterSpacing: "-.01em" }}>
          <Newspaper size={16} /> 피트니스경영신문
        </div>

        <h1 style={{ margin: "10px 0 6px", fontSize: 21, lineHeight: 1.35, color: "#0b1f44", letterSpacing: "-.02em" }}>
          평생구독자 전용 도구
        </h1>
        <p style={{ margin: "0 0 4px", fontSize: 14, lineHeight: 1.6, color: "#5b6b86", wordBreak: "keep-all", overflowWrap: "break-word" }}>
          무료 평생구독 신청자 전용 화면입니다.
          <br />체형 분석 라인 드로잉과 전자 회원 계약서를 그대로 쓰실 수 있습니다.
        </p>

        <form onSubmit={submit} style={{ marginTop: 18 }}>
          <label htmlFor="sub-contact" style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600, color: "#0f172a", marginBottom: 8, wordBreak: "keep-all" }}>
            <Lock size={13} /> 평생구독 신청 시 입력한 이메일 또는 연락처
          </label>
          <input
            id="sub-contact"
            type="text"
            inputMode="email"
            autoComplete="email"
            value={value}
            onChange={(e) => { setValue(e.target.value); if (error) setError(""); }}
            placeholder="이메일 또는 010-1234-5678"
            className="placeholder:text-sm placeholder:text-[#8593ab]"
            disabled={busy}
            style={{
              width: "100%", height: 46, padding: "0 14px", fontSize: 16, color: "#0f172a",
              border: `1.5px solid ${error ? "#e2664c" : "#dbe3f0"}`, borderRadius: 12, outline: "none",
              background: busy ? "#f3f6fb" : "#fff", boxSizing: "border-box",
            }}
          />
          {error && (
            <p role="alert" style={{ margin: "8px 2px 0", fontSize: 13, lineHeight: 1.5, color: "#c2412d" }}>{error}</p>
          )}
          <button
            type="submit"
            disabled={busy || !value.trim()}
            style={{
              width: "100%", height: 48, marginTop: 12, border: 0, borderRadius: 12, cursor: busy || !value.trim() ? "default" : "pointer",
              background: busy || !value.trim() ? "#9db6e4" : "#3b6fd8", color: "#fff", fontSize: 16, fontWeight: 700,
              display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
            }}
          >
            {busy ? <><Loader2 size={18} className="animate-spin" /> 확인 중…</> : <>인증하고 시작하기 <ArrowRight size={17} /></>}
          </button>
        </form>

        <div style={{ borderTop: "1px solid #eef2f8", margin: "20px 0 14px" }} />

        <a
          href="/subscribe"
          style={{
            display: "flex", alignItems: "center", justifyContent: "center", gap: 8, height: 46, borderRadius: 12,
            background: "#f2f6fd", color: "#1d4ed8", fontSize: 14.5, fontWeight: 700, textDecoration: "none",
          }}
        >
          <Gift size={16} /> 무료 평생구독 신청하기
        </a>
        <p style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 5, margin: "12px 0 0", fontSize: 12, color: "#8593ab", wordBreak: "keep-all", textAlign: "center" }}>
          <CheckCircle2 size={13} /> 한 번 인증하면 이 기기에서는 다시 묻지 않습니다.
        </p>
      </div>
    </div>
  );
}
