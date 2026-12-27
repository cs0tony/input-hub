// 设计 token：近黑底、青蓝强调色、扁平无阴影、大圆角。
// defineVars 默认值为暗色主题；lightTheme 通过 createTheme 覆盖。
// 不定义任何字体 —— 全部使用系统默认字体。
import * as stylex from "@stylexjs/stylex";

export const vars = stylex.defineVars({
  colorBg: "#0a0a0c",
  colorBgPanel: "#151518",
  colorBgRaised: "#1d1d21",
  colorBgHover: "#26262c",
  colorFg: "#f0f2f5",
  colorFgDim: "#8b929c",
  colorFgFaint: "#5a606a",
  colorAccent: "#00b4fc",
  colorAccentHover: "#35c4ff",
  colorAccentActive: "#009bcc",
  colorAccentFg: "#04222d",
  /** 强调色 40% 半透明版：贴图热区选中态底色等需透出底图的场景（浅色底图上 25% 几乎不可辨） */
  colorAccentSoft: "rgba(0, 180, 252, 0.4)",
  colorDanger: "#e0483e",
  /** 危险按钮默认底的半透明红：红字在淡红底上仍可读，悬停切实色红（见 Button.tsx） */
  colorDangerSoft: "rgba(224, 72, 62, 0.16)",
  colorWarning: "#e8b339",
  colorBorder: "#232329",
  colorBorderStrong: "#343943",
  colorKeyBg: "#17171c",
  /** 胶囊分段组内部分割线：比凸起底色更深一档（暗色 #1d1d21 → #121216） */
  colorSegDivider: "#121216",
  /** 开关关闭态轨道底色：比 colorBgHover 亮一档，避免暗色下和面板底融在一起 */
  colorSwitchTrack: "#3a4048",
  /** 开关关闭态小球：亮灰，暗色下清晰可辨（开启态固定白色，见 Switch.tsx） */
  colorSwitchThumb: "#c2c8d0",
  colorWinBtnHover: "rgba(255, 255, 255, 0.07)",
  radiusSm: "8px",
  radiusMd: "12px",
  radiusLg: "16px",
  radiusPill: "999px",
  /** 按下瞬间的 2px 内描边（暗色=白；亮色主题覆盖为深色） */
  pressRing: "inset 0 0 0 2px #ffffff",
});

export const lightTheme = stylex.createTheme(vars, {
  colorBg: "#f2f3f5",
  colorBgPanel: "#ffffff",
  colorBgRaised: "#f5f6f8",
  colorBgHover: "#e6e8ec",
  colorFg: "#17191d",
  colorFgDim: "#5b626c",
  colorFgFaint: "#9aa1ab",
  colorAccent: "#0091d2",
  colorAccentHover: "#007fb8",
  colorAccentActive: "#0072a6",
  colorAccentFg: "#ffffff",
  colorAccentSoft: "rgba(0, 145, 210, 0.4)",
  colorDanger: "#d0352c",
  colorDangerSoft: "rgba(208, 53, 44, 0.12)",
  colorWarning: "#b07d10",
  colorBorder: "#e3e5e9",
  colorBorderStrong: "#bfc4cc",
  colorKeyBg: "#ffffff",
  colorSegDivider: "#dde0e5",
  colorSwitchTrack: "#e6e8ec",
  colorSwitchThumb: "#5b626c",
  colorWinBtnHover: "rgba(0, 0, 0, 0.06)",
  pressRing: "inset 0 0 0 2px #17191d",
});
