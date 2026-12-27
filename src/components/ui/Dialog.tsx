import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as stylex from "@stylexjs/stylex";
import { useEffect, useRef, type ReactNode } from "react";
import { vars } from "../../theme/tokens.stylex";
import Button from "./Button";

// 全应用统一弹窗体系（近黑面板、大圆角、扁平、青蓝强调）：
// - Dialog：通用外壳（标题/描述/主体/页脚；超高层内滚动；dismissable=false 锁定）
// - ConfirmDialog：确认弹窗（默认导出，点确认后自动关闭——由组件 state 控制开合的场景用）
// - PromptDialog：文本输入弹窗（Enter 确认、自动聚焦全选；busy 时锁定不可关闭）
// 由 store 状态驱动开合、确认后由 store 关闭的弹窗请直接用 Dialog + 自定义 footer，
// 避免 ConfirmDialog 的自动关闭引发二次 resolve。
// z-index 约定：遮罩 200 / 内容 201（Select 下拉 300，浮于弹窗之上）。
// Radix 的 data-state 态样式 StyleX 表达不了，且关闭即卸载，故只做入场动画。

const overlayIn = stylex.keyframes({
  from: { opacity: 0 },
  to: { opacity: 1 },
});

// 入场动画在保持 translate(-50%,-50%) 居中的同时叠加 opacity + scale
const contentIn = stylex.keyframes({
  from: { opacity: 0, transform: "translate(-50%, -50%) scale(0.96)" },
  to: { opacity: 1, transform: "translate(-50%, -50%) scale(1)" },
});

const styles = stylex.create({
  overlay: {
    position: "fixed",
    inset: 0,
    backgroundColor: "rgba(0,0,0,.55)",
    zIndex: 200,
    animationName: overlayIn,
    animationDuration: "160ms",
    animationTimingFunction: "ease-out",
  },
  content: {
    position: "fixed",
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
    display: "flex",
    flexDirection: "column",
    boxSizing: "border-box",
    maxWidth: "calc(100vw - 32px)",
    maxHeight: "85vh",
    backgroundColor: vars.colorBgPanel,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorBorder,
    borderRadius: vars.radiusLg,
    padding: 24,
    boxShadow: "0 16px 48px rgba(0, 0, 0, 0.35)",
    zIndex: 201,
    outline: "none",
    animationName: contentIn,
    animationDuration: "180ms",
    animationTimingFunction: "ease-out",
  },
  contentSm: { width: 360 },
  contentMd: { width: 420 },
  contentLg: { width: 560 },
  title: {
    margin: 0,
    fontSize: 16,
    fontWeight: 700,
    color: vars.colorFg,
    flexShrink: 0,
  },
  // 无视觉标题时的 a11y 兜底：Radix 要求 Content 内必须存在 Title
  titleHidden: {
    position: "absolute",
    width: 1,
    height: 1,
    padding: 0,
    margin: -1,
    overflow: "hidden",
    clip: "rect(0, 0, 0, 0)",
    whiteSpace: "nowrap",
    borderWidth: 0,
  },
  description: {
    marginTop: 8,
    marginBottom: 0,
    fontSize: 13,
    lineHeight: 1.6,
    color: vars.colorFgDim,
    flexShrink: 0,
  },
  body: {
    // 主体独立滚动：标题/描述/页脚固定，超高内容在 85vh 约束内内部滚动
    marginTop: 16,
    minHeight: 0,
    overflowY: "auto",
  },
  footer: {
    display: "flex",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 10,
    marginTop: 20,
    flexWrap: "wrap",
    flexShrink: 0,
  },
});

// 弹窗内表单控件复用样式（输入框/字段行/错误文案）
export const dialogStyles = stylex.create({
  input: {
    width: "100%",
    boxSizing: "border-box",
    padding: "9px 12px",
    fontSize: 13,
    color: vars.colorFg,
    backgroundColor: vars.colorBg,
    borderRadius: vars.radiusSm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorBorder,
    outline: "none",
    ":focus": { borderColor: vars.colorAccent },
  },
  field: { display: "flex", alignItems: "center", gap: 10 },
  fieldLabel: { fontSize: 13, color: vars.colorFgDim, flexShrink: 0 },
  error: { marginTop: 8, fontSize: 12, lineHeight: 1.5, color: vars.colorDanger },
  // byteLimit 实时字节计数：与 error 同位同级（12px 次级文字），右对齐贴输入框下缘
  byteCount: { marginTop: 8, fontSize: 12, lineHeight: 1.5, color: vars.colorFgDim, textAlign: "right" },
});

export function DialogFooter({ children }: { children: ReactNode }) {
  return <div {...stylex.props(styles.footer)}>{children}</div>;
}

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 标题；不传时渲染视觉隐藏的 Title（Radix a11y 要求） */
  title?: ReactNode;
  description?: ReactNode;
  /** 宽度档位：sm 360 / md 420 / lg 560 */
  size?: "sm" | "md" | "lg";
  children?: ReactNode;
  /** 右对齐按钮区；不传则无页脚 */
  footer?: ReactNode;
  /** 默认 true；false 时点遮罩/Esc 不关闭（保存中/写设备中等场景） */
  dismissable?: boolean;
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  size = "md",
  children,
  footer,
  dismissable = true,
}: DialogProps) {
  const hasTitle = title != null && title !== "";
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay {...stylex.props(styles.overlay)} />
        <DialogPrimitive.Content
          {...stylex.props(
            styles.content,
            size === "sm" && styles.contentSm,
            size === "md" && styles.contentMd,
            size === "lg" && styles.contentLg,
          )}
          onEscapeKeyDown={dismissable ? undefined : (e) => e.preventDefault()}
          onInteractOutside={dismissable ? undefined : (e) => e.preventDefault()}
        >
          {hasTitle ? (
            <DialogPrimitive.Title {...stylex.props(styles.title)}>{title}</DialogPrimitive.Title>
          ) : (
            <DialogPrimitive.Title {...stylex.props(styles.titleHidden)}>
              {typeof description === "string" ? description : ""}
            </DialogPrimitive.Title>
          )}
          {description != null && description !== "" && (
            <DialogPrimitive.Description {...stylex.props(styles.description)}>
              {description}
            </DialogPrimitive.Description>
          )}
          {children != null && <div {...stylex.props(styles.body)}>{children}</div>}
          {footer != null && <DialogFooter>{footer}</DialogFooter>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

// 字节计数共用实例：PromptDialog 受控值每次按键都重渲染，避免重复构造 TextEncoder
const textEncoder = new TextEncoder();

interface PromptProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  value: string;
  onValueChange: (v: string) => void;
  placeholder?: string;
  error?: string;
  confirmLabel: string;
  cancelLabel: string;
  /** 只负责提交；关闭由调用方在成功后驱动（失败时要留在弹窗里展示 error） */
  onConfirm: () => void;
  /** 提交中：按钮/输入框禁用且弹窗不可通过遮罩/Esc 关闭 */
  busy?: boolean;
  maxLength?: number;
  /** 提供时在输入框下方渲染实时 UTF-8 字节计数（n/limit）；超限拦截仍由调用方负责 */
  byteLimit?: number;
}

export function PromptDialog({
  open,
  onOpenChange,
  title,
  description,
  value,
  onValueChange,
  placeholder,
  error,
  confirmLabel,
  cancelLabel,
  onConfirm,
  busy,
  maxLength,
  byteLimit,
}: PromptProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    // Radix 弹窗挂载后会把焦点收进 Content，这里等挂载完成后抢回输入框并全选
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size="sm"
      dismissable={!busy}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button variant="primary" onClick={onConfirm} disabled={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <input
        ref={inputRef}
        {...stylex.props(dialogStyles.input)}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={busy}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onConfirm();
          }
        }}
      />
      {byteLimit != null && (
        <div {...stylex.props(dialogStyles.byteCount)}>
          {textEncoder.encode(value).length}/{byteLimit}
        </div>
      )}
      {error != null && error !== "" && (
        <div {...stylex.props(dialogStyles.error)} role="alert">
          {error}
        </div>
      )}
    </Dialog>
  );
}

interface ConfirmProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  children?: ReactNode;
  wide?: boolean;
}

export default function ConfirmDialog({
  open,
  onOpenChange,
  title,
  body,
  confirmLabel,
  cancelLabel,
  danger,
  onConfirm,
  children,
  wide,
}: ConfirmProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={body === "" ? undefined : body}
      size={wide ? "lg" : "md"}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>{cancelLabel}</Button>
          <Button
            variant={danger ? "danger" : "primary"}
            onClick={() => {
              onConfirm();
              onOpenChange(false);
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}
