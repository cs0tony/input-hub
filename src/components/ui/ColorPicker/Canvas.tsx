// HSV 二维取色区（Vuelor 同款三层渐变）：底层纯色相，叠白（左→右）与黑（上→下）渐变。
// 手柄位置 x=s、y=1−v；Pointer Events + setPointerCapture 拖动，方向键 1% 微调。
import * as stylex from "@stylexjs/stylex";
import { useRef } from "react";
import { clamp01 } from "../../../color";
import { usePickerContext } from "./context";
import { thumb } from "./styles";

const styles = stylex.create({
  area: {
    position: "relative",
    width: "100%",
    height: 208,
    borderRadius: 5,
    touchAction: "none",
    userSelect: "none",
    boxShadow: "inset 0 0 0 1px rgba(0, 0, 0, 0.1)",
    ":disabled": { opacity: 0.45 },
  },
  handle: {
    position: "absolute",
    left: "0%",
    top: "0%",
    // 中心对准指针/比例点
    transform: "translate(-50%, -50%)",
  },
});

export function ColorPickerCanvas() {
  const { hsva, hex, update, commit, disabled } = usePickerContext();
  const areaRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  // 拖动结束统一复位 + 提交；pointerup / pointercancel / 捕获丢失三路兜底，
  // 保证 WebView 异常（如松手在窗格外）不会把 dragging 卡在 true
  function endDrag() {
    if (!dragging.current) return;
    dragging.current = false;
    commit();
  }

  function applyFromPoint(e: React.PointerEvent<HTMLDivElement>) {
    const rect = areaRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const s = clamp01((e.clientX - rect.left) / rect.width);
    const v = clamp01(1 - (e.clientY - rect.top) / rect.height);
    update({ s, v });
  }

  return (
    <div
      {...stylex.props(styles.area)}
      ref={areaRef}
      role="application"
      aria-label="color canvas"
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? undefined : 0}
      // Vuelor 同款渐变：黑在下层之上、白其下，底色为当前色相纯色
      style={{
        backgroundColor: `hsl(${hsva.h} 100% 50%)`,
        backgroundImage:
          "linear-gradient(to bottom, transparent, black), linear-gradient(to right, white, transparent)",
      }}
      onPointerDown={(e) => {
        if (disabled) return;
        // 不 preventDefault：保留 click 聚焦（方向键微调），touchAction/userSelect 已挡住触摸与选区副作用
        e.currentTarget.setPointerCapture(e.pointerId);
        dragging.current = true;
        applyFromPoint(e);
      }}
      onPointerMove={(e) => {
        // buttons 兜底：若 pointerup 被宿主吞掉，松手后 buttons=0，拖动自动停止
        if (!dragging.current || e.buttons === 0) return;
        applyFromPoint(e);
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onKeyDown={(e) => {
        if (disabled) return;
        const step = 0.01;
        if (e.key === "ArrowLeft") update({ s: clamp01(hsva.s - step) });
        else if (e.key === "ArrowRight") update({ s: clamp01(hsva.s + step) });
        else if (e.key === "ArrowUp") update({ v: clamp01(hsva.v + step) });
        else if (e.key === "ArrowDown") update({ v: clamp01(hsva.v - step) });
        else return;
        e.preventDefault();
      }}
    >
      {/* 手柄填充当前色（Vuelor：当前 RGB 强制 alpha=1），位置 x=s、y=1−v */}
      <span
        {...stylex.props(thumb.base, styles.handle)}
        style={{ left: `${hsva.s * 100}%`, top: `${(1 - hsva.v) * 100}%`, backgroundColor: hex }}
      />
    </div>
  );
}
