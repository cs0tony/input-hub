import * as stylex from "@stylexjs/stylex";
import { Minus, Square, X } from "lucide-react";
import { uiClose, uiMinimize, uiToggleMaximize } from "../../api/app";
import { useAppStore } from "../../store/appStore";
import NavBar from "./NavBar";
import { vars } from "../../theme/tokens.stylex";

// 窗口顶部分区：
// - macOS：只有一条空白标题栏带（原生红绿灯所在行），承担拖拽 / 双击最大化；
//   导航内容在独立的 NavBar 中，不可拖拽。
// - Windows/Linux：Win11 三大键必须贴窗口顶边，保留单条复合栏。
//
// 拖拽与双击最大化统一交给 data-tauri-drag-region 的原生注入处理。
// 不要再叠加 JS 的 onMouseDown/onDoubleClick —— 会和原生处理各触发一次，
// 表现为双击最大化后立刻还原。
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

const styles = stylex.create({
  stripMac: {
    height: 32,
    flexShrink: 0,
  },
  winBtn: {
    color: vars.colorFgDim,
    width: 46,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    ":hover": { backgroundColor: vars.colorWinBtnHover, color: vars.colorFg },
  },
  winBtnClose: {
    ":hover": { backgroundColor: "#c42b1c", color: "#ffffff" },
  },
});

function WinControls() {
  return (
    <>
      <button {...stylex.props(styles.winBtn)} onClick={() => void uiMinimize()} title="最小化">
        <Minus size={15} strokeWidth={1.5} />
      </button>
      <button {...stylex.props(styles.winBtn)} onClick={() => void uiToggleMaximize()} title="最大化">
        <Square size={12} strokeWidth={1.5} />
      </button>
      <button
        {...stylex.props(styles.winBtn, styles.winBtnClose)}
        onClick={() => void uiClose()}
        title="关闭"
      >
        <X size={16} strokeWidth={1.5} />
      </button>
    </>
  );
}

export default function TitleBar() {
  const session = useAppStore((s) => s.session);
  const tab = useAppStore((s) => s.tab);
  // 设备详情页（灯光/改键/磁轴/设备）：顶部只留 title 栏
  const inDetail =
    !!session && ["light", "keymap", "macros", "trigger", "device"].includes(tab);

  if (IS_MAC) {
    return (
      <div {...stylex.props(styles.stripMac)} data-tauri-drag-region />
    );
  }
  return <NavBar dragRegion minimal={inDetail} trailing={<WinControls />} />;
}
