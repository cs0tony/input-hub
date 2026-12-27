import * as stylex from "@stylexjs/stylex";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  enterLightweight,
  getAppSettings,
  getAutostart,
  quitApp,
  setAutostart,
  updateAppSettings,
  type AppSettings,
} from "../../api/app";
import { applyLanguage, applyTheme, type ThemeMode } from "../../theme/theme";
import { vars } from "../../theme/tokens.stylex";
import Button from "../ui/Button";
import NumberInput from "../ui/NumberInput";
import SelectBox from "../ui/Select";
import Slider from "../ui/Slider";
import Switch from "../ui/Switch";
import { Hint, panelStyles } from "../ui/bits";

const styles = stylex.create({
  // 固定行高 44（主流系统设置样式）：单行设置项不靠 padding 撑间距。行高统一
  // 后标题始终垂直居中、到上下分割线各 12px，与右侧控件（开关/滑杆/按钮）高度无关
  row: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 24,
    minHeight: 44,
  },
  rowText: { display: "flex", flexDirection: "column", gap: 3, maxWidth: 560 },
  rowTitle: { fontSize: 14, fontWeight: 600, color: vars.colorFg },
  card: {
    backgroundColor: vars.colorBgPanel,
    borderRadius: vars.radiusLg,
    // 行高 44 已含上下边缘留白（行内容距卡片边缘 12px），垂直不再叠加 padding
    padding: "0 22px",
    display: "flex",
    flexDirection: "column",
  },
  // 卡片间距 20px：覆盖 page 的 gap 16（stylex.props 同属性后者胜）。
  // 行间分隔带为 12+1+12=25px，跨卡片的内容间距 12+20+12=44px，大于它才分组清晰
  pageGap: { gap: 20 },
});

function SettingRow(props: {
  title: string;
  /** 行为解释类副文案：转原生 title 悬停展示，不再常驻占行（undefined 时 React 省略属性） */
  tip?: string;
  control: React.ReactNode;
}) {
  return (
    <div {...stylex.props(styles.row)}>
      <div {...stylex.props(styles.rowText)} title={props.tip}>
        <span {...stylex.props(styles.rowTitle)}>{props.title}</span>
      </div>
      {props.control}
    </div>
  );
}

export default function AppSettingsPanel() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [autostart, setAutostartState] = useState(false);
  const intervalSaveQueue = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    void (async () => {
      const loaded = await getAppSettings();
      setSettings(loaded);
      setAutostartState(await getAutostart().catch(() => false));
    })();
  }, []);

  async function patch(p: Partial<AppSettings>) {
    const next = await updateAppSettings(p);
    const changed = Object.fromEntries(
      (Object.keys(p) as (keyof AppSettings)[]).map((key) => [key, next[key]]),
    ) as Partial<AppSettings>;
    setSettings((current) => current ? { ...current, ...changed } : next);
    if (p.theme) applyTheme(next.theme as ThemeMode);
    if (p.language) await applyLanguage(next.language);
  }

  function saveInterval(seconds: number) {
    setSettings((current) => current ? { ...current, autoScanIntervalSeconds: seconds } : current);
    const save = intervalSaveQueue.current.then(() => updateAppSettings({ autoScanIntervalSeconds: seconds }));
    intervalSaveQueue.current = save.then(() => {}, () => {});
    void save.then(
      (next) => setSettings((current) => current?.autoScanIntervalSeconds === seconds
        ? { ...current, autoScanIntervalSeconds: next.autoScanIntervalSeconds }
        : current),
      async () => {
        const persisted = await getAppSettings().catch(() => null);
        if (persisted) setSettings((current) => current?.autoScanIntervalSeconds === seconds
          ? { ...current, autoScanIntervalSeconds: persisted.autoScanIntervalSeconds }
          : current);
      },
    );
  }

  if (!settings) {
    return <div {...stylex.props(panelStyles.page)} />;
  }

  const themeOptions = [
    { value: "dark", label: t("settings.themeDark") },
    { value: "light", label: t("settings.themeLight") },
    { value: "system", label: t("settings.themeSystem") },
  ];
  // 13 种语言，label 用各语言自称（i18n/index.ts 同序）
  const languageOptions = [
    { value: "en", label: "English" },
    { value: "zh-CN", label: "简体中文" },
    { value: "zh-TW", label: "繁體中文" },
    { value: "ja", label: "日本語" },
    { value: "ko", label: "한국어" },
    { value: "ru", label: "Русский" },
    { value: "pt-BR", label: "Português (Brasil)" },
    { value: "de", label: "Deutsch" },
    { value: "es", label: "Español" },
    { value: "tr", label: "Türkçe" },
    { value: "it", label: "Italiano" },
    { value: "ar", label: "العربية" },
    { value: "th", label: "ไทย" },
  ];

  return (
    <div {...stylex.props(panelStyles.page, styles.pageGap)}>
      <div {...stylex.props(styles.card)}>
        <SettingRow
          title={t("settings.theme")}
          control={
            <SelectBox
              value={settings.theme}
              options={themeOptions}
              onChange={(v) => void patch({ theme: v as ThemeMode })}
            />
          }
        />
        <hr {...stylex.props(panelStyles.divider)} />
        <SettingRow
          title={t("settings.language")}
          control={
            <SelectBox
              value={settings.language}
              options={languageOptions}
              onChange={(v) => void patch({ language: v })}
            />
          }
        />
      </div>

      <div {...stylex.props(styles.card)}>
        <SettingRow
          title={t("settings.periodicScanDevices")}
          tip={t("settings.periodicScanDevicesHint")}
          control={
            <Switch
              checked={settings.autoScanDevices}
              onCheckedChange={(v) => void patch({ autoScanDevices: v })}
            />
          }
        />
        <hr {...stylex.props(panelStyles.divider)} />
        <SettingRow
          title={t("settings.periodicScanInterval")}
          tip={t("settings.periodicScanIntervalHint")}
          control={
            <div {...stylex.props(panelStyles.row)}>
              <NumberInput
                value={settings.autoScanIntervalSeconds}
                min={3}
                max={300}
                step={1}
                ariaLabel={t("settings.periodicScanInterval")}
                onChange={saveInterval}
              />
              <span {...stylex.props(panelStyles.label)}>{t("settings.lightweightDelayUnit")}</span>
            </div>
          }
        />
      </div>

      <div {...stylex.props(styles.card)}>
        <SettingRow
          title={t("settings.lightweightOnClose")}
          tip={t("settings.lightweightOnCloseHint")}
          control={
            <Switch
              checked={settings.lightweightOnClose}
              onCheckedChange={(v) => void patch({ lightweightOnClose: v })}
            />
          }
        />
        {settings.lightweightOnClose ? (
          <>
            <hr {...stylex.props(panelStyles.divider)} />
            <SettingRow
              title={t("settings.lightweightDelay")}
              control={
                <div {...stylex.props(panelStyles.row)}>
                  <Slider
                    min={0}
                    max={120}
                    step={1}
                    value={settings.lightweightDelaySec}
                    onChange={(v) => setSettings({ ...settings, lightweightDelaySec: v })}
                    onCommit={(v) => void patch({ lightweightDelaySec: v })}
                  />
                  <span style={{ fontSize: 13, color: vars.colorFgDim, width: 44 }}>
                    {settings.lightweightDelaySec} {t("settings.lightweightDelayUnit")}
                  </span>
                </div>
              }
            />
          </>
        ) : (
          // 关闭态提示也要包进固定行高的 row，否则纯文本会紧贴上下分割线
          <div {...stylex.props(styles.row)}>
            <Hint>{t("settings.lightweightOffHint")}</Hint>
          </div>
        )}
        <hr {...stylex.props(panelStyles.divider)} />
        <SettingRow
          title={t("settings.lightweight")}
          control={
            <Button onClick={() => void enterLightweight().catch(() => void 0)}>
              {t("settings.enterNow")}
            </Button>
          }
        />
      </div>

      <div {...stylex.props(styles.card)}>
        <SettingRow
          title={t("settings.autostart")}
          control={
            <Switch
              checked={autostart}
              onCheckedChange={async (v) => {
                const now = await setAutostart(v).catch(() => v);
                setAutostartState(now);
              }}
            />
          }
        />
        <hr {...stylex.props(panelStyles.divider)} />
        {/* 退出按钮沿用本面板 row（固定行高 44）：若换成无行高的 panelStyles.row，
            按钮会紧贴上方的分割线 */}
        <div {...stylex.props(styles.row)}>
          <Button variant="danger" onClick={() => void quitApp()}>
            {t("common.quit")}
          </Button>
        </div>
      </div>
    </div>
  );
}
