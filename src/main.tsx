import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import DietPlanner from "./pages/DietPlanner";
import AdminPage from "./pages/AdminPage";
import PostureAnalysis from "./pages/PostureAnalysis";
import ContractPrint from "./pages/ContractPrint";
import ContractForm from "./pages/ContractForm";
import SequenceMaker from "./pages/SequenceMaker";
import BeforeAfter from "./pages/BeforeAfter";
import MotionCheck from "./pages/MotionCheck";
import SubscriberGate from "./pages/SubscriberGate";

const path   = window.location.pathname;

// 정적 랜딩페이지는 dist/<이름>/page.htm 으로 빌드돼 있어 그대로 받아서 그립니다.
const LANDING: Record<string, string> = {
  "/academy": "/academy/page.htm",
  "/subscribe": "/subscribe/page.htm",
};
const landing = LANDING[path.replace(/\/$/, "") || "/"];

if (landing) {
  fetch(landing, { cache: "no-cache" })
    .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.text(); })
    .then((html) => { document.open(); document.write(html); document.close(); })
    .catch(() => { document.body.textContent = "페이지를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요."; });
} else {
  renderApp();
}

function renderApp() {
  const params = new URLSearchParams(window.location.search);
  const isContractView = path.startsWith("/contract") && (params.has("name") || params.has("contractDate") || params.has("program"));

  // /posture 와 /contract 작성 화면은 평생구독자 인증을 거칩니다.
  // 회원에게 보내는 계약서 출력 화면(/contract?name=...)은 회원이 열어야 하므로 잠그지 않습니다.
  // /motion = 회원용(횟수 체크·게임), /motion-pro = 트레이너용(+ 자세 분석)
  const page = path.startsWith("/admin")    ? <AdminPage />
             : path.startsWith("/posture") ? <SubscriberGate><PostureAnalysis /></SubscriberGate>
             : path.startsWith("/sequence") ? <SequenceMaker />
             : path.startsWith("/before-after") ? <BeforeAfter />
             : path.startsWith("/motion") ? <MotionCheck pro={path.startsWith("/motion-pro")} />
             : path.startsWith("/contract") ? (isContractView ? <ContractPrint /> : <SubscriberGate><ContractForm /></SubscriberGate>)
             : <DietPlanner />;

  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      {page}
    </StrictMode>
  );
}
