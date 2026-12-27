// 通道滑条（Vuelor 同款）：共用 Radix Slider 外壳 —— 16px pill 渐变轨道 + 1px 内描边，
// 手柄为白环 thumb（填充当前通道色）；onValueCommit 时触发 context.commit。
// 内部状态是 HSVA，故 HSL 语义的饱和度/亮度滑条经 hslToRgb → rgbToHsv 换算后回写，
// 与 Vuelor 的轨道渐变公式保持一致。全部为横向滑条，页面按需组装。
import * as SliderPrimitive from "@radix-ui/react-slider";
import * as stylex from "@stylexjs/stylex";
import type { CSSProperties } from "react";
import { hslToRgb, rgbToHsv } from "../../../color";
import { usePickerContext } from "./context";
import { sliderRoot, sliderTrack, thumb } from "./styles";

interface ChannelProps {
  /** Radix 位置值（0..max） */
  value: number;
  max: number;
  /** 轨道渐变（内联，随当前色变化） */
  trackStyle: CSSProperties;
  /** 手柄填充色 */
  thumbColor: string;
  /** 拖动/按键中（0..max → 内部换算回写） */
  onValue: (v: number) => void;
  ariaLabel: string;
}

function ChannelSlider({ value, max, trackStyle, thumbColor, onValue, ariaLabel }: ChannelProps) {
  const { disabled, commit } = usePickerContext();
  return (
    <SliderPrimitive.Root
      {...stylex.props(sliderRoot.base)}
      value={[value]}
      min={0}
      max={max}
      step={1}
      disabled={disabled}
      onValueChange={(v) => onValue(v[0])}
      onValueCommit={(v) => {
        onValue(v[0]);
        commit();
      }}
    >
      <SliderPrimitive.Track {...stylex.props(sliderTrack.base)} style={trackStyle}>
        {/* 渐变轨道即全轨道，无需 Range 填充 */}
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        className={`${stylex.props(thumb.base).className} ih-slider-thumb`}
        style={{ backgroundColor: thumbColor }}
        aria-label={ariaLabel}
      />
    </SliderPrimitive.Root>
  );
}

/** 色相条：0-360 红→黄→绿→青→蓝→品红→红 回环渐变 */
export function ColorPickerSliderHue() {
  const { hsva, update } = usePickerContext();
  return (
    <ChannelSlider
      value={hsva.h}
      max={360}
      trackStyle={{
        backgroundImage:
          "linear-gradient(to right, red, yellow, lime, cyan, blue, magenta, red)",
      }}
      thumbColor={`hsl(${hsva.h} 100% 50%)`}
      onValue={(v) => update({ h: v })}
      ariaLabel="hue"
    />
  );
}

/** 饱和度条（HSL 语义）：灰 → 当前色相全饱和（Vuelor 同款渐变） */
export function ColorPickerSliderSaturation() {
  const { hsva, hsl, update } = usePickerContext();
  return (
    <ChannelSlider
      value={Math.round(hsl.s * 100)}
      max={100}
      trackStyle={{
        backgroundImage: `linear-gradient(to right, hsl(${hsl.h} 0% ${hsl.l * 100}%), hsl(${hsl.h} 100% ${hsl.l * 100}%))`,
      }}
      thumbColor={`hsl(${hsl.h} ${hsl.s * 100}% ${hsl.l * 100}%)`}
      onValue={(v) => {
        const hsv = rgbToHsv(hslToRgb({ h: hsl.h, s: v / 100, l: hsl.l }));
        update({ h: hsv.h, s: hsv.s, v: hsv.v });
      }}
      ariaLabel="saturation"
    />
  );
}

/** 亮度条（HSL 语义）：黑 → 当前色相全饱和中亮 → 白 */
export function ColorPickerSliderLightness() {
  const { hsl, update } = usePickerContext();
  return (
    <ChannelSlider
      value={Math.round(hsl.l * 100)}
      max={100}
      trackStyle={{
        backgroundImage: `linear-gradient(to right, black, hsl(${hsl.h} ${hsl.s * 100}% 50%), white)`,
      }}
      thumbColor={`hsl(${hsl.h} ${hsl.s * 100}% ${hsl.l * 100}%)`}
      onValue={(v) => {
        const hsv = rgbToHsv(hslToRgb({ h: hsl.h, s: hsl.s, l: v / 100 }));
        update({ h: hsv.h, s: hsv.s, v: hsv.v });
      }}
      ariaLabel="lightness"
    />
  );
}

/** R 通道条：rgb(0,g,b) → rgb(255,g,b) */
export function ColorPickerSliderRed() {
  const { rgb, update } = usePickerContext();
  return (
    <ChannelSlider
      value={rgb.r}
      max={255}
      trackStyle={{ backgroundImage: `linear-gradient(to right, rgb(0 ${rgb.g} ${rgb.b}), rgb(255 ${rgb.g} ${rgb.b}))` }}
      thumbColor={`rgb(${rgb.r} ${rgb.g} ${rgb.b})`}
      onValue={(v) => {
        const hsv = rgbToHsv({ r: v, g: rgb.g, b: rgb.b });
        update({ h: hsv.h, s: hsv.s, v: hsv.v });
      }}
      ariaLabel="red"
    />
  );
}

/** G 通道条：rgb(r,0,b) → rgb(r,255,b) */
export function ColorPickerSliderGreen() {
  const { rgb, update } = usePickerContext();
  return (
    <ChannelSlider
      value={rgb.g}
      max={255}
      trackStyle={{ backgroundImage: `linear-gradient(to right, rgb(${rgb.r} 0 ${rgb.b}), rgb(${rgb.r} 255 ${rgb.b}))` }}
      thumbColor={`rgb(${rgb.r} ${rgb.g} ${rgb.b})`}
      onValue={(v) => {
        const hsv = rgbToHsv({ r: rgb.r, g: v, b: rgb.b });
        update({ h: hsv.h, s: hsv.s, v: hsv.v });
      }}
      ariaLabel="green"
    />
  );
}

/** B 通道条：rgb(r,g,0) → rgb(r,g,255) */
export function ColorPickerSliderBlue() {
  const { rgb, update } = usePickerContext();
  return (
    <ChannelSlider
      value={rgb.b}
      max={255}
      trackStyle={{ backgroundImage: `linear-gradient(to right, rgb(${rgb.r} ${rgb.g} 0), rgb(${rgb.r} ${rgb.g} 255))` }}
      thumbColor={`rgb(${rgb.r} ${rgb.g} ${rgb.b})`}
      onValue={(v) => {
        const hsv = rgbToHsv({ r: rgb.r, g: rgb.g, b: v });
        update({ h: hsv.h, s: hsv.s, v: hsv.v });
      }}
      ariaLabel="blue"
    />
  );
}

/** 透明度条：棋盘格 + 当前色 alpha 渐变（Vuelor 同款 repeating-conic-gradient 棋盘格） */
export function ColorPickerSliderAlpha() {
  const { hsva, hex, update } = usePickerContext();
  return (
    <ChannelSlider
      value={Math.round(hsva.a * 100)}
      max={100}
      trackStyle={{
        background: `linear-gradient(to right, rgba(0, 0, 0, 0), ${hex}), repeating-conic-gradient(#ddd 0% 25%, transparent 0% 50%) 50% / 8px 8px`,
      }}
      thumbColor={hex + byte(hsva.a)}
      onValue={(v) => update({ a: v / 100 })}
      ariaLabel="alpha"
    />
  );
}

const byte = (v: number) =>
  Math.round(v * 255)
    .toString(16)
    .padStart(2, "0");
