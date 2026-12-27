// 面板通用样式与小组件（扁平、大圆角、无边框阴影）
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { vars } from "../../theme/tokens.stylex";

export const panelStyles = stylex.create({
  // tab 页根容器共用样式。滚动约定：范围外面板（如 AppSettingsPanel）仍靠 flexGrow+
  // overflowY 自行滚动；其余 tab 已在外层包 <ScrollArea>（Radix 悬浮滚动条）接管滚动——
  // ScrollArea Viewport 内部的 display:table 包装层不是 flex 容器、高度由内容撑开，
  // 这里的 flexGrow/overflowY 随之变成无副作用的死属性，保留不动（本样式勿改结构）
  page: {
    flexGrow: 1,
    overflowY: "auto",
    // 各 tab 页最外层 padding 统一为四边 16（与 ProfileManager/键盘设置/宏面板一致）
    padding: 16,
    display: "flex",
    flexDirection: "column",
    gap: 16,
  },
  row: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    flexWrap: "wrap",
  },
  column: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  rowBetween: {
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 24,
  },
  label: { fontSize: 13, color: vars.colorFgDim, flexShrink: 0 },
  value: { fontSize: 13, color: vars.colorFg, fontWeight: 600 },
  hint: { fontSize: 12, color: vars.colorFgDim, lineHeight: 1.6 },
  busy: { fontSize: 12, color: vars.colorAccent },
  card: {
    backgroundColor: vars.colorBgPanel,
    borderRadius: vars.radiusLg,
    padding: "18px 22px",
    display: "flex",
    flexDirection: "column",
    gap: 14,
  },
  divider: { height: 1, backgroundColor: vars.colorBorder, borderWidth: 0, margin: 0 },
});

export function Row({ children, style }: { children: ReactNode; style?: stylex.StyleXStyles }) {
  return <div {...stylex.props(panelStyles.row, style)}>{children}</div>;
}

export function Hint({ children }: { children: ReactNode }) {
  return <span {...stylex.props(panelStyles.hint)}>{children}</span>;
}

export function Busy({ children }: { children: ReactNode }) {
  return <span {...stylex.props(panelStyles.busy)}>{children}</span>;
}
