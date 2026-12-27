import * as stylex from "@stylexjs/stylex";
import { Activity, HardDrive, Keyboard, Lightbulb, SquareTerminal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAppStore, type Tab } from "../../store/appStore";
import { vars } from "../../theme/tokens.stylex";

// 设备页左侧图标栏（灯光 / 改键 / 磁轴 / 设备）。
// 全局设置入口在首页顶栏齿轮，不放在这里。
const styles = stylex.create({
  rail: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    width: 64,
    flexShrink: 0,
    padding: "10px 8px",
    gap: 6,
  },
  item: {
    color: vars.colorFgDim,
    width: 42,
    height: 42,
    borderRadius: vars.radiusMd,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    ":hover": { backgroundColor: vars.colorBgHover, color: vars.colorFg },
  },
  itemActive: {
    backgroundColor: vars.colorAccent,
    color: vars.colorAccentFg,
    ":hover": { backgroundColor: vars.colorAccent, color: vars.colorAccentFg },
  },
});

interface Item {
  id: Tab;
  icon: typeof Lightbulb;
  label: string;
}

export default function Sidebar() {
  const { t } = useTranslation();
  const tab = useAppStore((s) => s.tab);
  const setTab = useAppStore((s) => s.setTab);
  const session = useAppStore((s) => s.session);
  if (!session) return null;

  const cap = session.profile.capabilities;
  const items: Array<Item & { disabled?: boolean }> = [
    { id: "light", icon: Lightbulb, label: t("nav.light"), disabled: !cap.lighting },
    { id: "keymap", icon: Keyboard, label: t("nav.keymap") },
    { id: "macros", icon: SquareTerminal, label: t("nav.macros"), disabled: !cap.macros },
    {
      id: "trigger",
      icon: Activity,
      label: t("nav.trigger"),
      disabled: !cap.trigger || !session.profile.magnetic,
    },
    { id: "device", icon: HardDrive, label: t("nav.device") },
  ];

  return (
    <nav {...stylex.props(styles.rail)}>
      {items
        .filter((item) => !item.disabled)
        .map((item) => (
          <button
            key={item.id}
            {...stylex.props(styles.item, tab === item.id && !item.disabled && styles.itemActive)}
            disabled={item.disabled}
            onClick={() => setTab(item.id)}
            title={item.label}
            style={item.disabled ? { opacity: 0.3, cursor: "default" } : undefined}
          >
            <item.icon size={19} />
          </button>
        ))}
    </nav>
  );
}
