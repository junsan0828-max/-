import { useEffect, useState } from "react";
import { CONTRACT_TERMS, PRIVACY_TERMS, MARKETING_TERMS } from "./ContractPrint";
import { useRef } from "react";

type MemberContract = {
  token: string;
  status: string;
  memberName: string;
  memberPhone: string | null;
  programDetail: string | null;
  amount: number;
  paymentMethod: string | null;
  startDate: string | null;
  endDate: string | null;
  sentAt: string | null;
  signedAt: string | null;
  signMethod: string | null;
  signed: boolean;
  agreedMarketing: boolean;
  signatureData: string | null;
  expiresAt: string;
};

function SignatureCanvas({ onSigned }: { onSigned: (dataUrl: string) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasDrawn, setHasDrawn] = useState(false);
  const lastPos = useRef<{ x: number; y: number } | null>(null);

  function getPos(e: React.MouseEvent | React.TouchEvent, canvas: HTMLCanvasElement) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    if ("touches" in e) {
      const t = e.touches[0];
      return { x: (t.clientX - rect.left) * scaleX, y: (t.clientY - rect.top) * scaleY };
    }
    const m = e as React.MouseEvent;
    return { x: (m.clientX - rect.left) * scaleX, y: (m.clientY - rect.top) * scaleY };
  }

  function startDraw(e: React.MouseEvent | React.TouchEvent) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    e.preventDefault();
    setIsDrawing(true);
    setHasDrawn(true);
    const pos = getPos(e, canvas);
    lastPos.current = pos;
    const ctx = canvas.getContext("2d")!;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 1.5, 0, Math.PI * 2);
    ctx.fillStyle = "#111";
    ctx.fill();
  }

  function draw(e: React.MouseEvent | React.TouchEvent) {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (!canvas || !lastPos.current) return;
    e.preventDefault();
    const pos = getPos(e, canvas);
    const ctx = canvas.getContext("2d")!;
    ctx.beginPath();
    ctx.moveTo(lastPos.current.x, lastPos.current.y);
    ctx.lineTo(pos.x, pos.y);
    ctx.strokeStyle = "#111";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
    lastPos.current = pos;
  }

  function endDraw() {
    setIsDrawing(false);
    lastPos.current = null;
  }

  function clear() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.getContext("2d")!.clearRect(0, 0, canvas.width, canvas.height);
    setHasDrawn(false);
  }

  function submit() {
    if (!hasDrawn || !canvasRef.current) return;
    onSigned(canvasRef.current.toDataURL("image/png"));
  }

  return (
    <div className="space-y-2">
      <div className="border-2 border-dashed border-gray-300 rounded-xl overflow-hidden bg-white">
        <canvas
          ref={canvasRef}
          width={600}
          height={200}
          className="w-full touch-none cursor-crosshair"
          style={{ display: "block" }}
          onMouseDown={startDraw}
          onMouseMove={draw}
          onMouseUp={endDraw}
          onMouseLeave={endDraw}
          onTouchStart={startDraw}
          onTouchMove={draw}
          onTouchEnd={endDraw}
        />
      </div>
      <div className="flex gap-2">
        <button onClick={clear} className="flex-1 py-2.5 text-sm border border-gray-300 rounded-xl text-gray-600 hover:bg-gray-50">
          다시 그리기
        </button>
        <button
          onClick={submit}
          disabled={!hasDrawn}
          className="flex-1 py-2.5 text-sm bg-blue-600 text-white rounded-xl font-medium hover:bg-blue-700 disabled:opacity-40"
        >
          서명 완료
        </button>
      </div>
    </div>
  );
}


const AUTO_SIGN_DAYS = 7;

const AUTO_CONSENT_TERMS = `제7조 (전자서명 및 간주 동의)
① 회원은 본 계약서를 전자서명으로 체결할 수 있습니다.
② 계약서를 전달받은 날부터 ${AUTO_SIGN_DAYS}일 이내에 서명하지 않고 이의를 제기하지 않으면, 위 계약 내용과 약관, 개인정보 수집·이용에 동의한 것으로 처리됩니다. (마케팅 수신은 선택 동의이므로 서명 없이는 동의한 것으로 처리되지 않습니다.)
③ 이의가 있는 경우 센터에 알려 주시면 계약 내용을 확인해 드립니다.`;

function fmtDate(v: string | null) {
  if (!v) return "-";
  const d = new Date(v);
  return isNaN(d.getTime()) ? v : d.toLocaleDateString("ko-KR");
}

export default function MemberContractPage({ token }: { token: string }) {
  const [data, setData] = useState<MemberContract | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [marketing, setMarketing] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showFull, setShowFull] = useState(false);
  const [expired, setExpired] = useState(false);

  async function load() {
    try {
      const r = await fetch(`/api/member-contract/${token}`);
      if (r.status === 410) { setExpired(true); return; }
      if (!r.ok) throw new Error("계약서를 찾을 수 없습니다.");
      setData(await r.json());
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { load(); }, [token]);

  async function sign(signatureDataUrl: string) {
    setSubmitting(true);
    try {
      const r = await fetch(`/api/member-contract/${token}/sign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signatureDataUrl, agreedMarketing: marketing }),
      });
      if (!r.ok) throw new Error((await r.json()).error || "서명에 실패했습니다.");
      await load();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <div className="min-h-screen flex items-center justify-center text-gray-500">로딩 중...</div>;
  if (expired) return <div className="min-h-screen flex items-center justify-center p-6 text-center text-gray-600 text-sm">계약서 저장 기간(14일)이 지나 더 이상 열 수 없습니다.<br />사본이 필요하시면 센터로 문의해 주세요.</div>;
  if (error || !data) return <div className="min-h-screen flex items-center justify-center text-gray-500">{error ?? "계약서를 찾을 수 없습니다."}</div>;

  const done = data.status === "signed" || data.status === "auto_signed";
  const base = data.sentAt ? new Date(data.sentAt) : new Date();
  const deadline = new Date(base.getTime() + AUTO_SIGN_DAYS * 86400000).toLocaleDateString("ko-KR");
  const expiresLabel = new Date(data.expiresAt).toLocaleDateString("ko-KR");

  return (
    <div className="min-h-screen bg-gray-50 p-4 text-gray-800">
      <div className="max-w-lg mx-auto space-y-4">
        <div className="text-center py-4">
          <p className="text-lg font-bold">자이언트짐</p>
          <h1 className="text-xl font-bold mt-1">회원 이용계약서</h1>
        </div>

        <style>{`@media print { .no-print { display: none !important; } }`}</style>
        <div className="no-print bg-red-50 border border-red-300 rounded-lg p-3 text-sm text-red-800 text-center">
          <b>계약서를 꼭 저장해 주세요.</b><br />저장하지 않으면 {expiresLabel} 이후 이 링크가 사라져 계약서를 다시 볼 수 없습니다.
        </div>

        <div className="bg-white border rounded-lg p-4 text-sm space-y-1">
          <p className="font-semibold">{data.memberName} 회원님</p>
          <p>이용권: {data.programDetail ?? "-"}</p>
          <p>이용기간: {fmtDate(data.startDate)} ~ {fmtDate(data.endDate)}</p>
          <p>결제: {data.amount.toLocaleString()}원{data.paymentMethod ? ` (${data.paymentMethod})` : ""}</p>
        </div>

        {done ? (
          <>
            <div className="bg-green-50 border border-green-200 rounded-lg p-4 text-sm text-green-800 text-center">
              {data.status === "signed"
                ? `전자서명이 완료되었습니다. (${fmtDate(data.signedAt)})`
                : `안내 기간(${AUTO_SIGN_DAYS}일) 내 이의가 없어 동의한 것으로 처리되었습니다. (${fmtDate(data.signedAt)})`}
            </div>
            <div className="bg-white border rounded-lg p-4 text-xs whitespace-pre-wrap leading-relaxed space-y-4">
              <div>{CONTRACT_TERMS}</div>
              <div>{AUTO_CONSENT_TERMS}</div>
              <div><b>[개인정보 수집·이용 동의]</b>{"\n"}{PRIVACY_TERMS}</div>
              {data.signatureData && (
                <div className="text-sm">
                  <p>회원 서명 ({fmtDate(data.signedAt)})</p>
                  <img src={data.signatureData} alt="서명" className="h-20 mt-1 border bg-white" />
                </div>
              )}
            </div>
            <button onClick={() => window.print()} className="no-print w-full py-3 bg-blue-600 text-white rounded-xl font-medium">
              계약서 저장 (PDF)
            </button>
            <p className="no-print text-xs text-center text-gray-500">누른 뒤 인쇄 화면에서 'PDF로 저장'(또는 '파일에 저장')을 선택하세요.</p>
          </>
        ) : (
          <>
            <div className="bg-amber-50 border border-amber-300 rounded-lg p-4 text-sm space-y-2">
              <p className="font-bold text-amber-900">서명 전 꼭 확인해 주세요</p>
              <ul className="list-disc pl-5 space-y-1 text-amber-900">
                <li>이용기간과 결제 내용은 위 표시와 같습니다.</li>
                <li>환불은 관련 법령과 센터 환불 규정에 따라 처리됩니다.</li>
                <li>부상·질병 등 불가피한 사유가 있으면 이용 정지를 신청할 수 있습니다.</li>
                <li>건강 상태를 사실대로 알려 주셔야 하며, 허위 고지로 생긴 문제는 회원 본인에게 책임이 있습니다.</li>
                <li>센터 내 사고는 센터에 과실이 없으면 책임지지 않으며, 개인 소지품 분실도 책임지지 않습니다.</li>
                <li>
                  <b>{deadline}까지 서명하지 않고 이의도 없으면, 계약 내용에 동의한 것으로 처리됩니다.</b>
                </li>
              </ul>
            </div>

            <button className="w-full text-sm text-blue-700 underline" onClick={() => setShowFull(!showFull)}>
              {showFull ? "전체 계약서 접기" : "전체 계약서 보기"}
            </button>
            {showFull && (
              <div className="bg-white border rounded-lg p-4 text-xs whitespace-pre-wrap leading-relaxed space-y-4">
                <div>{CONTRACT_TERMS}</div>
                <div>{AUTO_CONSENT_TERMS}</div>
                <div><b>[개인정보 수집·이용 동의]</b>{"\n"}{PRIVACY_TERMS}</div>
                <div><b>[마케팅 수신 동의 (선택)]</b>{"\n"}{MARKETING_TERMS}</div>
              </div>
            )}

            <label className="flex items-start gap-2 text-sm bg-white border rounded-lg p-3">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1" />
              <span>위 안내와 계약서 전체, 개인정보 수집·이용에 동의합니다. (필수)</span>
            </label>
            <label className="flex items-start gap-2 text-sm bg-white border rounded-lg p-3">
              <input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} className="mt-1" />
              <span>이벤트·프로모션 안내 수신에 동의합니다. (선택)</span>
            </label>

            {agreed ? (
              <div className="bg-white border rounded-lg p-4 space-y-2">
                <p className="text-sm font-semibold">아래 칸에 서명해 주세요</p>
                {submitting ? <p className="text-sm text-gray-500">저장 중...</p> : <SignatureCanvas onSigned={sign} />}
              </div>
            ) : (
              <p className="text-xs text-center text-gray-500">필수 동의에 체크하면 서명 칸이 나타납니다.</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
