import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { ChevronLeft, Settings } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../store/appStore";
import { usePluginStore } from "../../store/pluginStore";
import { vars } from "../../theme/tokens.stylex";
import HubMark from "../HubMark";

// 顶部导航栏（完整横条）：logo + 主菜单切换（设备 / 插件：
// 文字 tab + 激活下划线），右侧设置齿轮与可选的窗口控制键。
// 不承担窗口拖拽 —— macOS 的拖拽由其上方的空白标题栏带负责；
// Windows 下由 TitleBar 传入 dragRegion 在本条上启用原生拖拽。
const styles = stylex.create({
  bar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    height: 56,
    flexShrink: 0,
    backgroundColor: vars.colorBg,
    paddingInline: 28,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: vars.colorBorder,
  },
  // 预设管理页：起始内边距对齐设备页 BottomBar 的 16，使两处返回按钮的箭头都落在距左边缘 22px
  barProfiles: { paddingInlineStart: 16 },
  left: {
    display: "flex",
    alignItems: "center",
    height: "100%",
    flexGrow: 1,
    minWidth: 0,
  },
  logo: {
    display: "inline-flex",
    alignItems: "center",
    flexShrink: 0,
  },
  tabs: {
    display: "flex",
    alignItems: "stretch",
    alignSelf: "stretch",
    gap: 4,
    marginInlineStart: 24,
  },
  tab: {
    color: vars.colorFg,
    fontSize: 14,
    fontWeight: 200,
    paddingInline: 14,
    paddingBlock: 0,
    position: "relative",
    transition: "color .12s ease",
    ":hover": { color: vars.colorAccent },
    // 激活态下方的小短条：默认缩放为 0，激活后展开
    "::after": {
      content: "",
      position: "absolute",
      bottom: 0,
      left: "50%",
      width: 25,
      height: 1,
      backgroundColor: vars.colorAccent,
      transform: "translateX(-50%) scaleX(0)",
      transformOrigin: "center",
      transition: "transform .3s ease",
    },
  },
  tabActive: {
    color: vars.colorAccent,
    fontWeight: 400,
    "::after": { transform: "translateX(-50%) scaleX(1)" },
    ":hover": {
      color: vars.colorAccent,
      "::after": { transform: "translateX(-50%) scaleX(1.6)" },
    },
  },
  updateDot: {
    position: "absolute",
    top: 13,
    insetInlineEnd: 6,
    width: 6,
    height: 6,
    borderRadius: "50%",
    backgroundColor: vars.colorAccent,
  },
  right: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    height: "100%",
    flexShrink: 0,
  },
  gearBtn: {
    color: vars.colorFg,
    width: 36,
    height: 36,
    borderRadius: vars.radiusPill,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    flexShrink: 0,
    transition: "background-color .12s ease, color .12s ease",
    ":hover": { backgroundColor: vars.colorBgHover },
  },
  gearActive: {
    color: vars.colorAccent,
  },
  backBtn: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    color: vars.colorFg,
    fontSize: 13,
    padding: "6px 12px 6px 6px",
    borderRadius: vars.radiusSm,
    cursor: "pointer",
    ":hover": { backgroundColor: vars.colorBgHover, color: vars.colorAccent },
  },
  pageTitle: {
    fontSize: 14,
    fontWeight: 600,
    color: vars.colorFg,
    marginInlineStart: 8,
  },
});

interface Props {
  /** Windows 复合栏：在本条上启用 data-tauri-drag-region 原生拖拽 */
  dragRegion?: boolean;
  /** 追加到齿轮右侧的内容（Windows 的三大键） */
  trailing?: ReactNode;
  /** 极简模式（设备详情页）：只保留 logo + trailing，不渲染菜单 tab 与齿轮 */
  minimal?: boolean;
}

export default function NavBar({ dragRegion = false, trailing, minimal = false }: Props) {
  const { t } = useTranslation();
  const tab = useAppStore((s) => s.tab);
  const setTab = useAppStore((s) => s.setTab);
  const session = useAppStore((s) => s.session);
  const openPlugins = useAppStore((s) => s.openPlugins);
  const connecting = useAppStore((s) => s.connecting);
  const hasUpdates = usePluginStore((s) => s.hasUpdates);

  const inSettings = tab === "settings";
  const inProfiles = tab === "profiles";
  const backTarget = session ? (session.profile.capabilities.lighting ? "light" : "keymap") : "home";

  if (minimal) {
    return (
      <div {...stylex.props(styles.bar)} {...(dragRegion ? { "data-tauri-drag-region": true } : null)}>
        <div {...stylex.props(styles.left)}>
          <span {...stylex.props(styles.logo)} title="Input Hub">
            <HubMark />
          </span>
        </div>
        <div {...stylex.props(styles.right)} data-no-drag>
          {trailing}
        </div>
      </div>
    );
  }

  if (inProfiles) {
    return (
      <div {...stylex.props(styles.bar, styles.barProfiles)}>
        <div {...stylex.props(styles.left)}>
          <button {...stylex.props(styles.backBtn)} data-no-drag onClick={() => setTab(backTarget)}>
            <ChevronLeft size={17} />
            {t("nav.back")}
          </button>
          <span {...stylex.props(styles.pageTitle)}>{t("profile.title")}</span>
        </div>
        <div {...stylex.props(styles.right)} data-no-drag>
          {trailing}
        </div>
      </div>
    );
  }

  return (
    <div {...stylex.props(styles.bar)} {...(dragRegion ? { "data-tauri-drag-region": true } : null)}>
      <div {...stylex.props(styles.left)}>
        <span {...stylex.props(styles.logo)} title="Input Hub">
          <HubMark />
        </span>
        <div {...stylex.props(styles.tabs)}>
          <button
            {...stylex.props(styles.tab, tab === "home" && styles.tabActive)}
            onClick={() => setTab(backTarget)}
          >
            {t("nav.device")}
          </button>
          <button
            {...stylex.props(styles.tab, tab === "plugins" && styles.tabActive)}
            disabled={connecting || !!session}
            onClick={() => { if (tab !== "plugins") openPlugins(); }}
          >
            {t("nav.plugins")}
            {hasUpdates && <span {...stylex.props(styles.updateDot)} aria-hidden />}
          </button>
        </div>
      </div>
      <div {...stylex.props(styles.right)} data-no-drag>
        <button
          {...stylex.props(styles.gearBtn, inSettings && styles.gearActive)}
          onClick={() => setTab(inSettings ? backTarget : "settings")}
          title={t("nav.settings")}
        >
          <Settings size={18} />
        </button>
        {trailing}
      </div>
    </div>
  );
}
