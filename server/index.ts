import express from "express";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import cors from "cors";
import path from "path";
import fs from "fs";
import bcrypt from "bcryptjs";
import webpush from "web-push";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter, syncMembersToGymPlus } from "./routers";
import { db, pool } from "./db";
import type { AuthUser } from "./auth";
import { users, trainers, trainerSettings, sheetSyncConfig } from "../drizzle/schema";
import { eq } from "drizzle-orm";

const app = express();
const PORT = parseInt(process.env.PORT || "3000");

const PgSession = connectPgSimple(session);

app.set("trust proxy", 1);
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(
  session({
    store: new PgSession({
      pool,
      tableName: "session",
      createTableIfMissing: true,
    }),
    secret: process.env.SESSION_SECRET || "trainer-app-secret",
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
  })
);

// tRPC API
app.use(
  "/trpc",
  createExpressMiddleware({
    router: appRouter,
    createContext: ({ req, res }) => ({
      user: (req.session as any)?.user as AuthUser | undefined,
      req,
      res,
    }),
  })
);

// 네이버 서치어드바이저 소유확인 파일
app.get("/naver091f3cc9f98f0ad7fd5e5d8eb8dd09c9.html", (_req, res) => {
  res.type("text/html").send("naver-site-verification: naver091f3cc9f98f0ad7fd5e5d8eb8dd09c9");
});

// 사이트맵
app.get("/sitemap.xml", (_req, res) => {
  res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://ziantgym.com/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>
  <url><loc>https://ziantgym.com/jeongwang-gym</loc><changefreq>monthly</changefreq><priority>0.9</priority></url>
  <url><loc>https://ziantgym.com/jeongwang-pt</loc><changefreq>monthly</changefreq><priority>0.9</priority></url>
  <url><loc>https://ziantgym.com/siheung-gym</loc><changefreq>monthly</changefreq><priority>0.9</priority></url>
  <url><loc>https://ziantgym.com/posture</loc><changefreq>monthly</changefreq><priority>0.8</priority></url>
  <url><loc>https://ziantgym.com/backpain</loc><changefreq>monthly</changefreq><priority>0.8</priority></url>
  <url><loc>https://ziantgym.com/knee-pain</loc><changefreq>monthly</changefreq><priority>0.8</priority></url>
</urlset>`);
});

// 회원 이용계약서 전자서명 (토큰 기반, 인증 불필요)
app.get("/api/member-contract/:token", async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM member_contracts WHERE token = $1', [req.params.token]);
    const c = r.rows[0];
    if (!c) return res.status(404).json({ error: "계약서를 찾을 수 없습니다" });
    const expiresAt = new Date(new Date(c.sentAt ?? c.createdAt).getTime() + 14 * 86400000);
    if (Date.now() > expiresAt.getTime()) return res.status(410).json({ error: "expired" });
    if (!c.viewedAt) await pool.query('UPDATE member_contracts SET "viewedAt" = $1 WHERE id = $2', [new Date().toISOString(), c.id]);
    const { signatureData, ...safe } = c;
    return res.json({ ...safe, signed: !!signatureData, signatureData: signatureData ?? null, expiresAt: expiresAt.toISOString() });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "오류" });
  }
});

app.post("/api/member-contract/:token/sign", async (req, res) => {
  try {
    const { signatureDataUrl, agreedMarketing } = req.body ?? {};
    if (typeof signatureDataUrl !== "string" || !signatureDataUrl.startsWith("data:image/png;base64,") || signatureDataUrl.length > 500_000) {
      return res.status(400).json({ error: "서명 데이터가 올바르지 않습니다" });
    }
    const r = await pool.query('SELECT * FROM member_contracts WHERE token = $1', [req.params.token]);
    const c = r.rows[0];
    if (!c) return res.status(404).json({ error: "계약서를 찾을 수 없습니다" });
    if (Date.now() > new Date(c.sentAt ?? c.createdAt).getTime() + 14 * 86400000) return res.status(410).json({ error: "저장 기간이 지난 계약서입니다" });
    if (c.status === "signed" || c.status === "auto_signed") return res.status(409).json({ error: "이미 처리된 계약서입니다" });
    const now = new Date().toISOString();
    await pool.query(
      'UPDATE member_contracts SET status = $1, "signedAt" = $2, "signMethod" = $3, "signatureData" = $4, "agreedMarketing" = $5 WHERE id = $6',
      ["signed", now, "self", signatureDataUrl, !!agreedMarketing, c.id]
    );
    await pool.query('UPDATE members SET "signatureDataUrl" = $1 WHERE id = $2', [signatureDataUrl, c.memberId]);
    return res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "오류" });
  }
});

// 프론트엔드 정적 파일 서빙
const clientDistPath = path.join(process.cwd(), "client", "dist");
if (fs.existsSync(clientDistPath)) {
  // SEO 페이지 라우팅 (catch-all 전에 등록)
  const seoRoutes: Record<string, string> = {
    "/jeongwang-gym": "jeongwang-gym.html",
    "/jeongwang-pt":  "jeongwang-pt.html",
    "/siheung-gym":   "siheung-gym.html",
    "/posture":       "posture.html",
    "/backpain":      "backpain.html",
    "/knee-pain":     "knee-pain.html",
  };
  Object.entries(seoRoutes).forEach(([route, file]) => {
    app.get(route, (_req, res) => {
      res.sendFile(path.join(clientDistPath, "seo", file));
    });
  });

  app.get("/.well-known/assetlinks.json", (_req, res) => {
    res.json([{
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: "com.ziantgym.plus",
        sha256_cert_fingerprints: [
          process.env.TWA_SHA256_FINGERPRINT || "TO_BE_SET_AFTER_SIGNING"
        ],
      },
    }]);
  });

  app.get("/sw.js", (_req, res) => {
    res.setHeader("Service-Worker-Allowed", "/");
    res.setHeader("Content-Type", "application/javascript");
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.join(clientDistPath, "sw.js"));
  });

  app.get("/manifest.json", (_req, res) => {
    res.setHeader("Content-Type", "application/manifest+json");
    res.sendFile(path.join(clientDistPath, "manifest.json"));
  });

  app.use(express.static(clientDistPath));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(clientDistPath, "index.html"));
  });
} else {
  app.get("/", (_req, res) => {
    res.send("클라이언트 빌드가 필요합니다: npm run build");
  });
}

// DB 초기화 (PostgreSQL)
async function initDatabase() {
  console.log("🔧 DB 초기화 중...");

  const tables = [
    `CREATE TABLE IF NOT EXISTS member_contracts (
      id SERIAL PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      "memberId" INTEGER NOT NULL,
      "revenueEntryId" INTEGER UNIQUE,
      "memberName" TEXT NOT NULL,
      "memberPhone" TEXT,
      "branchId" INTEGER,
      "programDetail" TEXT,
      amount INTEGER NOT NULL DEFAULT 0,
      "paymentMethod" TEXT,
      "startDate" TEXT,
      "endDate" TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      "sentAt" TEXT,
      "viewedAt" TEXT,
      "signedAt" TEXT,
      "signMethod" TEXT,
      "signatureData" TEXT,
      "agreedMarketing" BOOLEAN NOT NULL DEFAULT FALSE,
      "createdAt" TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'trainer',
      "createdAt" TEXT NOT NULL DEFAULT now()::text,
      "updatedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS trainers (
      id SERIAL PRIMARY KEY,
      "userId" INTEGER NOT NULL UNIQUE,
      "trainerName" TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      "createdAt" TEXT NOT NULL DEFAULT now()::text,
      "updatedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS trainer_settings (
      id SERIAL PRIMARY KEY,
      "trainerId" INTEGER NOT NULL UNIQUE,
      "settlementRate" INTEGER NOT NULL DEFAULT 50,
      "createdAt" TEXT NOT NULL DEFAULT now()::text,
      "updatedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS members (
      id SERIAL PRIMARY KEY,
      "trainerId" INTEGER NOT NULL,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      "birthDate" TEXT,
      gender TEXT,
      grade TEXT NOT NULL DEFAULT 'basic',
      status TEXT NOT NULL DEFAULT 'active',
      "membershipStart" TEXT,
      "membershipEnd" TEXT,
      "profileNote" TEXT,
      "visitRoute" TEXT,
      "createdAt" TEXT NOT NULL DEFAULT now()::text,
      "updatedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS pt_packages (
      id SERIAL PRIMARY KEY,
      "memberId" INTEGER NOT NULL,
      "trainerId" INTEGER,
      "totalSessions" INTEGER NOT NULL,
      "usedSessions" INTEGER NOT NULL DEFAULT 0,
      "packageName" TEXT,
      "startDate" TEXT,
      "expiryDate" TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      price INTEGER,
      "pricePerSession" INTEGER,
      "paymentAmount" INTEGER,
      "unpaidAmount" INTEGER,
      "paymentMethod" TEXT,
      "paymentDate" TEXT,
      "paymentMemo" TEXT,
      "createdAt" TEXT NOT NULL DEFAULT now()::text,
      "updatedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS attendances (
      id SERIAL PRIMARY KEY,
      "memberId" INTEGER NOT NULL,
      "trainerId" INTEGER NOT NULL,
      "attendDate" TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'attended',
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS pt_session_logs (
      id SERIAL PRIMARY KEY,
      "memberId" INTEGER NOT NULL,
      "trainerId" INTEGER NOT NULL,
      "packageId" INTEGER,
      "sessionDate" TEXT NOT NULL,
      notes TEXT,
      "bodyPart" TEXT,
      "exercisesJson" TEXT,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS payments (
      id SERIAL PRIMARY KEY,
      "memberId" INTEGER NOT NULL,
      "trainerId" INTEGER,
      amount INTEGER NOT NULL,
      "paymentDate" TEXT,
      "paymentMethod" TEXT,
      memo TEXT,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS workout_memos (
      id SERIAL PRIMARY KEY,
      "memberId" INTEGER NOT NULL,
      "trainerId" INTEGER NOT NULL,
      "memoDate" TEXT NOT NULL,
      content TEXT NOT NULL,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS attendance_checks (
      id SERIAL PRIMARY KEY,
      "memberId" INTEGER NOT NULL,
      "trainerId" INTEGER NOT NULL,
      "checkDate" TEXT NOT NULL,
      "checkTime" TEXT,
      status TEXT NOT NULL DEFAULT 'attended',
      "conditionScore" INTEGER,
      "sleepHours" TEXT,
      "energyLevel" TEXT,
      diet TEXT,
      "painLevel" INTEGER,
      "painArea" TEXT,
      "painSide" TEXT,
      notes TEXT,
      "createdAt" TEXT NOT NULL DEFAULT now()::text,
      "updatedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS report_tokens (
      id SERIAL PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      "memberId" INTEGER NOT NULL,
      "trainerId" INTEGER NOT NULL,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS sheet_sync_config (
      id SERIAL PRIMARY KEY,
      "sheetUrl" TEXT NOT NULL,
      "columnOffset" INTEGER NOT NULL DEFAULT 1,
      "lastSyncedCount" INTEGER NOT NULL DEFAULT 0,
      "mappingJson" TEXT NOT NULL DEFAULT '{}',
      enabled INTEGER NOT NULL DEFAULT 1,
      "syncedAt" TEXT,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS sheet_pending_members (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      "birthDate" TEXT,
      gender TEXT,
      grade TEXT,
      "membershipStart" TEXT,
      "membershipEnd" TEXT,
      "profileNote" TEXT,
      "ptProgram" TEXT,
      "ptSessions" INTEGER,
      "paymentAmount" INTEGER,
      "unpaidAmount" INTEGER,
      "paymentMethod" TEXT,
      "sheetRowIndex" INTEGER,
      "importedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS par_q (
      id SERIAL PRIMARY KEY,
      "memberId" INTEGER NOT NULL UNIQUE,
      height TEXT, weight TEXT, "muscleMass" TEXT, "bodyFatPercent" TEXT, "bodyFatKg" TEXT,
      "waistCircumference" TEXT, "systolicBp" TEXT, "diastolicBp" TEXT,
      "totalCholesterol" TEXT, "hdlCholesterol" TEXT, "ldlCholesterol" TEXT,
      triglycerides TEXT, "fastingBloodSugar" TEXT, "postMealBloodSugar" TEXT,
      "hba1c" TEXT, "boneDensity" TEXT, occupation TEXT, "workEnvironment" TEXT,
      "exerciseExperience" TEXT, "visitRoute" TEXT,
      goal1 TEXT, goal2 TEXT, goal3 TEXT,
      "dietIssues" TEXT, "alcoholIssues" TEXT, "sleepIssues" TEXT, "activityIssues" TEXT,
      "chronicDiseases" TEXT, "musculoskeletalIssues" TEXT, "posturalIssues" TEXT,
      "createdAt" TEXT NOT NULL DEFAULT now()::text,
      "updatedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS pt_pauses (
      id SERIAL PRIMARY KEY,
      "packageId" INTEGER NOT NULL,
      "memberId" INTEGER NOT NULL,
      "pauseStart" TEXT NOT NULL,
      "pauseEnd" TEXT,
      reason TEXT,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS schedules (
      id SERIAL PRIMARY KEY,
      "memberId" INTEGER NOT NULL,
      "trainerId" INTEGER NOT NULL,
      "scheduledDate" TEXT NOT NULL,
      "scheduledTime" TEXT,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS gym_plus_members (
      id SERIAL PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      "membershipType" TEXT NOT NULL DEFAULT 'general',
      "membershipStart" TEXT,
      "membershipEnd" TEXT,
      "isActive" INTEGER NOT NULL DEFAULT 1,
      "createdAt" TEXT NOT NULL DEFAULT now()::text,
      "updatedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS gym_plus_video_categories (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      "sortOrder" INTEGER NOT NULL DEFAULT 0,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS gym_plus_videos (
      id SERIAL PRIMARY KEY,
      "categoryId" INTEGER,
      title TEXT NOT NULL,
      description TEXT,
      "videoUrl" TEXT NOT NULL,
      "thumbnailUrl" TEXT,
      duration TEXT,
      level TEXT NOT NULL DEFAULT 'beginner',
      "bodyPart" TEXT,
      "isPublished" INTEGER NOT NULL DEFAULT 1,
      "sortOrder" INTEGER NOT NULL DEFAULT 0,
      "createdAt" TEXT NOT NULL DEFAULT now()::text,
      "updatedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS gym_plus_events (
      id SERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      "imageUrl" TEXT,
      "eventType" TEXT NOT NULL DEFAULT 'notice',
      "startDate" TEXT,
      "endDate" TEXT,
      "isPublished" INTEGER NOT NULL DEFAULT 1,
      "isPinned" INTEGER NOT NULL DEFAULT 0,
      "createdAt" TEXT NOT NULL DEFAULT now()::text,
      "updatedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS gym_plus_workout_logs (
      id SERIAL PRIMARY KEY,
      "gymPlusMemberId" INTEGER NOT NULL,
      "logDate" TEXT NOT NULL,
      title TEXT,
      "exercisesJson" TEXT,
      "bodyPartsJson" TEXT,
      "durationMinutes" INTEGER,
      "caloriesBurned" INTEGER,
      "bodyWeight" TEXT,
      notes TEXT,
      mood TEXT,
      "createdAt" TEXT NOT NULL DEFAULT now()::text,
      "updatedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS gym_plus_member_health (
      id SERIAL PRIMARY KEY,
      "gymPlusMemberId" INTEGER NOT NULL UNIQUE,
      height TEXT,
      weight TEXT,
      "birthYear" TEXT,
      gender TEXT,
      parq1 TEXT,
      parq2 TEXT,
      parq3 TEXT,
      parq4 TEXT,
      parq5 TEXT,
      parq6 TEXT,
      parq7 TEXT,
      "parqSubmittedAt" TEXT,
      "bodyAnalysisRequested" INTEGER DEFAULT 0 NOT NULL,
      "bodyAnalysisRequestedAt" TEXT,
      "gymRulesAgreed" INTEGER DEFAULT 0,
      "appGuideConfirmed" INTEGER DEFAULT 0,
      "parqJson" TEXT,
      "createdAt" TEXT NOT NULL DEFAULT now()::text,
      "updatedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
  ];

  for (const sql of tables) {
    await pool.query(sql);
  }

  // 신규 컬럼 마이그레이션 (IF NOT EXISTS)
  const alterStatements = [
    `ALTER TABLE pt_session_logs ADD COLUMN IF NOT EXISTS goal TEXT`,
    `ALTER TABLE pt_session_logs ADD COLUMN IF NOT EXISTS feedback TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS "lastLoginAt" TEXT`,
    `CREATE TABLE IF NOT EXISTS branches (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `ALTER TABLE trainers ADD COLUMN IF NOT EXISTS "branchId" INTEGER`,
    `ALTER TABLE gym_plus_workout_logs ADD COLUMN IF NOT EXISTS "bodyPartsJson" TEXT`,
    `ALTER TABLE gym_plus_workout_logs ADD COLUMN IF NOT EXISTS "conditionScore" INTEGER`,
    `ALTER TABLE gym_plus_workout_logs ADD COLUMN IF NOT EXISTS "sleepHours" TEXT`,
    `ALTER TABLE gym_plus_workout_logs ADD COLUMN IF NOT EXISTS "energyLevel" TEXT`,
    `ALTER TABLE gym_plus_workout_logs ADD COLUMN IF NOT EXISTS "workoutTheme" TEXT`,
    `ALTER TABLE gym_plus_videos ADD COLUMN IF NOT EXISTS "recommendedSets" INTEGER`,
    `ALTER TABLE gym_plus_videos ADD COLUMN IF NOT EXISTS "recommendedReps" TEXT`,
    `ALTER TABLE gym_plus_videos ADD COLUMN IF NOT EXISTS "restSeconds" INTEGER`,
    `ALTER TABLE gym_plus_workout_logs ADD COLUMN IF NOT EXISTS "intensity" TEXT`,
    `CREATE TABLE IF NOT EXISTS trainer_branches (
      id SERIAL PRIMARY KEY,
      "trainerId" INTEGER NOT NULL,
      "branchId" INTEGER NOT NULL,
      UNIQUE("trainerId", "branchId")
    )`,
    `ALTER TABLE gym_plus_members ADD COLUMN IF NOT EXISTS "memberId" INTEGER`,
    `ALTER TABLE gym_plus_members ADD COLUMN IF NOT EXISTS "appInstalledAt" TEXT`,
    `ALTER TABLE gym_plus_member_health ADD COLUMN IF NOT EXISTS "gymRulesAgreed" INTEGER DEFAULT 0`,
    `ALTER TABLE gym_plus_member_health ADD COLUMN IF NOT EXISTS "appGuideConfirmed" INTEGER DEFAULT 0`,
    `ALTER TABLE gym_plus_member_health ADD COLUMN IF NOT EXISTS "parqJson" TEXT`,
    `ALTER TABLE gym_plus_events ADD COLUMN IF NOT EXISTS "linkUrl" TEXT`,
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "currentMembershipEnd" TEXT`,
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "requestedPeriod" TEXT`,
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "createdAt" TEXT DEFAULT now()::text`,
    // 레거시 스키마에서 남은, 현재 코드가 채우지 않는 NOT NULL(기본값 없음) 컬럼 방어 정리.
    // requestedAt 등 옛 컬럼이 NOT NULL로 남아 신청 INSERT를 막던 문제를 근본 해결한다.
    // (id/gymPlusMemberId는 무결성 유지를 위해 제외, 나머지는 기본값 부여 후 NOT NULL 해제)
    `DO $$
      DECLARE col TEXT;
      BEGIN
        FOR col IN
          SELECT column_name FROM information_schema.columns
          WHERE table_name = 'gym_plus_membership_renewals'
            AND is_nullable = 'NO'
            AND column_default IS NULL
            AND column_name NOT IN ('id', 'gymPlusMemberId')
        LOOP
          IF col IN ('requestedAt', 'createdAt', 'updatedAt') THEN
            EXECUTE format('ALTER TABLE gym_plus_membership_renewals ALTER COLUMN %I SET DEFAULT now()::text', col);
          END IF;
          EXECUTE format('ALTER TABLE gym_plus_membership_renewals ALTER COLUMN %I DROP NOT NULL', col);
        END LOOP;
      END $$`,
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "bonusDays" INTEGER DEFAULT 0`,
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "memberName" TEXT`,
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "memberPhone" TEXT`,
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "notes" TEXT`,
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "agreedToTerms" INTEGER DEFAULT 0`,
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "agreedPrivacy" INTEGER DEFAULT 0`,
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "agreedMarketing" INTEGER DEFAULT 0`,
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "trainerName" TEXT`,
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "contractDate" TEXT`,
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "signatureData" TEXT`,
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "status" TEXT DEFAULT 'pending'`,
    // 통합운영 연동: 회원 앱에서 입력한 금액·개월·결제방법·회원권 유형 전달용
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "requestedAmount" INTEGER`,
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "requestedMonths" INTEGER`,
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "paymentMethod" TEXT`,
    `ALTER TABLE gym_plus_membership_renewals ADD COLUMN IF NOT EXISTS "membershipType" TEXT`,
    `CREATE TABLE IF NOT EXISTS gym_plus_membership_renewals (
      "id" SERIAL PRIMARY KEY,
      "gymPlusMemberId" INTEGER NOT NULL,
      "currentMembershipEnd" TEXT,
      "requestedPeriod" TEXT NOT NULL,
      "bonusDays" INTEGER DEFAULT 0 NOT NULL,
      "memberName" TEXT,
      "memberPhone" TEXT,
      "notes" TEXT,
      "agreedToTerms" INTEGER DEFAULT 0 NOT NULL,
      "agreedPrivacy" INTEGER DEFAULT 0 NOT NULL,
      "agreedMarketing" INTEGER DEFAULT 0 NOT NULL,
      "trainerName" TEXT,
      "contractDate" TEXT,
      "signatureData" TEXT,
      "status" TEXT DEFAULT 'pending' NOT NULL,
      "createdAt" TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS landing_inquiries (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      purpose TEXT,
      message TEXT,
      status TEXT DEFAULT 'new' NOT NULL,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `ALTER TABLE landing_inquiries ADD COLUMN IF NOT EXISTS birthdate TEXT`,
    `ALTER TABLE landing_inquiries ADD COLUMN IF NOT EXISTS gender TEXT`,
    `ALTER TABLE landing_inquiries ADD COLUMN IF NOT EXISTS height TEXT`,
    `ALTER TABLE landing_inquiries ADD COLUMN IF NOT EXISTS "exercisePurpose" TEXT`,
    `ALTER TABLE landing_inquiries ADD COLUMN IF NOT EXISTS "exerciseExperience" TEXT`,
    `ALTER TABLE landing_inquiries ADD COLUMN IF NOT EXISTS concern TEXT`,
    `ALTER TABLE landing_inquiries ADD COLUMN IF NOT EXISTS "agreedPrivacy" INTEGER DEFAULT 0`,
    `ALTER TABLE landing_inquiries ADD COLUMN IF NOT EXISTS "agreedMarketing" INTEGER DEFAULT 0`,
    `ALTER TABLE landing_inquiries ADD COLUMN IF NOT EXISTS "marketingChannels" TEXT`,
    `CREATE TABLE IF NOT EXISTS landing_events (
      id SERIAL PRIMARY KEY,
      icon TEXT NOT NULL DEFAULT '🎁',
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      active INTEGER DEFAULT 1 NOT NULL,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS landing_reviews (
      id SERIAL PRIMARY KEY,
      reviewer TEXT NOT NULL,
      rating INTEGER DEFAULT 5 NOT NULL,
      content TEXT NOT NULL,
      active INTEGER DEFAULT 1 NOT NULL,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS landing_page_stats (
      id SERIAL PRIMARY KEY,
      event TEXT NOT NULL,
      session_id TEXT,
      duration_sec INTEGER,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS gym_plus_products (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      price INTEGER NOT NULL,
      "originalPrice" INTEGER,
      category TEXT NOT NULL DEFAULT 'membership',
      "imageUrl" TEXT,
      "badgeText" TEXT,
      "isActive" INTEGER NOT NULL DEFAULT 1,
      "sortOrder" INTEGER NOT NULL DEFAULT 0,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `ALTER TABLE gym_plus_members ADD COLUMN IF NOT EXISTS "points" INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE gym_plus_products ADD COLUMN IF NOT EXISTS "pointPrice" INTEGER`,
    `ALTER TABLE gym_plus_events ADD COLUMN IF NOT EXISTS "pointAmount" INTEGER NOT NULL DEFAULT 0`,
    `CREATE TABLE IF NOT EXISTS gym_plus_point_claims (
      id SERIAL PRIMARY KEY,
      "gymPlusMemberId" INTEGER NOT NULL,
      "eventId" INTEGER NOT NULL,
      "eventTitle" TEXT NOT NULL,
      "pointAmount" INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS gym_plus_point_logs (
      id SERIAL PRIMARY KEY,
      "gymPlusMemberId" INTEGER NOT NULL,
      type TEXT NOT NULL,
      amount INTEGER NOT NULL,
      "balanceAfter" INTEGER NOT NULL,
      reason TEXT,
      "relatedId" INTEGER,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    // 기본 영상 카테고리 시드. "기구운동"은 관리자가 이미 만들어둔 "자이언트짐 기구 운동"과
    // 이름만 다른 중복이었으므로(정확 일치 검사라 못 잡음), 여기서 만들었고 비어 있는
    // 경우에만 안전하게 정리한다. 스트레칭·폼롤러는 앞쪽에서 바로 보이도록 순서를 당긴다.
    `DELETE FROM gym_plus_video_categories
     WHERE name = '기구운동'
       AND NOT EXISTS (SELECT 1 FROM gym_plus_videos WHERE "categoryId" = gym_plus_video_categories.id)`,
    `INSERT INTO gym_plus_video_categories (name, "sortOrder")
     SELECT '스트레칭', 1 WHERE NOT EXISTS (SELECT 1 FROM gym_plus_video_categories WHERE name = '스트레칭')`,
    `INSERT INTO gym_plus_video_categories (name, "sortOrder")
     SELECT '폼롤러', 2 WHERE NOT EXISTS (SELECT 1 FROM gym_plus_video_categories WHERE name = '폼롤러')`,
    `UPDATE gym_plus_video_categories SET "sortOrder" = 1 WHERE name = '스트레칭' AND "sortOrder" > 5`,
    `UPDATE gym_plus_video_categories SET "sortOrder" = 2 WHERE name = '폼롤러' AND "sortOrder" > 5`,
    `CREATE TABLE IF NOT EXISTS gym_plus_purchase_requests (
      id SERIAL PRIMARY KEY,
      "gymPlusMemberId" INTEGER NOT NULL,
      "productId" INTEGER NOT NULL,
      "productName" TEXT NOT NULL,
      price INTEGER NOT NULL,
      "paymentMethod" TEXT NOT NULL,
      "pointsUsed" INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      note TEXT,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS gym_plus_point_extension_requests (
      id SERIAL PRIMARY KEY,
      "gymPlusMemberId" INTEGER NOT NULL,
      "requestedDays" INTEGER NOT NULL,
      "pointsUsed" INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS gym_plus_point_charge_requests (
      id SERIAL PRIMARY KEY,
      "gymPlusMemberId" INTEGER NOT NULL,
      "requestedAmount" INTEGER NOT NULL,
      "paymentMethod" TEXT NOT NULL,
      note TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS gym_plus_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      "updatedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `INSERT INTO gym_plus_settings (key, value) VALUES ('checkin_point_amount', '100') ON CONFLICT (key) DO NOTHING`,
    `CREATE TABLE IF NOT EXISTS point_transactions (
      id SERIAL PRIMARY KEY,
      "memberId" INTEGER NOT NULL,
      type TEXT NOT NULL,
      amount INTEGER NOT NULL,
      description TEXT,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS push_subscriptions (
      id SERIAL PRIMARY KEY,
      "gymPlusMemberId" INTEGER NOT NULL,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS gym_plus_diet_foods (
      id SERIAL PRIMARY KEY,
      category TEXT NOT NULL,
      name TEXT NOT NULL,
      amount TEXT NOT NULL,
      calories INTEGER NOT NULL,
      carbs INTEGER NOT NULL DEFAULT 0,
      protein INTEGER NOT NULL DEFAULT 0,
      fat INTEGER NOT NULL DEFAULT 0,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS gym_plus_daily_diets (
      id SERIAL PRIMARY KEY,
      "gymPlusMemberId" INTEGER NOT NULL,
      "planDate" TEXT NOT NULL,
      "activityLevel" TEXT NOT NULL DEFAULT '보통',
      "targetCalories" INTEGER NOT NULL,
      "includeFoods" TEXT NOT NULL DEFAULT '',
      "excludeFoods" TEXT NOT NULL DEFAULT '',
      "todayMeals" TEXT NOT NULL,
      "tomorrowMeals" TEXT NOT NULL,
      "completedMeals" TEXT NOT NULL DEFAULT '{}',
      "createdAt" TEXT NOT NULL DEFAULT now()::text,
      "updatedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS gym_plus_registration_requests (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      "membershipPeriod" TEXT NOT NULL,
      amount INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      memo TEXT NOT NULL DEFAULT '',
      "signatureData" TEXT NOT NULL DEFAULT '',
      "agreedMarketing" INTEGER NOT NULL DEFAULT 0,
      "contractDate" TEXT NOT NULL DEFAULT '',
      "createdAt" TEXT NOT NULL DEFAULT now()::text,
      "updatedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `ALTER TABLE gym_plus_registration_requests ADD COLUMN IF NOT EXISTS "signatureData" TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE gym_plus_registration_requests ADD COLUMN IF NOT EXISTS "agreedMarketing" INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE gym_plus_registration_requests ADD COLUMN IF NOT EXISTS "contractDate" TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE gym_plus_registration_requests ADD COLUMN IF NOT EXISTS "membersId" INTEGER`,
    `ALTER TABLE gym_plus_registration_requests ADD COLUMN IF NOT EXISTS "gymPlusMemberId" INTEGER`,
    // ─── 미션 시스템 (12주 다이어트페이백) ───────────────────────────────────────
    `ALTER TABLE gym_plus_members ADD COLUMN IF NOT EXISTS "programName" TEXT`,
    `ALTER TABLE gym_plus_members ADD COLUMN IF NOT EXISTS "programStartDate" TEXT`,
    `CREATE TABLE IF NOT EXISTS gym_plus_weight_logs (
      id SERIAL PRIMARY KEY,
      "gymPlusMemberId" INTEGER NOT NULL,
      weight NUMERIC(5,1) NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      "loggedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE TABLE IF NOT EXISTS gym_plus_mission_rewards (
      id SERIAL PRIMARY KEY,
      "gymPlusMemberId" INTEGER NOT NULL,
      "programName" TEXT NOT NULL,
      "periodKey" TEXT NOT NULL,
      "rewardMonths" INTEGER NOT NULL DEFAULT 1,
      "awardedAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    // 동시 요청으로 같은 회차 보상이 두 번 지급되는 것을 DB 레벨에서 차단
    `CREATE UNIQUE INDEX IF NOT EXISTS gym_plus_mission_rewards_period_uniq
       ON gym_plus_mission_rewards ("gymPlusMemberId", "programName", "periodKey")`,
    // ─── 다이어트페이백 수업 세션 ─────────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS gym_plus_diet_sessions (
      id SERIAL PRIMARY KEY,
      "gymPlusMemberId" INTEGER NOT NULL,
      "sessionDate" TEXT NOT NULL,
      "checkinTime" TEXT NOT NULL,
      "checkoutTime" TEXT,
      participated INTEGER NOT NULL DEFAULT 0,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    // ─── 12주 주차별 미션 제출 ─────────────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS gym_plus_mission_submissions (
      id SERIAL PRIMARY KEY,
      "gymPlusMemberId" INTEGER NOT NULL,
      "weekNumber" INTEGER NOT NULL,
      "missionType" TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      note TEXT,
      "submittedAt" TEXT NOT NULL,
      "reviewedAt" TEXT,
      "reviewedBy" INTEGER
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS gym_plus_mission_submissions_uniq
       ON gym_plus_mission_submissions ("gymPlusMemberId", "weekNumber")`,
    `ALTER TABLE gym_plus_mission_submissions ADD COLUMN IF NOT EXISTS "periodKey" TEXT`,
    `ALTER TABLE gym_plus_mission_submissions ALTER COLUMN "weekNumber" DROP NOT NULL`,
    `ALTER TABLE gym_plus_diet_sessions ADD COLUMN IF NOT EXISTS "workoutType" TEXT NOT NULL DEFAULT 'video'`,
    `CREATE UNIQUE INDEX IF NOT EXISTS gym_plus_mission_submissions_period_uniq
       ON gym_plus_mission_submissions ("gymPlusMemberId", "periodKey")
       WHERE "periodKey" IS NOT NULL`,
    // ─── 회원권 정지/해지/양도 신청 ────────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS gym_plus_membership_requests (
      id SERIAL PRIMARY KEY,
      "gymPlusMemberId" INTEGER NOT NULL,
      type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      "pauseStartDate" TEXT,
      "pauseEndDate" TEXT,
      "pauseDays" INTEGER,
      "transfereeName" TEXT,
      "transfereePhone" TEXT,
      "isFamilyTransfer" INTEGER DEFAULT 0,
      "cancelReason" TEXT,
      "estimatedRefund" INTEGER,
      note TEXT,
      "adminNote" TEXT,
      "createdAt" TEXT NOT NULL DEFAULT now()::text,
      "processedAt" TEXT
    )`,
    `ALTER TABLE gym_plus_members ADD COLUMN IF NOT EXISTS "membershipPeriodMonths" INTEGER`,
    // 푸시 알림 중복 방지 로그
    `CREATE TABLE IF NOT EXISTS push_notification_log (
      id SERIAL PRIMARY KEY,
      "gymPlusMemberId" INTEGER NOT NULL,
      type TEXT NOT NULL,
      "sentAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS push_notification_log_daily_uniq
       ON push_notification_log ("gymPlusMemberId", type, LEFT("sentAt", 10))`,
    // 상담 키오스크 접수 테이블
    `CREATE TABLE IF NOT EXISTS kiosk_consult_requests (
      id SERIAL PRIMARY KEY,
      "consultType" TEXT NOT NULL,
      name TEXT,
      phone TEXT NOT NULL,
      purpose TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      "staffNote" TEXT,
      "createdAt" TEXT NOT NULL DEFAULT now()::text,
      "processedAt" TEXT
    )`,
    // 직원 호출 로그
    `CREATE TABLE IF NOT EXISTS staff_call_log (
      id SERIAL PRIMARY KEY,
      message TEXT NOT NULL DEFAULT '직원 호출',
      status TEXT NOT NULL DEFAULT 'pending',
      "createdAt" TEXT NOT NULL DEFAULT now()::text,
      "acknowledgedAt" TEXT
    )`,
    `ALTER TABLE kiosk_consult_requests ADD COLUMN IF NOT EXISTS "branchNo" INTEGER`,
    // 상담 키오스크 이벤트 등록 신청 (결제는 데스크에서 직원이 처리)
    `CREATE TABLE IF NOT EXISTS kiosk_registration_requests (
      id SERIAL PRIMARY KEY,
      "branchNo" INTEGER,
      "eventId" TEXT NOT NULL,
      "eventTitle" TEXT NOT NULL,
      product TEXT NOT NULL,
      period TEXT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `ALTER TABLE staff_call_log ADD COLUMN IF NOT EXISTS "branchNo" INTEGER`,
    // 직원 푸시 구독 (어드민/트레이너용)
    `CREATE TABLE IF NOT EXISTS staff_push_subscriptions (
      id SERIAL PRIMARY KEY,
      "userId" INTEGER NOT NULL,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      "createdAt" TEXT NOT NULL DEFAULT now()::text
    )`,
    `ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS "notifBefore" TEXT NOT NULL DEFAULT '3h'`,
    // 회원이 직접 알림 시간을 고른 시각. NULL이면 아직 기본값을 쓰는 중이라는 뜻이라,
    // 아래 기본값 변경 마이그레이션이 회원의 선택을 덮어쓰지 않는다.
    `ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS "prefsSetAt" TEXT`,
    `ALTER TABLE push_subscriptions ALTER COLUMN "notifBefore" SET DEFAULT '3h'`,
    `UPDATE push_subscriptions SET "notifBefore" = '3h'
       WHERE "prefsSetAt" IS NULL AND "notifBefore" = '1d,3h,1h'`,
  ];
  for (const stmt of alterStatements) {
    try {
      await pool.query(stmt);
    } catch (e) {
      // 개별 마이그레이션(주로 방어적 ALTER) 실패가 전체 초기화를 막지 않도록 로깅 후 계속 진행
      console.error("⚠️ 마이그레이션 문 실패 (계속 진행):", (e as Error).message, "\n  SQL:", stmt.slice(0, 120));
    }
  }

  console.log("✅ 테이블 준비 완료");

  // 관리자 계정 생성 (없으면 초기 씨드)
  const existingAdmin = await db.select({ id: users.id }).from(users).where(eq(users.username, "admin")).limit(1);
  if (!existingAdmin[0]) {
    console.log("🌱 초기 데이터 생성 중...");

    const adminPw = bcrypt.hashSync("admin123", 10);
    await db.insert(users).values({ username: "admin", password: adminPw, role: "admin" });
    console.log("✅ 관리자: admin / admin123");

    const trainerPw = bcrypt.hashSync("trainer123", 10);
    const [trainerUser] = await db.insert(users).values({ username: "trainer1", password: trainerPw, role: "trainer" }).returning();
    const [trainerRow] = await db.insert(trainers).values({ userId: trainerUser.id, trainerName: "김트레이너", phone: "010-1234-5678", email: "trainer1@example.com" }).returning();
    await db.insert(trainerSettings).values({ trainerId: trainerRow.id, settlementRate: 60 });
    console.log("✅ 트레이너: trainer1 / trainer123");
  } else {
    console.log("ℹ️  기존 데이터 유지");
  }

  // 고정 트레이너 계정 복구 (없으면 생성)
  const fixedTrainers = [
    { username: "trainer1", trainerName: "이준산", settlementRate: 60 },
    { username: "trainer2", trainerName: "최성길", settlementRate: 50 },
    { username: "trainer3", trainerName: "김현석", settlementRate: 50 },
    { username: "trainer4", trainerName: "김나연", settlementRate: 50 },
  ];
  for (const t of fixedTrainers) {
    const existingUser = await db.select({ id: users.id }).from(users).where(eq(users.username, t.username)).limit(1);
    if (!existingUser[0]) {
      const pw = bcrypt.hashSync("123123", 10);
      const [u] = await db.insert(users).values({ username: t.username, password: pw, role: "trainer" }).returning();
      const [tr] = await db.insert(trainers).values({ userId: u.id, trainerName: t.trainerName }).returning();
      await db.insert(trainerSettings).values({ trainerId: tr.id, settlementRate: t.settlementRate });
      console.log(`✅ 트레이너 복구: ${t.trainerName} (${t.username} / 123123)`);
    }
  }

  // 구글시트 URL 고정 설정 (없으면 자동 생성, 있으면 URL만 갱신)
  const FIXED_SHEET_URL = "https://docs.google.com/spreadsheets/d/1jZbMrBQM_vr2PpvxyprpH1qQlfp_w2hQwdortv65C5w/edit?usp=drivesdk";
  const existingConfig = await db.select({ id: sheetSyncConfig.id }).from(sheetSyncConfig).limit(1);
  if (!existingConfig[0]) {
    await db.insert(sheetSyncConfig).values({
      sheetUrl: FIXED_SHEET_URL,
      columnOffset: 1,
      lastSyncedCount: 0,
      mappingJson: "{}",
      enabled: 1,
    });
    console.log("✅ 구글시트 URL 고정 설정 완료");
  } else {
    await db.update(sheetSyncConfig).set({ sheetUrl: FIXED_SHEET_URL });
    console.log("✅ 구글시트 URL 갱신 완료");
  }

  // 포인트 시스템 2026-08 이전 데이터 정리 (1회성 마이그레이션)
  const pointCutoff = "2026-08-01";
  const oldLogs = await pool.query(
    `SELECT COUNT(*) as cnt FROM gym_plus_point_logs WHERE "createdAt" < $1`, [pointCutoff]
  );
  if (parseInt(oldLogs.rows[0]?.cnt || "0") > 0) {
    console.log(`🧹 포인트 정리: ${pointCutoff} 이전 데이터 삭제 시작...`);
    await pool.query(`DELETE FROM gym_plus_point_logs WHERE "createdAt" < $1`, [pointCutoff]);
    await pool.query(`DELETE FROM gym_plus_point_claims WHERE "createdAt" < $1`, [pointCutoff]);
    await pool.query(`DELETE FROM gym_plus_point_charge_requests WHERE "createdAt" < $1`, [pointCutoff]);
    await pool.query(`DELETE FROM gym_plus_point_extension_requests WHERE "createdAt" < $1`, [pointCutoff]);
    // 잔액 재계산: 가장 최근 로그의 balanceAfter 사용 (amount 부호 무관)
    await pool.query(`
      UPDATE gym_plus_members SET points = COALESCE((
        SELECT "balanceAfter" FROM gym_plus_point_logs
        WHERE "gymPlusMemberId" = gym_plus_members.id
        ORDER BY "createdAt" DESC LIMIT 1
      ), gym_plus_members.points)
    `);
    console.log("✅ 포인트 정리 완료: 2026-08 이전 기록 삭제 & 잔액 재계산");
  }

  console.log("✨ DB 초기화 완료!");
}

// 서버 시작
async function start() {
  // 헬스체크 통과를 위해 먼저 리슨 시작
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`🚀 Server running on http://0.0.0.0:${PORT}`);
  });

  try {
    await initDatabase();
  } catch (e) {
    console.error("DB 초기화 오류 (서버는 계속 실행):", e);
  }

  // 통합관리 회원 → 짐플러스 계정 자동 생성 (서버 시작 시 1회 + 매일 영업 종료 23:00 KST)
  async function autoSyncGymPlus() {
    try {
      const r = await syncMembersToGymPlus();
      const parts = [];
      if (r.created > 0) parts.push(`${r.created}명 계정 생성`);
      if (r.refreshed > 0) parts.push(`${r.refreshed}명 만료일 갱신`);
      console.log(`📱 짐플러스 자동 동기화: ${parts.length ? parts.join(", ") : "변경 없음"}`);
    } catch (e) {
      console.error("짐플러스 자동 동기화 오류:", e);
    }
  }
  // 서버 시작 시 1회
  autoSyncGymPlus();

  // 매일 23:00 KST (영업 종료 시) 일일 등록자 동기화
  function scheduleDailySync() {
    const now = Date.now();
    const kstNow = new Date(now + 9 * 60 * 60 * 1000);
    const kstToday23 = new Date(
      Date.UTC(kstNow.getUTCFullYear(), kstNow.getUTCMonth(), kstNow.getUTCDate(), 14, 0, 0) // UTC 14:00 = KST 23:00
    );
    let msUntil = kstToday23.getTime() - now;
    if (msUntil <= 0) msUntil += 24 * 60 * 60 * 1000; // 이미 지났으면 내일
    console.log(`📅 짐플러스 일일 동기화 예약: ${Math.round(msUntil / 60000)}분 후 (매일 23:00 KST)`);
    setTimeout(() => {
      autoSyncGymPlus();
      setInterval(autoSyncGymPlus, 24 * 60 * 60 * 1000);
    }, msUntil);
  }
  scheduleDailySync();

  // 수업 알림 푸시 (30분마다)
  const VAPID_PUBLIC = process.env.VAPID_PUBLIC_KEY || "BK0ZTd_UQHIaELB4FB0JphGm4UWlwIAwsfOdF3DNnAn_DGQNfwVm3I2HMi2VQxuHHUZhCwup7h1frg8Ue2XKMl8";
  const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY || "P6P5QkLgcevRCu79kmk4AhUIlaxvrqKosPHB5NCkHv4";
  webpush.setVapidDetails("mailto:admin@ziantgym.com", VAPID_PUBLIC, VAPID_PRIVATE);

  async function sendSchedulePushNotifications() {
    try {
      const kstNow = new Date(Date.now() + 9 * 60 * 60 * 1000);
      const kstToday = kstNow.toISOString().slice(0, 10);

      // 1일전/3시간전/1시간전 수업 대상 조회 (per-user 설정 포함)
      const res = await pool.query(`
        SELECT DISTINCT
          ps.endpoint, ps.p256dh, ps.auth,
          COALESCE(ps."notifBefore", '3h') AS "notifBefore",
          s."scheduledDate", s."scheduledTime",
          t."trainerName",
          gm.name AS member_name
        FROM schedules s
        JOIN members m ON m.id = s."memberId"
        JOIN gym_plus_members gm ON gm.phone = m.phone
        JOIN push_subscriptions ps ON ps."gymPlusMemberId" = gm.id
        JOIN trainers t ON t.id = s."trainerId"
        WHERE s.status = 'pending'
          AND s."scheduledDate" >= $1
          AND s."scheduledTime" IS NOT NULL
      `, [kstToday]);

      const toSend: { endpoint: string; p256dh: string; auth: string; title: string; body: string }[] = [];

      for (const row of res.rows) {
        // classMs는 +09:00으로 파싱한 실제 UTC 시각이므로 Date.now()와 비교해야 한다.
        // kstNow(=now+9h)와 비교하면 540분 어긋나 알림이 엉뚱한 시각에 나간다.
        const classMs = new Date(`${row.scheduledDate}T${row.scheduledTime}:00+09:00`).getTime();
        const diffMin = Math.round((classMs - Date.now()) / 60000);
        const prefs: string[] = (row.notifBefore as string).split(",").map((s: string) => s.trim());

        let body: string | null = null;
        if (prefs.includes("1d") && diffMin >= 1425 && diffMin <= 1455) {
          body = `내일 ${row.scheduledTime.slice(0, 5)} ${row.trainerName} 트레이너 PT가 있어요 💪`;
        } else if (prefs.includes("3h") && diffMin >= 165 && diffMin <= 195) {
          body = `오늘 ${row.scheduledTime.slice(0, 5)} PT 3시간 전이에요! ⏰`;
        } else if (prefs.includes("1h") && diffMin >= 45 && diffMin <= 75) {
          body = `오늘 ${row.scheduledTime.slice(0, 5)} PT 1시간 전이에요! 🏋️`;
        }

        if (body) {
          toSend.push({ endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth, title: "ZIANTGYM+ 수업 알림", body });
        }
      }

      for (const s of toSend) {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            JSON.stringify({ title: s.title, body: s.body, url: "/gym-plus" })
          );
        } catch (e: any) {
          if (e?.statusCode === 410) {
            await pool.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [s.endpoint]).catch(() => {});
          }
        }
      }

      if (toSend.length > 0) console.log(`🔔 수업 알림 푸시 발송: ${toSend.length}건`);
    } catch (e) {
      console.error("수업 알림 푸시 오류:", e);
    }
  }

  sendSchedulePushNotifications();
  setInterval(sendSchedulePushNotifications, 30 * 60 * 1000);

  // 만료 임박 재등록 안내 푸시 (매일 10시 KST)
  async function sendExpiringMembershipPush() {
    try {
      const kstNow = new Date(Date.now() + 9 * 60 * 60 * 1000);
      const kstToday = kstNow.toISOString().slice(0, 10);

      // D-30, D-14, D-7에 해당하는 만료일 계산
      const targets = [30, 14, 7].map((d) => {
        const t = new Date(kstNow.getTime() + d * 24 * 60 * 60 * 1000);
        return { days: d, date: t.toISOString().slice(0, 10) };
      });

      for (const { days, date } of targets) {
        const notifType = `expiring_d${days}`;

        // 해당 만료일 회원 중 푸시 구독이 있고 오늘 아직 발송 안 된 회원 조회
        // 이미 재등록 신청(pending/approved)이 있는 회원은 제외
        const res = await pool.query(`
          SELECT DISTINCT
            gm.id AS "gymPlusMemberId",
            gm.name,
            ps.endpoint, ps.p256dh, ps.auth
          FROM members m
          JOIN gym_plus_members gm ON gm.phone = m.phone
          JOIN push_subscriptions ps ON ps."gymPlusMemberId" = gm.id
          WHERE m."membershipEnd" = $1
            AND (m."membershipStatus" IS NULL OR m."membershipStatus" != 'paused')
            AND NOT EXISTS (
              SELECT 1 FROM gym_plus_membership_renewals r
              WHERE r."gymPlusMemberId" = gm.id
                AND r.status IN ('pending', 'approved')
            )
            AND NOT EXISTS (
              SELECT 1 FROM push_notification_log pnl
              WHERE pnl."gymPlusMemberId" = gm.id
                AND pnl.type = $2
                AND LEFT(pnl."sentAt", 10) = $3
            )
        `, [date, notifType, kstToday]);

        for (const row of res.rows) {
          const body = days === 7
            ? `회원권이 ${days}일 후 만료됩니다. 지금 재등록하시면 혜택이 있어요 💪`
            : `회원권이 ${days}일 후 만료됩니다. 공백 없이 계속 이용해 보세요!`;

          try {
            await webpush.sendNotification(
              { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
              JSON.stringify({ title: "ZIANTGYM+ 재등록 안내", body, url: "/gym-plus/profile" })
            );
            // 발송 성공 기록 (중복 방지)
            await pool.query(
              `INSERT INTO push_notification_log ("gymPlusMemberId", type, "sentAt")
               VALUES ($1, $2, $3)
               ON CONFLICT DO NOTHING`,
              [row.gymPlusMemberId, notifType, kstNow.toISOString()]
            );
          } catch (e: any) {
            if (e?.statusCode === 410) {
              await pool.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [row.endpoint]).catch(() => {});
            }
          }
        }

        if (res.rows.length > 0) console.log(`🔔 만료 임박 푸시 (D-${days}): ${res.rows.length}건`);
      }
    } catch (e) {
      console.error("만료 임박 푸시 오류:", e);
    }
  }

  // 매일 10시 KST에 실행 (서버 시작 후 다음 10시까지 대기)
  function scheduleDailyAt10KST(fn: () => Promise<void>) {
    const kstNow = new Date(Date.now() + 9 * 60 * 60 * 1000);
    const next10 = new Date(kstNow);
    next10.setHours(10, 0, 0, 0);
    if (kstNow >= next10) next10.setDate(next10.getDate() + 1);
    const msUntil = next10.getTime() - kstNow.getTime();
    setTimeout(() => {
      fn();
      setInterval(fn, 24 * 60 * 60 * 1000);
    }, msUntil);
  }
  scheduleDailyAt10KST(sendExpiringMembershipPush);
}

start().catch(console.error);
