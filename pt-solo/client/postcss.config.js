import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";

// 휴대폰 크롬 "데스크톱 사이트" 모드에서는 index.html이 화면을 확대(zoom)하는데,
// 확대 시 vh 단위도 같이 커지므로 --vz(확대 배율)로 나눠 원래 높이를 유지한다.
const VH = /(-?\d*\.?\d+)(dvh|svh|lvh|vh)\b/g;
const vhZoomFix = () => ({
  postcssPlugin: "vh-zoom-fix",
  Declaration(decl) {
    if (!/\d(dvh|svh|lvh|vh)\b/.test(decl.value) || decl.value.includes("--vz")) return;
    decl.value = decl.value.replace(VH, "calc($1$2 / var(--vz, 1))");
  },
});
vhZoomFix.postcss = true;

export default {
  plugins: [tailwindcss, autoprefixer, vhZoomFix],
};
