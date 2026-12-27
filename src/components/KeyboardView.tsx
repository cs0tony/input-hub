import type { ReactNode } from "react";
import * as stylex from "@stylexjs/stylex";
import { useTranslation } from "react-i18next";
import type { NormalizedKey, NormalizedLayout } from "../layouts";
import { shiftedKeyName } from "../keycodes";
import { vars } from "../theme/tokens.stylex";
import { getDeviceImage } from "../deviceImages";

const styles = stylex.create({
  board: { position: "relative", margin: "4px auto" },
  key: {
    position: "absolute",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: vars.radiusSm,
    backgroundColor: vars.colorKeyBg,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorBorder,
    fontSize: 11,
    color: vars.colorFgDim,

    overflow: "visible",

    wordBreak: "break-all",
    overflowWrap: "anywhere",
    padding: 2,

    userSelect: "none",
    WebkitUserSelect: "none",
    ":hover": { borderColor: vars.colorBorderStrong },
  },
  keySelected: {
    borderColor: vars.colorAccent,
    boxShadow: `inset 0 0 0 1px ${vars.colorAccent}`,
    color: vars.colorFg,
  },

  hotspot: (selected: boolean) => ({
    position: "absolute",
    appearance: "none",
    border: "none",
    backgroundColor: selected ? vars.colorAccentSoft : "transparent",

    boxShadow: selected ? `inset 0 0 0 1px ${vars.colorAccent}` : "none",
    borderRadius: 7,
    cursor: "pointer",
    padding: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    outline: "none",

    overflow: "visible",

    userSelect: "none",
    WebkitUserSelect: "none",
    ":hover": { boxShadow: "inset 0 0 0 2px rgba(255, 255, 255, 0.55)" },
  }),

  hotspotLabel: (selected: boolean) => ({
    fontSize: 10,
    lineHeight: 1.15,
    textAlign: "center",
    color: selected ? vars.colorAccent : "#1a1a1a",
    textShadow: "0 1px 2px rgba(255, 255, 255, 0.85)",
    overflowWrap: "anywhere",
    wordBreak: "break-all",
    overflow: "visible",
    padding: 1,

    userSelect: "none",
    WebkitUserSelect: "none",
  }),

  hotspotWithIcon: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexWrap: "wrap",

    overflow: "visible",
  },

  hotspotIcon: {
    display: "inline-flex",
    filter: "drop-shadow(0 1px 2px rgba(255, 255, 255, 0.85))",
    userSelect: "none",
    WebkitUserSelect: "none",
  },
  empty: {
    color: vars.colorFgFaint,
    fontSize: 13,
    padding: 24,
    textAlign: "center",
  },
});

interface Props {
  layout: NormalizedLayout | null;
  keyColor?: (key: NormalizedKey) => string | undefined;
  keyLabel?: (key: NormalizedKey) => string | undefined;
  keyIcon?: (key: NormalizedKey) => ReactNode;
  selectedKey?: number | null;
  onKeyClick?: (key: NormalizedKey) => void;
  onKeyContext?: (key: NormalizedKey, at: { x: number; y: number }) => void;
  profileId?: string;
}

export default function KeyboardView({
  layout,
  keyColor,
  keyLabel,
  keyIcon,
  selectedKey,
  onKeyClick,
  onKeyContext,
  profileId,
}: Props) {
  const { t } = useTranslation();
  if (!layout) {
    return <div {...stylex.props(styles.empty)}>{t("keymap.noLayout")}</div>;
  }
  const image = profileId && layout.bg ? getDeviceImage(profileId, true) : null;
  if (image && layout.bg) {
    const { width: bw, height: bh } = layout.bg;

    return (
      <div
        {...stylex.props(styles.board)}
        style={{ width: "100%", maxWidth: Math.min(bw, 885), margin: "0 auto" }}
      >
        <div style={{ position: "relative" }}>
          <img
            src={image}
            alt={profileId}
            draggable={false}
            style={{
              width: "100%",
              height: "auto",
              display: "block",
              userSelect: "none",
              WebkitUserSelect: "none",
            }}
          />
          {layout.keys.map((k, i) => {
            const selected = selectedKey === k.index;

            const label = keyLabel?.(k) ?? shiftedKeyName(k.name);
            const icon = keyIcon?.(k);

            const painted = keyColor?.(k);

            const hotspot = stylex.props(styles.hotspot(selected));

            const labelProps = stylex.props(
              styles.hotspotLabel(selected),
              icon !== undefined && styles.hotspotWithIcon,
            );
            return (
              <button
                key={`${k.index}-${i}`}
                type="button"
                {...hotspot}
                title={`${k.name} · index=${k.index}`}
                style={{
                  ...hotspot.style,
                  left: `${(k.x / bw) * 100}%`,
                  top: `${(k.y / bh) * 100}%`,
                  width: `${(k.w / bw) * 100}%`,
                  height: `${(k.h / bh) * 100}%`,
                }}
                onClick={() => onKeyClick?.(k)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onKeyContext?.(k, { x: e.clientX, y: e.clientY });
                }}
              >
                <span
                  {...labelProps}
                  style={{
                    ...labelProps.style,

                    ...(painted && !selected ? { color: painted } : null),
                  }}
                >
                  {icon !== undefined ? (
                    <span {...stylex.props(styles.hotspotIcon)}>{icon}</span>
                  ) : null}
                  {icon !== undefined && label !== "" ? (
                    <span style={{ marginLeft: 2 }}>{label}</span>
                  ) : (
                    label
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }
  const bw = layout.widthUnits;
  const bh = layout.heightUnits;
  return (
    <div
      {...stylex.props(styles.board)}
      style={{
        width: "100%",
        maxWidth: Math.min(885, bw * 44),
        aspectRatio: `${bw} / ${bh}`,
      }}
    >
      {layout.keys.map((k, i) => {
        const selected = selectedKey === k.index;
        const bg = keyColor?.(k);

        const label = keyLabel?.(k) ?? shiftedKeyName(k.name);
        const icon = keyIcon?.(k);
        return (
          <button
            key={`${k.index}-${i}`}
            {...stylex.props(styles.key, selected && styles.keySelected)}
            style={{
              left: `calc(${k.x / bw * 100}% + 2px)`,
              top: `calc(${k.y / bh * 100}% + 2px)`,
              width: `calc(${k.w / bw * 100}% - 4px)`,
              height: `calc(${k.h / bh * 100}% - 4px)`,
              backgroundColor: bg,
            }}
            onClick={() => onKeyClick?.(k)}
            onContextMenu={(e) => {
              if (!onKeyContext) return;
              e.preventDefault();
              onKeyContext(k, { x: e.clientX, y: e.clientY });
            }}
            title={`${k.name} · index=${k.index}`}
            type="button"
          >
            <span style={{ color: bg ? "#111" : undefined }}>{icon}{label}</span>
          </button>
        );
      })}
    </div>
  );
}
