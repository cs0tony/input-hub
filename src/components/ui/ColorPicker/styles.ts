// ColorPicker 套件共享样式。几何与渐变视觉 100% 复刻 Vuelor（@vuelor/picker）：
// 卡片 240px 宽 / 13px 圆角 / 16px 内边距 / 三层软阴影；手柄为 16px 白色圆环（4px 白边）。
// 卡片底、文字、描边走项目 token（跟随明暗主题）；取色渐变与阴影为固定值（两主题下均成立）。
import * as stylex from "@stylexjs/stylex";
import { vars } from "../../../theme/tokens.stylex";

/** Vuelor 取色卡片（ColorPickerRoot 使用） */
export const card = stylex.create({
  base: {
    width: 240,
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "column",
    alignItems: "stretch",
    gap: 8,
    padding: 16,
    borderRadius: 13,
    backgroundColor: vars.colorBgPanel,
    color: vars.colorFg,
    boxShadow:
      "0 2px 5px rgba(0, 0, 0, 0.26), 0 10px 16px rgba(0, 0, 0, 0.2), 0 0 .5px rgba(0, 0, 0, 0.2)",
  },
});

/** 手柄：16px 白色圆环、4px 白边、填充由组件按当前通道色内联指定（canvas 与滑条共用） */
export const thumb = stylex.create({
  base: {
    display: "block",
    width: 16,
    height: 16,
    padding: 0,
    borderRadius: "9999rem",
    borderWidth: 4,
    borderStyle: "solid",
    borderColor: "#ffffff",
    cursor: "grab",
    boxShadow:
      "0 0 .5px rgba(0, 0, 0, 0.18), 0 3px 8px rgba(0, 0, 0, 0.1), 0 1px 3px rgba(0, 0, 0, 0.1)",
    outline: "none",
    ":disabled": { opacity: 0.45, cursor: "default" },
  },
});

/** 通道滑条外壳：Radix Slider root（横向） */
export const sliderRoot = stylex.create({
  base: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    width: "100%",
    height: 20,
    flexShrink: 1,
    touchAction: "none",
  },
});

/** 通道滑条轨道：16px 高全圆 pill + 1px 内描边（渐变背景由组件内联指定） */
export const sliderTrack = stylex.create({
  base: {
    position: "relative",
    flexGrow: 1,
    height: 16,
    borderRadius: "9999rem",
    boxShadow: "inset 0 0 0 1px rgba(0, 0, 0, 0.1)",
  },
});
