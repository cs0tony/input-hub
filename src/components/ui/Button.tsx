import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { vars } from "../../theme/tokens.stylex";

// 按钮：胶囊形、扁平实色、无边框无阴影
const styles = stylex.create({
  base: {
    fontSize: 13,
    fontWeight: 600,
    borderRadius: vars.radiusPill,
    paddingInline: 18,
    paddingBlock: 7,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    lineHeight: 1.4,
    userSelect: "none",
    transition: "background-color .1s ease, color .1s ease",
  },
  primary: {
    backgroundColor: vars.colorAccent,
    color: vars.colorAccentFg,
    ":hover": {
      backgroundColor: vars.colorAccentHover,
    },
    ":active": {
      backgroundColor: vars.colorAccentActive,
    },
    ":disabled": { opacity: 0.4, cursor: "default" },
  },
  secondary: {
    backgroundColor: vars.colorBgRaised,
    color: vars.colorFg,
    ":hover": { backgroundColor: vars.colorBgHover },
    ":disabled": { opacity: 0.4, cursor: "default" },
  },
  danger: {
    backgroundColor: vars.colorDangerSoft,
    color: vars.colorDanger,
    ":hover": { backgroundColor: vars.colorDanger, color: "#ffffff" },
    ":disabled": { opacity: 0.4, cursor: "default" },
  },
  small: { paddingInline: 12, paddingBlock: 6, fontSize: 12 },
});

interface Props {
  variant?: "primary" | "secondary" | "danger";
  size?: "md" | "sm";
  disabled?: boolean;
  onClick?: () => void;
  children: ReactNode;
}

export default function Button({
  variant = "secondary",
  size = "md",
  disabled,
  onClick,
  children,
}: Props) {
  return (
    <button
      {...stylex.props(
        styles.base,
        variant === "primary" && styles.primary,
        variant === "secondary" && styles.secondary,
        variant === "danger" && styles.danger,
        size === "sm" && styles.small,
      )}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
