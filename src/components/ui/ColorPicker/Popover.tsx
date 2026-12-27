// ColorPickerPopover：34×28 色块触发按钮 + 弹出卡片（内部包 ColorPickerRoot）。
// 弹层经 Portal 挂到 body、按触发器的视口坐标 position:fixed 定位（见 AnchoredPopup）：
// 既不受 ScrollArea（overflow:hidden）裁切，靠近窗口边缘时也会自动翻转/平移。
// 交互沿用 BottomBar 下拉的既有模式：document mousedown 外点关闭；另支持 Esc 关闭；
// 关闭时若传了 onCommit 则补一次提交（保证未走 debounce 的页面也能拿到终值）。
import * as stylex from "@stylexjs/stylex";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { vars } from "../../../theme/tokens.stylex";
import { ColorPickerRoot, type ColorPickerRootProps } from "./context";
import { isAnchorVisible, placePopup, type Placement } from "./placement";

const styles = stylex.create({
  wrap: {
    display: "inline-flex",
    flexShrink: 0,
  },
  trigger: {
    width: 34,
    height: 28,
    padding: 0,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorBorder,
    borderRadius: vars.radiusSm,
    cursor: "pointer",
    ":hover": { borderColor: vars.colorBorderStrong },
    ":disabled": { opacity: 0.45, cursor: "default" },
  },
  // 坐标（left/top）由 AnchoredPopup 按触发器位置内联写入；主题变量打在 <html> 上，body 门户内照样继承
  popup: {
    position: "fixed",
    zIndex: 95, // 与 BottomBar 下拉同层（Dialog 遮罩 200 之下）
  },
});

interface AnchoredPopupProps {
  /** 触发按钮：弹层跟着它的视口坐标走 */
  anchorRef: RefObject<HTMLButtonElement>;
  /** 弹层根节点，供外点判定把弹层内容算作「内部」 */
  popupRef: RefObject<HTMLDivElement>;
  /** 触发器被完全滚出可视区：调用方据此关闭 */
  onAnchorHidden: () => void;
  children: ReactNode;
}

/** Portal 到 body 的弹层壳：负责定位与跟随触发器，卡片内容原样放在里面 */
function AnchoredPopup({ anchorRef, popupRef, onAnchorHidden, children }: AnchoredPopupProps) {
  // null = 尚未定位：先以 visibility:hidden 占位渲染，量到尺寸、算好坐标后才显示
  const [pos, setPos] = useState<Placement | null>(null);

  // 经 ref 中转：effect 只挂一次，也要能拿到最新回调
  const onAnchorHiddenRef = useRef(onAnchorHidden);
  onAnchorHiddenRef.current = onAnchorHidden;

  useLayoutEffect(() => {
    const popup = popupRef.current;
    if (!popup) return;
    let raf = 0;

    // 量触发器与弹层 → 算坐标 → 写进 state（坐标没变则不触发重渲染）
    const place = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      if (!isAnchorVisible(anchor)) {
        onAnchorHiddenRef.current();
        return;
      }
      const rect = anchor.getBoundingClientRect();
      const next = placePopup(
        { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        { width: popup.offsetWidth, height: popup.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
      );
      setPos((prev) => (prev && prev.left === next.left && prev.top === next.top ? prev : next));
    };

    // 首帧：布局阶段同步定位。useLayoutEffect 里的 setState 在浏览器绘制前就已刷新，
    // 弹层不会先出现在占位坐标再跳走
    place();

    // 跟随：窗口 resize 与任意滚动。scroll 不冒泡，capture 阶段挂在 window 上才能兜住
    // 内部滚动容器（ScrollArea 等）；同一帧内的多次触发用 rAF 合并成一次
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        // 滚动中弹层必须与触发器同帧移动：普通 setState 要等 React 调度（宏任务，晚于本帧
        // 绘制）会慢一帧，flushSync 保证本帧绘制前就写进 DOM
        flushSync(place);
      });
    };
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    // 弹层自身尺寸变化（如内容换行）后重新夹取
    const observer = new ResizeObserver(schedule);
    observer.observe(popup);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      observer.disconnect();
    };
  }, [anchorRef, popupRef]);

  return createPortal(
    <div
      {...stylex.props(styles.popup)}
      ref={popupRef}
      role="dialog"
      aria-label="color picker"
      style={{ left: pos?.left, top: pos?.top, visibility: pos ? "visible" : "hidden" }}
    >
      {children}
    </div>,
    document.body,
  );
}

export type ColorPickerPopoverProps = ColorPickerRootProps;

export function ColorPickerPopover({
  value,
  onChange,
  onCommit,
  format = "hex",
  disabled = false,
  children,
}: ColorPickerPopoverProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);

  // 外点关闭（BottomBar 同款）。弹层 Portal 在 body 下、不在 wrap 的子树里，
  // 必须单独判一次，否则在弹层里一按就被当成外点关掉
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || popupRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  // Esc 关闭 + 关闭时补一次 commit
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      // 依赖 open：cleanup 即"从开到关"的时刻；同步 ref 保证拿到最新回调与值
      onCommitRef.current?.(valueRef.current);
    };
  }, [open]);

  // 经 ref 中转，关闭时的 commit 总拿到最新回调与最新值
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const valueRef = useRef(value);
  valueRef.current = value;

  return (
    <div {...stylex.props(styles.wrap)} ref={wrapRef}>
      <button
        type="button"
        {...stylex.props(styles.trigger)}
        ref={triggerRef}
        style={{ backgroundColor: value }}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="color picker"
        onClick={() => setOpen((v) => !v)}
      />
      {open && (
        <AnchoredPopup anchorRef={triggerRef} popupRef={popupRef} onAnchorHidden={() => setOpen(false)}>
          <ColorPickerRoot value={value} onChange={onChange} onCommit={onCommit} format={format} disabled={disabled}>
            {children}
          </ColorPickerRoot>
        </AnchoredPopup>
      )}
    </div>
  );
}
