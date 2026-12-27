import { useState, type ReactNode } from "react";
import * as stylex from "@stylexjs/stylex";
import { useTranslation } from "react-i18next";
import { ExternalLink, Github, ShieldAlert } from "lucide-react";
import { openRepository, type PluginInfo } from "../../api/plugins";
import { vars } from "../../theme/tokens.stylex";
import { Dialog, dialogStyles } from "../ui/Dialog";
import { panelStyles } from "../ui/bits";

const styles = stylex.create({
  source: {
    display: "inline-flex", gap: 6, padding: 0, alignItems: "center",
    minWidth: 0, maxWidth: "100%", fontSize: 12, color: vars.colorFgDim, overflowWrap: "anywhere",
    ":hover": { color: vars.colorAccent },
  },
  info: { display: "flex", flexDirection: "column", gap: 14, fontSize: 13, overflowWrap: "anywhere" },
  title: { display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap", fontSize: 16 },
  version: { fontSize: 13, color: vars.colorAccent },
  text: { fontSize: 13, lineHeight: 1.6, whiteSpace: "pre-wrap" },
  grid: { display: "flex", flexDirection: "column", gap: 8 },
  row: { display: "flex", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: 8 },
  connections: { display: "flex", flexWrap: "wrap", gap: 8 },
  connection: {
    padding: "4px 8px", backgroundColor: vars.colorBgRaised, borderRadius: vars.radiusSm, fontSize: 12,
  },
  warn: { color: vars.colorWarning },
  notice: { display: "flex", gap: 10, alignItems: "flex-start", lineHeight: 1.6 },
  shield: { color: vars.colorWarning, flexShrink: 0, marginTop: 2 },
});

export function RepositoryLink({ repository }: { repository: string }) {
  const [error, setError] = useState("");
  return (
    <>
      <button
        {...stylex.props(styles.source)}
        onClick={() => {
          setError("");
          void openRepository(repository).catch((e) => setError(String(e)));
        }}
      >
        <Github size={14} /> {repository} <ExternalLink size={12} />
      </button>
      {error && <div role="alert" {...stylex.props(dialogStyles.error)}>{error}</div>}
    </>
  );
}

export function groupModels(plugin: PluginInfo) {
  const groups = new Map<string, PluginInfo["devices"]>();
  for (const device of plugin.devices) {
    const group = groups.get(device.group);
    if (group) group.push(device);
    else groups.set(device.group, [device]);
  }
  return [...groups.values()];
}

function connections(devices: PluginInfo["devices"]) {
  const counts = new Map<string, { name: string; configurable: boolean; count: number }>();
  for (const { connection, configurable } of devices) {
    const name = connection === "dongle" ? "2.4 GHz" : connection === "bluetooth" ? "Bluetooth" : connection.toUpperCase();
    const key = `${connection}:${configurable}`;
    counts.set(key, { name, configurable, count: (counts.get(key)?.count ?? 0) + 1 });
  }
  return [...counts];
}

interface Props {
  plugin: PluginInfo;
  replaces?: string | null;
  footer: ReactNode;
  onClose: () => void;
}

export default function PluginDetails({ plugin, replaces, footer, onClose }: Props) {
  const { t } = useTranslation();
  const groups = groupModels(plugin);
  const { origin } = plugin;
  const preview = replaces !== undefined;
  const title = !preview ? "plugins.details" : replaces === null ? "plugins.add" : "plugins.upgrade";
  return (
    <Dialog open onOpenChange={onClose} title={t(title)} size="lg" footer={footer}>
      <div {...stylex.props(styles.info)}>
        <div>
          <div {...stylex.props(styles.title)}>
            <strong>{plugin.name}</strong>
            <span {...stylex.props(styles.version)}>{replaces && replaces + " → "}{plugin.version}</span>
          </div>
          <span {...stylex.props(panelStyles.hint)}>{plugin.id}</span>
        </div>
        <div {...stylex.props(styles.row)}>
          {origin ? <RepositoryLink repository={origin.repository} /> : t("plugins.sourceLocal")}
          {origin && <span {...stylex.props(panelStyles.hint)}>{origin.tag || origin.commit?.slice(0, 10)}</span>}
        </div>
        {plugin.description && <div {...stylex.props(styles.text)}>{plugin.description}</div>}
        {plugin.error && <div {...stylex.props(dialogStyles.error)}>{plugin.error}</div>}
        {groups.length > 0 && (
          <div {...stylex.props(styles.grid)}>
            <strong>{t("plugins.models", { count: groups.length })}</strong>
            <hr {...stylex.props(panelStyles.divider)} />
            {groups.map((devices) => (
              <div key={devices[0].group} {...stylex.props(styles.row)}>
                <span>{devices[0].name}</span>
                <div {...stylex.props(styles.connections)}>
                  {connections(devices).map(([key, { name, configurable, count }]) => (
                    <span key={key} {...stylex.props(styles.connection, !configurable && styles.warn)}>
                      {name}{!configurable && " · " + t("plugins.detection")}
                      {count > 1 && " × " + count}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {preview && (
          <div {...stylex.props(styles.notice)}>
            <ShieldAlert size={17} {...stylex.props(styles.shield)} />
            {t("plugins.trust")}
          </div>
        )}
      </div>
    </Dialog>
  );
}
