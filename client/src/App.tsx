import { Switch, Route, Redirect, useRoute, useLocation } from "wouter";
import { Component, type ReactNode } from "react";
import { trpc } from "./lib/trpc";

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-4 p-6">
          <p className="text-red-400 font-semibold">오류가 발생했습니다</p>
          <p className="text-sm text-muted-foreground">{(this.state.error as Error).message}</p>
          <button
            className="text-sm text-primary underline"
            onClick={() => { this.setState({ error: null }); window.history.back(); }}
          >
            뒤로가기
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
import Login from "./pages/Login";
import Register from "./pages/Register";
import KioskPage from "./pages/Kiosk";
import DietKioskPage from "./pages/DietKiosk";
import ConsultKioskPage from "./pages/ConsultKiosk";
import Dashboard from "./pages/Dashboard";
import GymDashboard from "./pages/GymDashboard";
import Members from "./pages/Members";
import MemberForm from "./pages/MemberForm";
import MemberDetail from "./pages/MemberDetail";
import TrainerDetail from "./pages/TrainerDetail";
import ParQ from "./pages/ParQ";
import AttendancePage from "./pages/AttendancePage";
import AttendanceCheck from "./pages/AttendanceCheck";
import MemberReport from "./pages/MemberReport";
import Trainers from "./pages/Trainers";
import Admin from "./pages/Admin";
import PT from "./pages/PT";
import Profile from "./pages/Profile";
import SettlementReport from "./pages/SettlementReport";
import TrainerSettlement from "./pages/TrainerSettlement";
import LeadsPage from "./pages/Leads";
import ContractPrint from "./pages/ContractPrint";
import Landing from "./pages/Landing";
import MemberContractPage from "./pages/MemberContractPage";
import Privacy from "./pages/Privacy";
import MyWorkPage from "./pages/MyWork";
import RevenuePage from "./pages/Revenue";
import ExpensesPage from "./pages/Expenses";
import MarketingPage from "./pages/Marketing";
import AiAnalysisPage from "./pages/AiAnalysis";
import AdminMembers from "./pages/AdminMembers";
import Layout from "./components/Layout";
import GymPlusLogin from "./pages/gym-plus/GymPlusLogin";
import GymPlusLayout from "./pages/gym-plus/GymPlusLayout";
import GymPlusDashboard from "./pages/gym-plus/GymPlusDashboard";
import GymPlusVideos from "./pages/gym-plus/GymPlusVideos";
import GymPlusVideoPlayer from "./pages/gym-plus/GymPlusVideoPlayer";
import GymPlusEvents from "./pages/gym-plus/GymPlusEvents";
import GymPlusEventDetail from "./pages/gym-plus/GymPlusEventDetail";
import GymPlusWorkout from "./pages/gym-plus/GymPlusWorkout";
import GymPlusMembership from "./pages/gym-plus/GymPlusMembership";
import GymPlusProfile from "./pages/gym-plus/GymPlusProfile";
import GymPlusDiet from "./pages/gym-plus/GymPlusDiet";
import GymPlusMissions from "./pages/gym-plus/GymPlusMissions";
import GymPlusDietPayback from "./pages/gym-plus/GymPlusDietPayback";
import GymPlusAdminPage from "./pages/GymPlusAdminPage";

// ZIANTGYM+ 회원앱 (통합관리 시스템과 완전 분리)
function GymPlusApp() {
  const [location] = useLocation();
  const { data: gymMember, isLoading } = trpc.gymPlus.memberMe.useQuery();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <p className="text-muted-foreground text-sm">로딩 중...</p>
      </div>
    );
  }

  if (location === "/gym-plus/login" || !gymMember) {
    return <GymPlusLogin />;
  }

  return (
    <GymPlusLayout>
      <ErrorBoundary>
        <Switch>
          <Route path="/gym-plus">{() => <GymPlusDashboard />}</Route>
          <Route path="/gym-plus/videos">{() => <GymPlusVideos />}</Route>
          <Route path="/gym-plus/videos/:id">
            {(params) => <GymPlusVideoPlayer videoId={parseInt(params.id!)} />}
          </Route>
          <Route path="/gym-plus/events">{() => <GymPlusEvents />}</Route>
          <Route path="/gym-plus/events/:id">
            {(params) => <GymPlusEventDetail eventId={parseInt(params.id!)} />}
          </Route>
          <Route path="/gym-plus/workout">{() => <GymPlusWorkout />}</Route>
          <Route path="/gym-plus/membership">{() => <GymPlusMembership />}</Route>
          <Route path="/gym-plus/diet">{() => <GymPlusDiet />}</Route>
          <Route path="/gym-plus/profile">{() => <GymPlusProfile />}</Route>
          <Route path="/gym-plus/missions">{() => <GymPlusMissions />}</Route>
          <Route path="/gym-plus/diet-payback">{() => <GymPlusDietPayback />}</Route>
          <Route>{() => <Redirect to="/gym-plus" />}</Route>
        </Switch>
      </ErrorBoundary>
    </GymPlusLayout>
  );
}

function App() {
  const [reportMatch, reportParams] = useRoute("/report/:token");
  const [location] = useLocation();
  const { data: user, isLoading } = trpc.auth.me.useQuery();

  // 키오스크 출입 페이지 (공개, 인증 불필요) — auth 체크 전에 처리
  // 메신저·브라우저가 붙이는 끝 슬래시나 대문자 때문에 로그인 화면으로 빠지지 않도록 정규화
  const kioskPath = location.toLowerCase().replace(/\/+$/, "");
  if (kioskPath === "/kiosk") {
    return <KioskPage />;
  }
  if (kioskPath === "/diet-kiosk" || kioskPath === "/kiosk-general") {
    return <DietKioskPage />;
  }
  if (kioskPath === "/consult-kiosk") {
    return <ConsultKioskPage />;
  }

  // 회원 이용계약서 전자서명 (공개, 토큰 링크)
  const memberContractMatch = location.match(/^\/contract\/([^/]+)\/?$/);
  if (memberContractMatch) {
    return <MemberContractPage token={memberContractMatch[1]} />;
  }

  // 랜딩 페이지 (공개) — 비로그인 루트 또는 /landing 직접 접근
  if (location === "/landing" || (!user && !isLoading && location === "/")) {
    return <Landing />;
  }

  // 개인정보처리방침 (공개)
  if (location === "/privacy") {
    return <Privacy />;
  }

  // ZIANTGYM+ 회원앱 (Layout 밖에서 독립 렌더)
  if (location.startsWith("/gym-plus")) {
    return <GymPlusApp />;
  }

  // 공개 보고서 / 계약서 페이지 - 인증 불필요
  if (reportMatch && reportParams) {
    return <MemberReport token={reportParams.token} />;
  }
  if (window.location.pathname === "/contract-print") {
    return <ContractPrint />;
  }

  if (isLoading) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center gap-4">
        <p className="text-gray-400 text-sm">로딩 중...</p>
      </div>
    );
  }

  if (!user) {
    if (window.location.pathname === "/register") return <Register />;
    if (window.location.pathname === "/login") return <Login />;
    const intended = window.location.pathname;
    if (intended !== "/" && intended !== "/landing") {
      window.location.href = `/login?redirect=${encodeURIComponent(intended)}`;
      return null;
    }
    return <Landing />;
  }

  // ZIANTGYM+ 어드민 — 로그인 후 admin/sub_admin만 접근 가능
  if (location === "/admin/gymplus") {
    if (user.role !== "admin" && user.role !== "sub_admin") return <Redirect to="/" />;
    return <GymPlusAdminPage />;
  }

  return (
    <Layout>
      <ErrorBoundary>
      <Switch>
        <Route path="/">{() => (user?.role === "admin" || user?.role === "sub_admin") ? <GymDashboard /> : user?.role === "consultant" ? <LeadsPage /> : <Dashboard />}</Route>
        <Route path="/gym-dashboard">{() => <GymDashboard />}</Route>
        <Route path="/my-work">{() => <MyWorkPage />}</Route>
        <Route path="/leads">{() => <LeadsPage />}</Route>
        <Route path="/revenue">{() => (user?.role === "admin" || user?.role === "sub_admin") ? <RevenuePage /> : <Redirect to="/" />}</Route>
        <Route path="/expenses">{() => (user?.role === "admin" || user?.role === "sub_admin") ? <ExpensesPage /> : <Redirect to="/" />}</Route>
        <Route path="/marketing">{() => (user?.role === "admin" || user?.role === "sub_admin") ? <MarketingPage /> : <Redirect to="/" />}</Route>
        <Route path="/ai-analysis">{() => (user?.role === "admin" || user?.role === "sub_admin") ? <AiAnalysisPage /> : <Redirect to="/" />}</Route>
        <Route path="/members">{() => (user?.role === "admin" || user?.role === "sub_admin") ? <AdminMembers /> : <Members />}</Route>
        <Route path="/members/new">{() => <MemberForm />}</Route>
        <Route path="/trainers/:id/members/new">
          {(params) => <MemberForm defaultTrainerId={parseInt(params.id!)} />}
        </Route>
        <Route path="/members/:id/edit">
          {(params) => <MemberForm memberId={parseInt(params.id!)} />}
        </Route>
        <Route path="/members/:id/parq">
          {(params) => <ParQ memberId={parseInt(params.id!)} />}
        </Route>
        <Route path="/members/:id">
          {(params) => <MemberDetail memberId={parseInt(params.id!)} />}
        </Route>
        <Route path="/attendance">{() => <AttendancePage />}</Route>
        <Route path="/attendance/:id">
          {(params) => <AttendanceCheck memberId={parseInt(params.id!)} />}
        </Route>
        <Route path="/pt">{() => <PT />}</Route>
        <Route path="/trainers">{() => <Trainers />}</Route>
        <Route path="/trainers/:id">
          {(params) => <TrainerDetail trainerId={parseInt(params.id!)} />}
        </Route>
        <Route path="/admin">{() => (user?.role === "admin" || user?.role === "sub_admin") ? <Admin /> : <Redirect to="/" />}</Route>
        <Route path="/settlement">{() => (user?.role === "admin" || user?.role === "sub_admin") ? <SettlementReport /> : <Redirect to="/" />}</Route>
        <Route path="/trainer-settlement">{() => (user?.role === "admin" || user?.role === "sub_admin") ? <TrainerSettlement /> : <Redirect to="/" />}</Route>
        <Route path="/profile">{() => <Profile />}</Route>
        <Route>{() => <Redirect to="/" />}</Route>
      </Switch>
      </ErrorBoundary>
    </Layout>
  );
}

export default App;
