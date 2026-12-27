// 附属原语：吸管（EyeDropper 特性检测，macOS WKWebView 无此 API 自动隐藏）、
// 色块（展示用）、预设色板（点击即选中并提交）。
import * as stylex from "@stylexjs/stylex";
import { Pipette } from "lucide-react";
import { hexToHsva } from "../../../color";
import { vars } from "../../../theme/tokens.stylex";
import { usePickerContext } from "./context";

const styles = stylex.create({
  dropper: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 28,
    height: 28,
    padding: 0,
    flexShrink: 0,
    border: "none",
    borderRadius: 5,
    backgroundColor: "transparent",
    color: vars.colorFgDim,
    cursor: "pointer",
    ":hover": { backgroundColor: vars.colorBgHover, color: vars.colorFg },
    ":disabled": { opacity: 0.45, cursor: "default" },
  },
  dropperIcon: { width: 14, height: 14 },
  swatch: {
    display: "inline-block",
    width: 16,
    height: 16,
    flexShrink: 0,
    borderRadius: "20%",
    overflow: "hidden",
  },
  presetBtn: {
    width: 18,
    height: 18,
    padding: 0,
    border: "none",
    borderRadius: "20%",
    overflow: "hidden",
    cursor: "pointer",
    ":hover": { boxShadow: "inset 0 0 0 2px rgba(255, 255, 255, 0.6)" },
  },
  presets: {
    display: "grid",
    gridTemplateColumns: "repeat(9, 1fr)",
    gap: 6,
    justifyContentItems: "center",
  },
});

interface EyeDropperLike {
  open(): Promise<{ sRGBHex: string }>;
}

export function ColorPickerEyeDropper({ title }: { title?: string }) {
  const { update, commit, disabled } = usePickerContext();
  // Chromium 系（含 Windows WebView2）支持 EyeDropper；macOS WKWebView 不支持 → 不渲染
  if (typeof window === "undefined" || !("EyeDropper" in window)) return null;

  const open = async () => {
    try {
      const Ctor = (window as unknown as { EyeDropper: new () => EyeDropperLike }).EyeDropper;
      const res = await new Ctor().open();
      const parsed = hexToHsva(res.sRGBHex);
      if (!parsed) return;
      update({ h: parsed.h, s: parsed.s, v: parsed.v });
      commit();
    } catch {
      // 用户按 Esc 取消
    }
  };

  return (
    <button type="button" {...stylex.props(styles.dropper)} disabled={disabled} title={title} aria-label={title} onClick={() => void open()}>
      <Pipette {...stylex.props(styles.dropperIcon)} />
    </button>
  );
}

/** 展示用色块（组合预设等场景） */
export function ColorPickerSwatch({ color, width = 16, height = 16 }: { color: string; width?: number; height?: number }) {
  return <span {...stylex.props(styles.swatch)} style={{ backgroundColor: color, width, height }} />;
}

/** 预设色板：一行/网格色块，点击选中该色并提交 */
export function ColorPickerPresets({ colors, columns = 9 }: { colors: string[]; columns?: number }) {
  const { update, commit, disabled } = usePickerContext();
  return (
    <div {...stylex.props(styles.presets)} style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          {...stylex.props(styles.presetBtn)}
          style={{ backgroundColor: c }}
          disabled={disabled}
          aria-label={c}
          onClick={() => {
            const parsed = hexToHsva(c);
            if (!parsed) return;
            update({ h: parsed.h, s: parsed.s, v: parsed.v, a: parsed.a });
            commit();
          }}
        />
      ))}
    </div>
  );
}
