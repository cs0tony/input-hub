import * as SwitchPrimitive from "@radix-ui/react-switch";
import * as stylex from "@stylexjs/stylex";
import { vars } from "../../theme/tokens.stylex";

const styles = stylex.create({
  root: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    width: 40,
    height: 22,
    flexShrink: 0,
    padding: 0,
    borderRadius: vars.radiusPill,
    backgroundColor: vars.colorSwitchTrack,
    cursor: "pointer",
    transition: "background-color .15s ease",
    ":disabled": { opacity: 0.45, cursor: "default" },
  },
  thumb: {
    display: "block",
    width: 16,
    height: 16,
    borderRadius: vars.radiusPill,
    backgroundColor: vars.colorSwitchThumb,
    // 位移按无边框内容区 40 宽计算：关 3px / 开 21px，两侧留白对称各 3px
    // （22-16=6px 垂直余量由 alignItems:center 均分，无需处理）
    transform: "translateX(3px)",
    transition: "transform .15s ease, background-color .15s ease",
  },
  thumbChecked: {
    backgroundColor: "#ffffff",
    transform: "translateX(21px)",
  },
  rootChecked: {
    backgroundColor: vars.colorAccent,
  },
});

interface Props {
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (v: boolean) => void;
}

export default function Switch({ checked, disabled, onCheckedChange }: Props) {
  return (
    <SwitchPrimitive.Root
      className={`${stylex.props(styles.root, checked && styles.rootChecked).className} ih-switch`}
      checked={checked}
      disabled={disabled}
      onCheckedChange={onCheckedChange}
    >
      <SwitchPrimitive.Thumb
        {...stylex.props(styles.thumb, checked && styles.thumbChecked)}
      />
    </SwitchPrimitive.Root>
  );
}
