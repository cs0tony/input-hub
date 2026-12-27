import * as SliderPrimitive from "@radix-ui/react-slider";
import * as stylex from "@stylexjs/stylex";
import { vars } from "../../theme/tokens.stylex";

const styles = stylex.create({
  root: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    width: 160,
    height: 20,
    touchAction: "none",
  },
  track: {
    position: "relative",
    flexGrow: 1,
    height: 4,
    borderRadius: vars.radiusPill,
    backgroundColor: vars.colorBgHover,
  },
  range: {
    position: "absolute",
    height: "100%",
    borderRadius: vars.radiusPill,
    backgroundColor: vars.colorAccent,
  },
  thumb: {
    display: "block",
    width: 14,
    height: 14,
    borderRadius: vars.radiusPill,
    backgroundColor: "#ffffff",
    borderWidth: 2,
    borderStyle: "solid",
    borderColor: vars.colorAccent,
    cursor: "grab",
    outline: "none",
  },
});

interface Props {
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (v: number) => void;
  /** 松手/键盘释放时提交（避免拖动过程高频写设置） */
  onCommit?: (v: number) => void;
}

export default function Slider({ value, min, max, step = 1, disabled, onChange, onCommit }: Props) {
  return (
    <SliderPrimitive.Root
      className={`${stylex.props(styles.root).className} ih-slider-root`}
      value={[value]}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      onValueChange={(v) => onChange(v[0])}
      onValueCommit={(v) => onCommit?.(v[0])}
    >
      <SliderPrimitive.Track {...stylex.props(styles.track)}>
        <SliderPrimitive.Range {...stylex.props(styles.range)} />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        className={`${stylex.props(styles.thumb).className} ih-slider-thumb`}
        aria-label="value"
      />
    </SliderPrimitive.Root>
  );
}
