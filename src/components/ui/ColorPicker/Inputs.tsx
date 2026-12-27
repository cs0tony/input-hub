// 输入组原语（Vuelor 同款灰底格）：整组 5px 圆角、格间 1px 缝、hover 灰描边 / focus 蓝描边，
// 11px 字 + 40% 标签。数字格沿用 NumberInput 的"编辑态"模式：聚焦进入编辑、
// 失焦/Enter 提交并夹取、Escape 还原。ColorPickerTabs = 四格式标签 + 自动切换对应输入。
import * as stylex from "@stylexjs/stylex";
import { useRef, useState } from "react";
import { hslToRgb, parseHex, rgbToHsv } from "../../../color";
import { vars } from "../../../theme/tokens.stylex";
import { usePickerContext } from "./context";

const styles = stylex.create({
  group: {
    display: "flex",
    gap: 1,
    borderRadius: 5,
    overflow: "hidden",
    outlineWidth: 1,
    outlineStyle: "solid",
    outlineColor: "transparent",
    ":hover": { outlineColor: vars.colorBorderStrong },
    ":focus-within": { outlineColor: vars.colorAccent },
  },
  item: {
    display: "flex",
    alignItems: "center",
    gap: 3,
    flex: 1,
    minWidth: 0,
    paddingInline: 5,
    height: 24,
    backgroundColor: vars.colorBgRaised,
    overflow: "hidden",
  },
  label: {
    fontSize: 11,
    color: vars.colorFgDim,
    userSelect: "none",
    flexShrink: 0,
  },
  field: {
    flex: 1,
    minWidth: 0,
    border: "none",
    outline: "none",
    backgroundColor: "transparent",
    color: vars.colorFg,
    fontSize: 11,
    fontVariantNumeric: "tabular-nums",
    padding: 0,
    userSelect: "text",
  },
  tabs: {
    display: "flex",
    gap: 2,
    padding: 2,
    borderRadius: 5,
    backgroundColor: vars.colorBgHover,
  },
  tab: {
    flex: 1,
    height: 24,
    border: "none",
    padding: 0,
    borderRadius: 4,
    backgroundColor: "transparent",
    color: vars.colorFgDim,
    fontSize: 12,
    cursor: "pointer",
    ":hover": { color: vars.colorFg },
  },
  tabActive: {
    backgroundColor: vars.colorBgPanel,
    color: vars.colorFg,
    boxShadow: "0 1px 2px rgba(0, 0, 0, 0.15)",
    ":hover": { color: vars.colorFg },
  },
});

function clamp(v: number, min: number, max: number) {
  return v < min ? min : v > max ? max : v;
}

/** 单个数字格：聚焦编辑、失焦/Enter 提交夹取、Escape 还原 */
function NumberCell({
  label,
  value,
  min,
  max,
  onCommit,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onCommit: (v: number) => void;
  disabled: boolean;
}) {
  const [text, setText] = useState<string | null>(null); // null = 非编辑态
  const inputRef = useRef<HTMLInputElement>(null);

  function commit() {
    if (text === null) return;
    const parsed = Number(text);
    const next = text.trim() === "" || !Number.isFinite(parsed) ? value : Math.round(clamp(parsed, min, max));
    setText(null);
    if (next !== value) onCommit(next);
  }

  return (
    <div {...stylex.props(styles.item)}>
      <span {...stylex.props(styles.label)}>{label}</span>
      <input
        {...stylex.props(styles.field)}
        value={text ?? String(value)}
        disabled={disabled}
        inputMode="numeric"
        aria-label={label}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "" || /^\d+$/.test(v)) setText(v);
        }}
        onFocus={(e) => {
          setText(String(value));
          e.currentTarget.select();
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            commit();
            inputRef.current?.blur();
          } else if (e.key === "Escape") {
            setText(null);
            inputRef.current?.blur();
          }
        }}
      />
    </div>
  );
}

/** Hex 输入：# 前缀 + 色值（6 位；hexa 格式下 8 位，可带 alpha 编辑） */
export function ColorPickerInputHex() {
  const { displayHex, update, commit, disabled } = usePickerContext();
  const [text, setText] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function commitText() {
    if (text === null) return;
    const parsed = parseHex(text);
    if (parsed) {
      const hsv = rgbToHsv(parsed);
      update({ h: hsv.h, s: hsv.s, v: hsv.v, a: parsed.a });
      commit();
    }
    setText(null);
  }

  return (
    <div {...stylex.props(styles.group)}>
      <div {...stylex.props(styles.item)}>
        <span {...stylex.props(styles.label)}>#</span>
        <input
          {...stylex.props(styles.field)}
          value={text ?? displayHex.slice(1).toUpperCase()}
          disabled={disabled}
          spellCheck={false}
          aria-label="hex"
          onChange={(e) => setText(e.target.value)}
          onFocus={(e) => {
            setText(displayHex.slice(1));
            e.currentTarget.select();
          }}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              commitText();
              inputRef.current?.blur();
            } else if (e.key === "Escape") {
              setText(null);
              inputRef.current?.blur();
            }
          }}
        />
      </div>
    </div>
  );
}

/** RGB 三格输入（R/G/B 各 0-255） */
export function ColorPickerInputRGB() {
  const { rgb, update, disabled } = usePickerContext();
  const set = (r: number, g: number, b: number) => {
    const hsv = rgbToHsv({ r, g, b });
    update({ h: hsv.h, s: hsv.s, v: hsv.v });
  };
  return (
    <div {...stylex.props(styles.group)}>
      <NumberCell label="R" value={rgb.r} min={0} max={255} disabled={disabled} onCommit={(r) => set(r, rgb.g, rgb.b)} />
      <NumberCell label="G" value={rgb.g} min={0} max={255} disabled={disabled} onCommit={(g) => set(rgb.r, g, rgb.b)} />
      <NumberCell label="B" value={rgb.b} min={0} max={255} disabled={disabled} onCommit={(b) => set(rgb.r, rgb.g, b)} />
    </div>
  );
}

/** HSL 三格输入（H 0-360，S/L 0-100） */
export function ColorPickerInputHSL() {
  const { hsl, update, disabled } = usePickerContext();
  const toHsv = (h: number, s: number, l: number) => rgbToHsv(hslToRgb({ h, s, l }));
  return (
    <div {...stylex.props(styles.group)}>
      <NumberCell label="H" value={Math.round(hsl.h)} min={0} max={360} disabled={disabled} onCommit={(h) => update({ h })} />
      <NumberCell
        label="S"
        value={Math.round(hsl.s * 100)}
        min={0}
        max={100}
        disabled={disabled}
        onCommit={(s) => {
          const hsv = toHsv(hsl.h, s / 100, hsl.l);
          update({ h: hsv.h, s: hsv.s, v: hsv.v });
        }}
      />
      <NumberCell
        label="L"
        value={Math.round(hsl.l * 100)}
        min={0}
        max={100}
        disabled={disabled}
        onCommit={(l) => {
          const hsv = toHsv(hsl.h, hsl.s, l / 100);
          update({ h: hsv.h, s: hsv.s, v: hsv.v });
        }}
      />
    </div>
  );
}

/** HSB 三格输入（即 HSV：H 0-360，S/B 0-100） */
export function ColorPickerInputHSB() {
  const { hsva, update, disabled } = usePickerContext();
  return (
    <div {...stylex.props(styles.group)}>
      <NumberCell label="H" value={Math.round(hsva.h)} min={0} max={360} disabled={disabled} onCommit={(h) => update({ h })} />
      <NumberCell label="S" value={Math.round(hsva.s * 100)} min={0} max={100} disabled={disabled} onCommit={(s) => update({ s: s / 100 })} />
      <NumberCell label="B" value={Math.round(hsva.v * 100)} min={0} max={100} disabled={disabled} onCommit={(v) => update({ v: v / 100 })} />
    </div>
  );
}

export type ColorPickerMode = "hex" | "rgb" | "hsl" | "hsb";

const MODES: ColorPickerMode[] = ["hex", "rgb", "hsl", "hsb"];

/** 四格式标签页：分段式切换 + 自动渲染对应输入组（Vuelor 形式 1 的模式区） */
export function ColorPickerTabs({ defaultMode = "hex" }: { defaultMode?: ColorPickerMode }) {
  const [mode, setMode] = useState<ColorPickerMode>(defaultMode);
  return (
    <>
      <div {...stylex.props(styles.tabs)} role="tablist">
        {MODES.map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            {...stylex.props(styles.tab, mode === m && styles.tabActive)}
            onClick={() => setMode(m)}
          >
            {m === "hex" ? "Hex" : m.toUpperCase()}
          </button>
        ))}
      </div>
      {mode === "hex" && <ColorPickerInputHex />}
      {mode === "rgb" && <ColorPickerInputRGB />}
      {mode === "hsl" && <ColorPickerInputHSL />}
      {mode === "hsb" && <ColorPickerInputHSB />}
    </>
  );
}
