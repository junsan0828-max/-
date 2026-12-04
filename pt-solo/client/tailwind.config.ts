import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    // 화면 폭과 기기 실제 폭이 모두 넓을 때만 PC 레이아웃 (폰의 "데스크톱 사이트" 모드 방지)
    screens: {
      sm: { raw: "(min-width: 640px) and (min-device-width: 640px)" },
      md: { raw: "(min-width: 768px) and (min-device-width: 768px)" },
      lg: { raw: "(min-width: 1024px) and (min-device-width: 768px)" },
      xl: { raw: "(min-width: 1280px) and (min-device-width: 768px)" },
      "2xl": { raw: "(min-width: 1536px) and (min-device-width: 768px)" },
    },
    extend: {
      fontFamily: {
        // Noto Sans KR을 먼저 쓰되, 폰트 로딩 실패/오프라인 시를 대비해
        // 시스템 폰트 스택을 fallback으로 유지한다.
        // (이게 빠져 있으면 iOS에서 generic sans-serif로 떨어져 글자 폭이 크게 달라진다)
        sans: [
          "'Noto Sans KR'",
          "-apple-system",
          "BlinkMacSystemFont",
          "'Apple SD Gothic Neo'",
          "'Malgun Gothic'",
          "system-ui",
          "sans-serif",
        ],
      },
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
    },
  },
  plugins: [],
};

export default config;
