// ColorPickerRoot：取色器组合式套件的状态核心（仿 Vuelor 组合式原语架构）。
// 内部统一以 HSVA 存色，对外按 format 吐小写 hex 字符串：
// - format "hex"（默认）→ "#rrggbb"，alpha 恒为 1；
// - format "hexa"      → "#rrggbbaa"（页面渲染 SliderAlpha 时用它）。
// value 受控：外部变更（如设备回读）会同步回内部状态，自身触发的更新不会回环。
// 页面用 <ColorPickerRoot> + 任意子原语自由组装形式；弹出版可直接用 <ColorPickerPopover>。
import * as stylex from "@stylexjs/stylex";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  clamp01,
  hexToHsva,
  hsvToHex,
  hsvaToHexa,
  hsvToRgb,
  rgbToHsl,
} from "../../../color";
import { card } from "./styles";

export interface PickerRgb {
  r: number;
  g: number;
  b: number;
}

export interface PickerHsl {
  h: number;
  s: number;
  l: number;
}

export interface PickerContextValue {
  hsva: { h: number; s: number; v: number; a: number };
  /** 6 位小写 hex（不含 alpha），做背景色/渐变用 */
  hex: string;
  /** 按 format 输出的 hex（hexa 时为 8 位），onChange/onCommit 即吐此值 */
  displayHex: string;
  rgb: PickerRgb;
  hsl: PickerHsl;
  disabled: boolean;
  /** 拖动/输入中：合并 patch 并触发 onChange */
  update: (patch: Partial<PickerContextValue["hsva"]>) => void;
  /** 松手/弹层关闭：触发 onCommit（一次性） */
  commit: () => void;
}

const PickerContext = createContext<PickerContextValue | null>(null);

export function usePickerContext(): PickerContextValue {
  const ctx = useContext(PickerContext);
  if (!ctx) throw new Error("ColorPicker 子组件必须位于 <ColorPickerRoot> 内");
  return ctx;
}

export interface ColorPickerRootProps {
  value: string;
  onChange?: (hex: string) => void;
  onCommit?: (hex: string) => void;
  format?: "hex" | "hexa";
  disabled?: boolean;
  children: ReactNode;
  /** 覆写卡片样式（宽度/内边距等），用于组装紧凑等变体 */
  style?: stylex.StyleXStyles;
}

export function ColorPickerRoot({
  value,
  onChange,
  onCommit,
  format = "hex",
  disabled = false,
  children,
  style,
}: ColorPickerRootProps) {
  const [hsva, setHsva] = useState(() => hexToHsva(value) ?? { h: 0, s: 0, v: 1, a: 1 });
  const hsvaRef = useRef(hsva);
  hsvaRef.current = hsva;

  // 回调经 ref 中转，使 context 值与 update/commit 保持稳定，不随页面重渲染抖动
  const cbs = useRef({ onChange, onCommit, format });
  cbs.current = { onChange, onCommit, format };

  const toHex = useCallback((c: PickerContextValue["hsva"]) => {
    return cbs.current.format === "hexa" ? hsvaToHexa(c) : hsvToHex(c);
  }, []);

  // 外部 value 与"最近一次吐出的值"不同 → 视为外部变更（设备回读等），同步回内部
  const lastEmitted = useRef(value);
  useEffect(() => {
    if (value.trim().toLowerCase() === lastEmitted.current.toLowerCase()) return;
    const next = hexToHsva(value);
    if (next) {
      lastEmitted.current = value.trim().toLowerCase();
      setHsva(next);
    }
  }, [value]);

  const update = useCallback(
    (patch: Partial<PickerContextValue["hsva"]>) => {
      const prev = hsvaRef.current;
      const next = {
        h: patch.h !== undefined ? ((patch.h % 360) + 360) % 360 : prev.h,
        s: patch.s !== undefined ? clamp01(patch.s) : prev.s,
        v: patch.v !== undefined ? clamp01(patch.v) : prev.v,
        a: patch.a !== undefined ? clamp01(patch.a) : prev.a,
      };
      hsvaRef.current = next; // 同 tick 内随后的 commit() 也能拿到最新值
      setHsva(next);
      const hex = toHex(next);
      lastEmitted.current = hex;
      cbs.current.onChange?.(hex);
    },
    [toHex],
  );

  const commit = useCallback(() => {
    cbs.current.onCommit?.(toHex(hsvaRef.current));
  }, [toHex]);

  const ctx = useMemo<PickerContextValue>(() => {
    const rgb = hsvToRgb(hsva);
    return {
      hsva,
      hex: hsvToHex(hsva),
      displayHex: toHex(hsva),
      rgb,
      hsl: rgbToHsl(rgb),
      disabled,
      update,
      commit,
    };
  }, [hsva, disabled, update, commit, toHex]);

  return (
    <PickerContext.Provider value={ctx}>
      <div {...stylex.props(card.base, style)} data-disabled={disabled || undefined}>
        {children}
      </div>
    </PickerContext.Provider>
  );
}
