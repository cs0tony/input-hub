import * as stylex from "@stylexjs/stylex";
import { useEffect, useRef, useState } from "react";
import { vars } from "../../theme/tokens.stylex";

// 自定义数字输入框（替代原生 <input type="number">）：
// - 聚焦时进入编辑态（任意输入），失焦 / Enter 提交并夹取到 [min, max]；
// - ↑/↓ 按 step 步进（即时提交）；非法输入回退为当前值；
// - 样式与 Select 触发器同族：raised 底、细边框、聚焦时强调色描边。
const styles = stylex.create({
  box: {
    display: "inline-flex",
    alignItems: "center",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorBorder,
    borderRadius: vars.radiusSm,
    backgroundColor: vars.colorBgRaised,
    overflow: "hidden",
    ":focus-within": { borderColor: vars.colorAccent },
  },
  boxDisabled: { opacity: 0.45 },
  input: {
    border: "none",
    outline: "none",
    backgroundColor: "transparent",
    color: vars.colorFg,
    fontSize: 13,
    paddingInline: 10,
    paddingBlock: 7,
    textAlign: "right",
    fontVariantNumeric: "tabular-nums",
    minWidth: 0,
  },
  stepCol: {
    display: "flex",
    flexDirection: "column",
    borderLeftWidth: 1,
    borderLeftStyle: "solid",
    borderLeftColor: vars.colorBorder,
  },
  stepBtn: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: 22,
    height: 15,
    backgroundColor: "transparent",
    color: vars.colorFgDim,
    cursor: "pointer",
    border: "none",
    padding: 0,
    ":hover": { backgroundColor: vars.colorBgHover, color: vars.colorFg },
    ":disabled": { opacity: 0.35, cursor: "default" },
  },
  stepIcon: { width: 12, height: 12 },
});

interface Props {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  /** 输入框内容宽度（px，含内边距） */
  width?: number;
  ariaLabel?: string;
}

function clamp(v: number, min?: number, max?: number): number {
  let out = v;
  if (min !== undefined && out < min) out = min;
  if (max !== undefined && out > max) out = max;
  return out;
}

export default function NumberInput({ value, onChange, min, max, step = 1, disabled, width = 84, ariaLabel }: Props) {
  const [text, setText] = useState<string | null>(null); // null = 非编辑态（显示 value）
  const [shown, setShown] = useState(value);
  const textRef = useRef<string | null>(null);
  const latestRef = useRef(value);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    latestRef.current = value;
    setShown(value);
  }, [value]);

  function edit(next: string | null) {
    textRef.current = next;
    setText(next);
  }

  function publish(next: number) {
    const previous = latestRef.current;
    latestRef.current = next;
    setShown(next);
    edit(null);
    if (next !== previous) onChange(next);
  }

  function commit(raw: string) {
    const parsed = Number(raw);
    const next = raw.trim() === "" || !Number.isFinite(parsed)
      ? latestRef.current
      : clamp(Math.round(parsed), min, max);
    publish(next);
  }

  function stepBy(dir: 1 | -1) {
    const raw = textRef.current;
    const parsed = raw === null || raw.trim() === "" ? NaN : Number(raw);
    const base = Number.isFinite(parsed) ? clamp(Math.round(parsed), min, max) : latestRef.current;
    publish(clamp(base + dir * step, min, max));
  }

  const raw = text === null || text.trim() === "" ? NaN : Number(text);
  const displayed = Number.isFinite(raw) ? clamp(Math.round(raw), min, max) : shown;

  return (
    <div
      {...stylex.props(styles.box, disabled && styles.boxDisabled)}
      style={{ minWidth: width }}
      aria-disabled={disabled}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        if (textRef.current !== null) commit(textRef.current);
      }}
    >
      <input
        {...stylex.props(styles.input)}
        ref={inputRef}
        type="text"
        role="spinbutton"
        aria-label={ariaLabel}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={displayed}
        value={text ?? String(shown)}
        disabled={disabled}
        inputMode="numeric"
        onChange={(e) => {
          const v = e.target.value;
          if (v === "" || /^-?\d+$/.test(v)) edit(v);
        }}
        onFocus={(e) => {
          if (textRef.current === null) edit(String(latestRef.current));
          e.currentTarget.select();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (textRef.current !== null) commit(textRef.current);
            inputRef.current?.blur();
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            stepBy(1);
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            stepBy(-1);
          } else if (e.key === "Escape") {
            e.preventDefault();
            edit(null);
            inputRef.current?.blur();
          }
        }}
      />
      <div {...stylex.props(styles.stepCol)}>
        <button
          {...stylex.props(styles.stepBtn)}
          type="button"
          aria-label={ariaLabel ? `${ariaLabel} +${step}` : `+${step}`}
          disabled={disabled || (max !== undefined && displayed >= max)}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => stepBy(1)}
        >
          <svg {...stylex.props(styles.stepIcon)} viewBox="0 0 12 12" fill="none">
            <path d="M2.5 7.5 6 4l3.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <button
          {...stylex.props(styles.stepBtn)}
          type="button"
          aria-label={ariaLabel ? `${ariaLabel} -${step}` : `-${step}`}
          disabled={disabled || (min !== undefined && displayed <= min)}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => stepBy(-1)}
        >
          <svg {...stylex.props(styles.stepIcon)} viewBox="0 0 12 12" fill="none">
            <path d="M2.5 4.5 6 8l3.5-3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
    </div>
  );
}
