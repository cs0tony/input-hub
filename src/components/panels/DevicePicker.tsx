import * as stylex from "@stylexjs/stylex";
import { Keyboard as KeyboardIcon, RefreshCw, ShieldAlert } from "lucide-react";
import { listPlugins } from "../../api/plugins";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getAppSettings, openInputMonitoringSettings } from "../../api/app";
import { getDeviceImage } from "../../deviceImages";
import { useAppStore } from "../../store/appStore";
import { vars } from "../../theme/tokens.stylex";
import Button from "../ui/Button";
import { Busy, Hint } from "../ui/bits";

// 首页：设备卡片网格
const styles = stylex.create({
  page: {
    flexGrow: 1,
    overflowY: "auto",
    padding: 16,
    display: "flex",
    flexDirection: "column",
    gap: 16,
  },
  // 右内边距 12：页面 padding 16 + 12 = 28，与上方 NavBar 设置齿轮（paddingInline 28）
  // 的右缘对齐，两个 36×36 圆钮上下不错位
  header: {
    display: "flex",
    justifyContent: "flex-end",
    gap: 12,
    paddingInlineEnd: 12,
  },
  refresh: {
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
  grid: {
    display: "flex",
    flexWrap: "wrap",
    gap: 18,
    justifyContent: "center",
    paddingTop: 32,
  },
  card: {
    width: 250,
    backgroundColor: vars.colorBgPanel,
    borderRadius: vars.radiusLg,
    padding: 22,
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: 10,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
    textAlign: "left",
    ":hover": { borderColor: vars.colorAccent },
    ":disabled": { cursor: "default" },
  },
  cardDimmed: { opacity: 0.5 },
  icon: { color: vars.colorFgFaint, marginBlock: 14 },
  // 型号预览图：与图标占位同高，等比缩放居中，不改变卡片布局
  preview: {
    width: "100%",
    height: 72,
    objectFit: "contain",
    marginBlock: 14,
    userSelect: "none",
    WebkitUserSelect: "none",
  },
  name: {
    fontSize: 15,
    fontWeight: 700,
    color: vars.colorFg,
    letterSpacing: "0.02em",
  },
  meta: { fontSize: 11, color: vars.colorFgDim },
  bleHint: {
    fontSize: 11,
    lineHeight: 1.5,
    color: vars.colorWarning,
    marginTop: 2,
  },
  cardBle: {
    ":hover": { borderColor: "transparent" },
  },
  footer: { display: "flex", justifyContent: "center", paddingBlock: 16 },
  permCard: {
    maxWidth: 560,
    marginInline: "auto",
    marginTop: 20,
    display: "flex",
    flexDirection: "column",
    gap: 12,
    padding: "18px 22px",
    backgroundColor: vars.colorBgPanel,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorWarning,
    borderRadius: vars.radiusLg,
  },
  permTitle: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    fontSize: 14,
    fontWeight: 700,
    color: vars.colorWarning,
  },
  permText: {
    fontSize: 12,
    lineHeight: 1.7,
    color: vars.colorFgDim,
  },
  permActions: { display: "flex", gap: 10 },
  emptyState: {
    flexGrow: 1,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  emptyText: {
    fontSize: 24,
    fontWeight: 400,
    marginTop: -88,
    color: vars.colorFg,
    textAlign: "center",
  },
  emptyHint: {
    fontSize: 13,
    color: vars.colorFgDim,
    textAlign: "center",
  },
});

function hex4(v: number) {
  return v.toString(16).padStart(4, "0");
}

// 卡片媒体区：命中型号预览图则渲染产品图（加载失败回落图标），未命中保持图标占位
function CardImage({ profileId }: { profileId: string }) {
  const src = getDeviceImage(profileId);
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return <KeyboardIcon size={72} strokeWidth={1} {...stylex.props(styles.icon)} />;
  }
  return (
    <img src={src} alt="" draggable={false} onError={() => setFailed(true)} {...stylex.props(styles.preview)} />
  );
}

export default function DevicePicker() {
  const { t } = useTranslation();
  const candidates = useAppStore((s) => s.candidates);
  const scanning = useAppStore((s) => s.scanning);
  const connecting = useAppStore((s) => s.connecting);
  const message = useAppStore((s) => s.message);
  const connectFailed = useAppStore((s) => s.connectFailed);
  const lastCandidate = useAppStore((s) => s.lastCandidate);
  const [empty, setEmpty] = useState<boolean | null>(null);
  const openPlugins = useAppStore((s) => s.openPlugins);
  const scan = useAppStore((s) => s.scan);
  const connect = useAppStore((s) => s.connect);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    void Promise.all([listPlugins(), getAppSettings().catch(() => null)])
      .then(([items, settings]) => {
        if (!active) return;
        const noPlugins = !items.some((p) => p.enabled);
        setEmpty(noPlugins);
        if (noPlugins) return;
        void scan();
        if (settings?.autoScanDevices) {
          const seconds = Math.min(300, Math.max(3, settings.autoScanIntervalSeconds));
          timer = setInterval(() => void scan(), seconds * 1000);
        }
      })
      .catch((error) => {
        if (active) {
          setEmpty(false);
          useAppStore.getState().setMessage(String(error));
        }
      });
    return () => {
      active = false;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The ordinal distinguishes identical cards on this scan only. It never
  // selects the HID interface or identifies a saved configuration.
  const pathsByProfile = new Map<string, string[]>();
  for (const { profile, info } of candidates) {
    const paths = pathsByProfile.get(profile.id);
    if (paths) paths.push(info.path);
    else pathsByProfile.set(profile.id, [info.path]);
  }

  return (
    <div {...stylex.props(styles.page)}>
      <div {...stylex.props(styles.header)}>
        <button
          {...stylex.props(styles.refresh)}
          onClick={() => void scan()}
          disabled={scanning || connecting}
          title={scanning ? t("common.scanning") : t("common.refresh")}
        >
          <RefreshCw size={16} />
        </button>
      </div>

      <div {...stylex.props(styles.grid)}>
        {candidates.map((c) => {
          const displayOnly = !c.profile.configurable;
          const paths = pathsByProfile.get(c.profile.id)!;
          const duplicate = paths.length > 1;
          return (
            <button
              key={c.info.path}
              {...stylex.props(styles.card, displayOnly && styles.cardBle, (displayOnly || connecting) && styles.cardDimmed)}
              onClick={() => void connect(c)}
              disabled={displayOnly || connecting || scanning}
              title={displayOnly ? t("picker.bleOnlyHint") : duplicate ? c.info.path : undefined}
            >
              <CardImage profileId={c.profile.id} />
              <div {...stylex.props(styles.name)}>
                {c.profile.name}
                {duplicate && ` #${paths.indexOf(c.info.path) + 1}`}
              </div>
              <div {...stylex.props(styles.meta)}>
                {hex4(c.info.vendorId)}:{hex4(c.info.productId)} · {c.profile.connection.toUpperCase()}
              </div>
              {displayOnly && <div {...stylex.props(styles.bleHint)}>{t("picker.bleOnlyHint")}</div>}
            </button>
          );
        })}
      </div>

      {connectFailed && (
        <div {...stylex.props(styles.permCard)}>
          <div {...stylex.props(styles.permTitle)}>
            <ShieldAlert size={17} />
            {t("picker.permissionTitle")}
          </div>
          <div {...stylex.props(styles.permText)}>{t("picker.permissionHint")}</div>
          <div {...stylex.props(styles.permActions)}>
            <Button onClick={() => void openInputMonitoringSettings().catch(() => void 0)}>
              {t("picker.openSystemSettings")}
            </Button>
            <Button
              variant="primary"
              disabled={!lastCandidate || connecting || scanning}
              onClick={() => lastCandidate && void connect(lastCandidate)}
            >
              {t("picker.retry")}
            </Button>
          </div>
        </div>
      )}

      {candidates.length === 0 && empty !== null && (
        <div {...stylex.props(styles.emptyState)}>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 10,
              alignItems: "center",
            }}
          >
            <span {...stylex.props(styles.emptyText)}>{t(empty ? "plugins.empty" : "picker.empty")}</span>
            <span {...stylex.props(styles.emptyHint)}>{t(empty ? "plugins.help" : "picker.emptyHint")}</span>
            {empty && (
              <>
                <Button variant="primary" onClick={() => openPlugins("community")}>
                  {t("plugins.browse")}
                </Button>
                <Button onClick={() => openPlugins("installed", true)}>{t("plugins.local")}</Button>
              </>
            )}
          </div>
        </div>
      )}
      <div {...stylex.props(styles.footer)}>
        {connecting && <Busy>{t("common.connecting")}</Busy>}
        {message && <Hint>{message}</Hint>}
      </div>
    </div>
  );
}
