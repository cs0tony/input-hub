import * as stylex from "@stylexjs/stylex";
import i18n from "../i18n";
import { lightTheme } from "./tokens.stylex";

export type ThemeMode = "dark" | "light" | "system";

/** 上次打到 <html> 上的 StyleX 类名 token：createTheme 的 className 是带空格的
    多个类名，DOMTokenList 收到含空格的整串会抛 InvalidCharacterError，
    必须按空白拆开逐个 add/remove，所以这里记录的是拆分后的数组 */
let lastThemeTokens: string[] = [];
/** system 模式下挂在 matchMedia change 上的监听；切到其他模式时移除，避免重复注册 */
let systemListener: ((event: MediaQueryListEvent) => void) | null = null;
/** 缓存 MediaQueryList 实例：removeEventListener 必须作用在注册时的同一个对象上 */
let darkQuery: MediaQueryList | null = null;

function getDarkQuery(): MediaQueryList {
  darkQuery ??= window.matchMedia("(prefers-color-scheme: dark)");
  return darkQuery;
}

/** 把主题类应用到 <html>（createTheme 覆盖 CSS 变量，body 背景跟随 var(--colorBg)） */
export function applyTheme(theme: ThemeMode) {
  const effective =
    theme === "system"
      ? getDarkQuery().matches
        ? "dark"
        : "light"
      : theme;

  const el = document.documentElement;
  try {
    for (const token of lastThemeTokens) el.classList.remove(token);
    lastThemeTokens = [];
    if (effective === "light") {
      const cls = stylex.props(lightTheme).className ?? "";
      const tokens = cls.split(/\s+/).filter(Boolean);
      el.classList.add(...tokens);
      lastThemeTokens = tokens;
    }
  } catch {
    // 类名应用失败只影响亮色变量覆盖，不能阻断下面 data-theme/colorScheme 的设置
  }
  // data-theme 供手写 CSS（global.css 的滚动条等）区分主题——StyleX 变量名会被哈希，手写 CSS 引用不到
  el.dataset.theme = effective;
  el.style.colorScheme = effective;

  // 「跟随系统」时监听系统主题变化并重新应用；非 system 模式移除监听
  if (theme === "system" && !systemListener) {
    systemListener = () => applyTheme("system");
    getDarkQuery().addEventListener("change", systemListener);
  } else if (theme !== "system" && systemListener) {
    getDarkQuery().removeEventListener("change", systemListener);
    systemListener = null;
  }
}

export async function applyLanguage(language: string) {
  if (i18n.language !== language) await i18n.changeLanguage(language);
  // 同步 <html lang>（朗读/输入法提示用）；整体布局保持 LTR（阿拉伯语只翻文案不镜像界面），故不设 dir="rtl"
  document.documentElement.lang = language;
}
