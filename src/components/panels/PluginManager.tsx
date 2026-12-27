import { useEffect, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import * as Select from "@radix-ui/react-select";
import { useTranslation } from "react-i18next";
import { ChevronDown, FolderOpen, Github, PackageOpen, Plus, Puzzle, RefreshCw, Trash2 } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  cancelPlugin, changePlugin, checkPluginUpdates, confirmPlugin, installPlugin, listPlugins, previewPlugin,
  type PluginInfo, type PluginPreview,
} from "../../api/plugins";
import { useAppStore } from "../../store/appStore";
import { usePluginStore } from "../../store/pluginStore";
import Button from "../ui/Button";
import ConfirmDialog, { Dialog, PromptDialog } from "../ui/Dialog";
import Switch from "../ui/Switch";
import { Busy, Hint, panelStyles } from "../ui/bits";
import { vars } from "../../theme/tokens.stylex";
import PluginCommunity from "./PluginCommunity";
import PluginDetails, { groupModels, RepositoryLink } from "./PluginDetails";

const styles = stylex.create({
  page: { minHeight: 0, paddingInline: 28, paddingTop: 24, gap: 20 },
  heading: { margin: 0, fontSize: 23, fontWeight: 600 },
  toolbar: { display: "flex", alignItems: "center", flexWrap: "wrap", justifyContent: "space-between", gap: 12 },
  tabs: {
    display: "inline-flex", padding: 4, backgroundColor: vars.colorBgPanel,
    borderRadius: vars.radiusPill, flexWrap: "wrap", gap: 4,
  },
  tab: {
    padding: "7px 18px", borderRadius: vars.radiusPill, fontSize: 13, color: vars.colorFgDim,
    ":hover": { color: vars.colorFg },
  },
  active: { color: vars.colorFg, backgroundColor: vars.colorBgHover, fontWeight: 600 },
  count: { fontVariantNumeric: "tabular-nums", fontSize: 12, marginInlineStart: 7 },
  add: {
    display: "inline-flex", alignItems: "center", gap: 6, padding: "7px 16px", lineHeight: 1.4,
    fontSize: 13, fontWeight: 600, borderRadius: vars.radiusPill,
    color: vars.colorAccentFg, backgroundColor: vars.colorAccent,
    ":hover": { backgroundColor: vars.colorAccentHover }, ":disabled": { opacity: 0.45, cursor: "default" },
  },
  menu: {
    zIndex: 180, backgroundColor: vars.colorBgPanel, borderRadius: vars.radiusMd, padding: 6,
    minWidth: 180, borderWidth: 1, borderStyle: "solid", borderColor: vars.colorBorderStrong,
  },
  option: {
    display: "flex", gap: 10, alignItems: "center", fontSize: 13, padding: "10px 12px",
    borderRadius: vars.radiusSm, color: vars.colorFg, cursor: "pointer", outline: "none",
  },
  empty: {
    display: "flex", flexDirection: "column", alignItems: "center", gap: 14, textAlign: "center",
    margin: "auto", paddingBottom: 72, fontSize: 18,
  },
  muted: { color: vars.colorFgDim },
  list: { display: "flex", flexDirection: "column", gap: 12 },
  card: { display: "flex", flexDirection: "row", alignItems: "center", gap: 16, flexWrap: "wrap" },
  icon: {
    backgroundColor: vars.colorBgRaised, borderRadius: vars.radiusMd, color: vars.colorAccent,
    display: "flex", alignItems: "center", justifyContent: "center", width: 48, height: 48, flexShrink: 0,
  },
  description: { flex: "1 1 260px", minWidth: 0, display: "flex", gap: 6, alignItems: "flex-start", flexDirection: "column" },
  name: {
    display: "flex", alignItems: "baseline", gap: 8, fontSize: 15, lineHeight: 1.5, padding: 0, maxWidth: "100%",
    flexWrap: "wrap", textAlign: "start", overflowWrap: "anywhere", ":hover": { color: vars.colorAccent },
  },
  summary: {
    fontSize: 12, color: vars.colorFgDim, padding: 0, textAlign: "start", maxWidth: "100%",
    whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", ":hover": { color: vars.colorAccent },
  },
  controls: { marginInlineStart: "auto", display: "flex", alignItems: "center", gap: 16 },
  trash: {
    display: "flex", alignItems: "center", justifyContent: "center", width: 32, height: 32,
    borderRadius: vars.radiusPill, color: vars.colorFgDim,
    ":hover": { color: vars.colorDanger, backgroundColor: vars.colorDangerSoft },
    ":disabled": { opacity: 0.45, cursor: "default" },
  },
  error: { fontSize: 13, color: vars.colorDanger, overflowWrap: "anywhere", whiteSpace: "pre-line" },
  alert: {
    position: "sticky", top: 0, zIndex: 1, padding: "12px 16px",
    backgroundColor: vars.colorBgPanel, borderRadius: vars.radiusMd, maxHeight: "25vh", overflowY: "auto", flexShrink: 0,
  },
});

type Pending =
  | { mode: "github" }
  | { mode: "details"; plugin: PluginInfo }
  | { mode: "remove"; plugin: PluginInfo }
  | { mode: "preview"; preview: PluginPreview }
  | { mode: "replace"; name: string; path: string };

function InstallMenu({ disabled, onSelect }: { disabled: boolean; onSelect: (value: string) => void }) {
  const { t } = useTranslation();
  const local = useAppStore((s) => s.pluginLocalMenu);
  const [expanded, setExpanded] = useState(local);
  const options = [
    { key: "github", icon: Github },
    { key: "package", icon: PackageOpen },
    { key: "folder", icon: FolderOpen },
  ];
  return (
    <Select.Root value="" open={expanded} onOpenChange={setExpanded} onValueChange={onSelect} disabled={disabled}>
      <Select.Trigger {...stylex.props(styles.add)}>
        <Plus size={16} /> {t("plugins.add")} <ChevronDown size={14} />
      </Select.Trigger>
      <Select.Portal>
        <Select.Content position="popper" align="end" sideOffset={6} className={stylex.props(styles.menu).className + " ih-menu"}>
          <Select.Viewport>
            {options.map(({ key, icon: Icon }) => (
              <Select.Item value={key} key={key} {...stylex.props(styles.option)}>
                <Icon size={16} />
                <Select.ItemText>{t(`plugins.${key}`)}</Select.ItemText>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

export default function PluginManager() {
  const { t } = useTranslation();
  const tab = useAppStore((s) => s.pluginTab);
  const setTab = useAppStore((s) => s.setPluginTab);
  const session = useAppStore((s) => s.session);
  const scan = useAppStore((s) => s.scan);
  const revision = usePluginStore((s) => s.revision);
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [repository, setRepository] = useState("");
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const download = useRef(0);
  const token = useRef<string | null>(null);
  const listing = useRef(0);
  const disabled = busy || downloading || !!session;

  async function refresh() {
    const id = ++listing.current;
    const items = await listPlugins();
    if (listing.current === id) setPlugins(items);
  }
  useEffect(() => {
    void refresh().catch((e) => setError(String(e)));
  }, [revision]);

  function release() {
    download.current++;
    if (token.current) void cancelPlugin(token.current).catch(() => {});
    token.current = null;
  }
  useEffect(() => release, []);

  function close() {
    release();
    setDownloading(false);
    setPending(null);
  }

  async function preview(repo: string, expectedId?: string) {
    if (disabled || !repo.trim()) return;
    const id = ++download.current;
    setDownloading(true);
    setError("");
    setNotice("");
    try {
      const result = await previewPlugin(repo.trim(), expectedId);
      if (id !== download.current) {
        void cancelPlugin(result.token).catch(() => {});
        return;
      }
      token.current = result.token;
      setPending({ mode: "preview", preview: result });
    } catch (e) {
      if (id !== download.current) return;
      const message = e instanceof Error ? e.message : String(e);
      setError(message.startsWith("UNSUPPORTED:") ? t("plugins.incompatible") : message);
      if (pending?.mode !== "github") setPending(null);
    } finally {
      if (id === download.current) setDownloading(false);
    }
  }

  async function run(action: () => Promise<void | false>) {
    if (disabled) return;
    setBusy(true);
    setPending(null);
    setError("");
    setNotice("");
    try {
      if (await action() !== false) {
        useAppStore.setState({ candidates: [], lastCandidate: null, connectFailed: false, message: "" });
        await refresh();
        await scan();
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function select(source: string) {
    setError("");
    setNotice("");
    if (source === "github") {
      setRepository("");
      setPending({ mode: "github" });
      return;
    }
    try {
      const path = await open(source === "folder" ? { directory: true } :
        { filters: [{ name: t("plugins.package"), extensions: ["zip", "ihplugin"] }] });
      if (typeof path !== "string") return;
      await run(async () => {
        try {
          await installPlugin(path);
        } catch (e) {
          if (!String(e).startsWith("EXISTS:")) throw e;
          const id = String(e).slice(7);
          setPending({ mode: "replace", path, name: plugins?.find((p) => p.id === id)?.name ?? id });
          return false as const;
        }
      });
    } catch (e) {
      setError(String(e));
    }
  }

  function check() {
    void run(async () => {
      const errors = await checkPluginUpdates(true);
      if (errors.length) setError(errors.join("\n"));
      else setNotice(t(usePluginStore.getState().hasUpdates ? "plugins.available" : "plugins.current"));
      return false as const;
    });
  }

  const installed = tab === "installed";
  const details = pending?.mode === "details" ? pending.plugin : null;
  return (
    <section {...stylex.props(panelStyles.page, styles.page)}>
      <h1 {...stylex.props(styles.heading)}>{t("nav.plugins")}</h1>
      <div {...stylex.props(styles.toolbar)}>
        <div {...stylex.props(styles.tabs)}>
          {(["installed", "community"] as const).map((value) => (
            <button
              key={value} aria-pressed={tab === value}
              {...stylex.props(styles.tab, tab === value && styles.active)}
              onClick={() => { setTab(value); setError(""); setNotice(""); }}
            >
              {t(`plugins.${value}`)}
              {value === "installed" && plugins && <span {...stylex.props(styles.count)}>{plugins.length}</span>}
            </button>
          ))}
        </div>
        <div {...stylex.props(panelStyles.row)}>
          {installed && plugins?.some((p) => p.origin) && (
            <Button disabled={disabled} onClick={check}><RefreshCw size={15} /> {t("plugins.check")}</Button>
          )}
          <InstallMenu disabled={disabled} onSelect={select} />
        </div>
      </div>

      {session && <Hint>{t("plugins.closeDevice")}</Hint>}
      {busy && <Busy>{t("common.loading")}</Busy>}
      {notice && <div role="status"><Hint>{notice}</Hint></div>}
      {error && pending?.mode !== "github" && <div role="alert" {...stylex.props(styles.error, styles.alert)}>{error}</div>}

      {!installed ? (
        <PluginCommunity
          plugins={plugins ?? []} disabled={disabled}
          onSelect={(repo, current) => {
            if (current && !current.origin?.updateAvailable) setPending({ mode: "details", plugin: current });
            else void preview(repo, current?.id);
          }}
        />
      ) : plugins === null ? (
        !error && <Busy>{t("common.loading")}</Busy>
      ) : !plugins.length ? (
        <div {...stylex.props(styles.empty)}>
          <Puzzle size={52} strokeWidth={1.3} {...stylex.props(styles.muted)} />
          {t("plugins.empty")}
          <Hint>{t("plugins.help")}</Hint>
          <Button onClick={() => setTab("community")}>{t("plugins.browse")}</Button>
        </div>
      ) : (
        <div {...stylex.props(styles.list)}>
          {plugins.map((plugin) => {
            const { id, name, origin } = plugin;
            const groups = groupModels(plugin);
            const show = () => setPending({ mode: "details", plugin });
            return (
              <article key={id} {...stylex.props(panelStyles.card, styles.card)}>
                <div {...stylex.props(styles.icon)}><Puzzle size={24} /></div>
                <div {...stylex.props(styles.description)}>
                  <button {...stylex.props(styles.name)} onClick={show} title={t("plugins.details")}>
                    <strong>{name}</strong><Hint>{plugin.version}</Hint>
                  </button>
                  {origin ? <RepositoryLink repository={origin.repository} /> : <Hint>{t("plugins.sourceLocal")} · {id}</Hint>}
                  {plugin.error ? (
                    <span {...stylex.props(styles.error)}>{plugin.error}</span>
                  ) : (
                    <button {...stylex.props(styles.summary)} onClick={show}>
                      {t("plugins.models", { count: groups.length })} · {groups.map((g) => g[0].name).join(" · ")}
                    </button>
                  )}
                </div>
                <div {...stylex.props(styles.controls)}>
                  {origin?.updateAvailable && (
                    <Button size="sm" variant="primary" disabled={disabled} onClick={() => void preview(origin.repository, id)}>
                      {t("plugins.upgrade")}
                    </Button>
                  )}
                  <label title={name + " · " + t(plugin.enabled ? "common.enabled" : "common.disabled")}>
                    <Switch
                      disabled={disabled || !!plugin.error} checked={plugin.enabled}
                      onCheckedChange={(v) => void run(() => changePlugin(id, v ? "enable" : "disable"))}
                    />
                  </label>
                  <button
                    {...stylex.props(styles.trash)} title={t("plugins.uninstall")} disabled={disabled}
                    onClick={() => setPending({ mode: "remove", plugin })}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {pending?.mode === "github" ? (
        <PromptDialog
          open onOpenChange={close} title={t("plugins.github")} description={t("plugins.fromRepo")}
          value={repository} onValueChange={setRepository} placeholder="owner/repo"
          busy={downloading} error={error} maxLength={250}
          confirmLabel={t(downloading ? "plugins.download" : "plugins.preview")}
          cancelLabel={t("common.cancel")} onConfirm={() => void preview(repository)}
        />
      ) : downloading ? (
        <Dialog open title={t("plugins.download")} onOpenChange={close}
          footer={<Button onClick={close}>{t("common.cancel")}</Button>} />
      ) : details ? (
        <PluginDetails plugin={details} onClose={close} footer={<Button onClick={close}>{t("common.close")}</Button>} />
      ) : pending?.mode === "preview" ? (
        <PluginDetails plugin={pending.preview.plugin} replaces={pending.preview.replaces} onClose={close} footer={
          <>
            <Button onClick={close}>{t("common.cancel")}</Button>
            <Button variant="primary" disabled={disabled} onClick={() => {
              token.current = null;
              void run(() => confirmPlugin(pending.preview.token));
            }}>
              {t(pending.preview.replaces === null ? "plugins.install" : "plugins.upgrade")}
            </Button>
          </>
        } />
      ) : (pending?.mode === "remove" || pending?.mode === "replace") && (
        <ConfirmDialog
          open onOpenChange={close} danger={pending.mode === "remove"}
          title={t(pending.mode === "remove" ? "plugins.uninstall" : "plugins.update")}
          body={t(pending.mode === "remove" ? "plugins.confirmRemove" : "plugins.confirmUpdate", {
            name: pending.mode === "remove" ? pending.plugin.name : pending.name,
          })}
          confirmLabel={t(pending.mode === "remove" ? "plugins.uninstall" : "plugins.update")}
          cancelLabel={t("common.cancel")}
          onConfirm={() => void run(() => pending.mode === "remove"
            ? changePlugin(pending.plugin.id, "remove")
            : installPlugin(pending.path, true))}
        />
      )}
    </section>
  );
}
