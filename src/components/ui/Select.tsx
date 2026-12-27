import * as Select from "@radix-ui/react-select";
import * as stylex from "@stylexjs/stylex";
import { Check, ChevronDown } from "lucide-react";
import { vars } from "../../theme/tokens.stylex";

const styles = stylex.create({
  trigger: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    minWidth: 140,
    paddingInline: 14,
    paddingBlock: 8,
    fontSize: 13,
    color: vars.colorFg,
    backgroundColor: vars.colorBgRaised,
    borderRadius: vars.radiusSm,
    ":hover": { backgroundColor: vars.colorBgHover },
    ":focus": { backgroundColor: vars.colorBgHover },
    ":disabled": { opacity: 0.45 },
  },
  // 紧凑变体：密集行内场景（宏动作行、插入事件栏等），对齐原先面板原生
  // <select> 的 12px 小尺寸，替换后不撑破行高
  triggerCompact: {
    minWidth: 0,
    paddingInline: 8,
    paddingBlock: 4,
    fontSize: 12,
  },
  content: {
    // 高于统一弹窗的内容层（Dialog 遮罩 200/内容 201），保证下拉能浮进弹窗
    zIndex: 300,
    minWidth: 160,
    maxHeight: 320,
    overflowY: "auto",
    backgroundColor: vars.colorBgPanel,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorBorder,
    borderRadius: vars.radiusMd,
    padding: 6,
  },
  item: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingInline: 10,
    paddingBlock: 7,
    fontSize: 13,
    color: vars.colorFg,
    borderRadius: vars.radiusSm,
    cursor: "pointer",
    outline: "none",
  },
  // Radix 禁用项打 data-disabled 属性而非 :disabled 伪类，走条件样式
  itemDisabled: { opacity: 0.45 },
  check: { width: 14, height: 14, color: vars.colorAccent },
  chevron: { width: 14, height: 14, color: vars.colorFgDim },
});

export interface Option {
  value: string;
  label: string;
  /** 禁用选项（如空宏槽位），Radix Item disabled */
  disabled?: boolean;
}

interface Props {
  value: string;
  options: Option[];
  onChange: (v: string) => void;
  disabled?: boolean;
  /** value 为空串时显示的占位文案（替代原生 <select> 的 disabled+hidden option） */
  placeholder?: string;
  /** 紧凑变体：行内/密集列表场景 */
  compact?: boolean;
  /** 透传给触发器的无障碍标签（原 <select> 的 aria-label） */
  ariaLabel?: string;
}

export default function SelectBox({
  value,
  options,
  onChange,
  disabled,
  placeholder,
  compact,
  ariaLabel,
}: Props) {
  const contentCls = `${stylex.props(styles.content).className} ih-menu`;
  const itemCls = `${stylex.props(styles.item).className} ih-menu-item`;
  return (
    <Select.Root
      // 空串视作未选择：Radix 用 undefined 触发 placeholder 渲染
      value={value === "" ? undefined : value}
      onValueChange={onChange}
      disabled={disabled}
    >
      <Select.Trigger
        aria-label={ariaLabel}
        {...stylex.props(styles.trigger, compact && styles.triggerCompact)}
      >
        <Select.Value placeholder={placeholder} />
        <Select.Icon>
          <ChevronDown {...stylex.props(styles.chevron)} />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={4}
          className={contentCls}
        >
          <Select.Viewport>
            {options.map((o) => (
              <Select.Item
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                className={
                  o.disabled
                    ? `${itemCls} ${stylex.props(styles.itemDisabled).className}`
                    : itemCls
                }
              >
                <Select.ItemText>{o.label}</Select.ItemText>
                <Select.ItemIndicator>
                  <Check {...stylex.props(styles.check)} />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
