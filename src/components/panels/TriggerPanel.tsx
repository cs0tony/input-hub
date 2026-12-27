import * as stylex from "@stylexjs/stylex";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  endCalibration, readAnyCalibration, readPollRate, readTravel, readTrigger, readTriggerPage,
  resetTrigger, setCalibration, startCalibration, writePollRate, writeTrigger, writeTriggerPage,
  type ConnectResult,
} from "../../api/device";
import { getLayout, type NormalizedKey, type NormalizedLayout } from "../../layouts";
import { activeSlot, useProfileStore } from "../../store/profileStore";
import { vars } from "../../theme/tokens.stylex";
import KeyboardView from "../KeyboardView";
import Button from "../ui/Button";
import ScrollArea from "../ui/ScrollArea";
import SelectBox from "../ui/Select";
import Slider from "../ui/Slider";
import { Busy, Hint, panelStyles } from "../ui/bits";
import { encodeTravel, keyTravelsOf, travelOf, triggerConfig, type TriggerConfig } from "./triggerCodec";
import { useProfileBusy } from "./useProfileBusy";

export default function TriggerPanel({ session }: { session: ConnectResult }) {
  const { t } = useTranslation();
  const config = triggerConfig(session.profile.capabilities.trigger);
  const layout = getLayout(session.profile);
  if (!session.profile.magnetic || !config || !layout) return <Hint>{t("keymap.noLayout")}</Hint>;
  return <Triggers key={session.sessionId} session={session} layout={layout} config={config} />;
}

type CalibrationEvent = {
  sessionId: number;
  data: { type: string; status?: "complete" | "pending" | "failed"; mask?: number[] };
};

function Triggers({ session, layout, config }: {
  session: ConnectResult;
  layout: NormalizedLayout;
  config: TriggerConfig;
}) {
  const { t } = useTranslation();
  const id = session.sessionId;
  const { keys } = layout;
  const rates = Object.entries(config.pollRates ?? {});
  const [maxTravel, setMaxTravel] = useState(config.max);
  const [pollRate, setPollRate] = useState(() => useProfileStore.getState().currentProfile?.pollRateHz ?? null);
  const [keyTravels, setKeyTravels] = useState(() =>
    keyTravelsOf(config, keys, useProfileStore.getState().currentProfile?.triggerBytes));
  const [travel, setTravel] = useState(() => {
    const values = new Set(keyTravels.values());
    const [v] = values;
    return values.size === 1 && v >= config.min && v <= config.max
      ? v : Math.min(config.max, Math.max(config.min, 1.5));
  });
  const [selected, setSelected] = useState<NormalizedKey | null>(null);
  const [busy, setBusy] = useState("");
  useProfileBusy(!!busy);
  const [localMsg, setLocalMsg] = useState("");
  const [calibrating, setCalibrating] = useState(false);
  const [mask, setMask] = useState<number[]>([]);
  const calibrationMode = useRef<boolean | null>(null);

  useEffect(() => {
    if (config.calibration !== "mode") return;
    const off = listen<CalibrationEvent>("device-live", ({ payload }) => {
      if (payload.sessionId !== id || payload.data?.type !== "calibration" || calibrationMode.current === null) return;
      if (payload.data.status === "pending") {
        if (Array.isArray(payload.data.mask)) setMask(payload.data.mask);
      } else if (payload.data.status === "complete" || payload.data.status === "failed") {
        calibrationMode.current = null;
        setCalibrating(false);
        setMask([]);
        setLocalMsg(t(payload.data.status === "complete" ? "trigger.calibrateEndMsg" : "common.writeFailed"));
      }
    });
    return () => { void off.then((dispose) => dispose()); };
  }, [config.calibration, id, t]);

  async function triggerPage() {
    const bytes = await readTriggerPage(id, await activeSlot(session));
    if (bytes?.length !== config.size) throw new Error(t("common.readFailed"));
    return bytes;
  }

  async function readTriggers() {
    setBusy(t("trigger.readTravel"));
    try {
      if (config.maxOffsets) {
        const limit = travelOf(await readTravel(id), config.maxOffsets, config.scale);
        if (limit > config.min) {
          const max = Math.min(config.max, limit);
          setMaxTravel(max);
          setTravel((v) => Math.min(max, v));
        }
      }
      let map = new Map<number, number>();
      if (config.strategy === "bitmap") {
        for (const { index } of keys) {
          const data = await readTrigger(id, Math.floor(index / config.columns), index % config.columns);
          map.set(index, travelOf(data, config.readOffsets, config.scale));
        }
      } else {
        map = keyTravelsOf(config, keys, await triggerPage());
      }
      setKeyTravels(map);
      if (rates.length > 0) setPollRate(await readPollRate(id));
      setLocalMsg(t("trigger.readDone", { count: map.size }));
    } catch (e) {
      setLocalMsg(`${t("common.readFailed")}: ${e}`);
    } finally {
      setBusy("");
    }
  }

  async function applyTravel(reset: boolean) {
    setBusy(t(reset ? "trigger.resetTrigger" : "trigger.writeTravel"));
    let sent = false;
    try {
      // Resetting a bitmap uses a separate command. An empty saved mask means reset.
      const bytes = reset ? (config.strategy === "bitmap" ? [] : new Array(config.size).fill(0))
        : encodeTravel(config, keys, travel);
      if (config.strategy === "records") {
        await writeTriggerPage(id, bytes, await activeSlot(session));
      } else if (reset) {
        await resetTrigger(id);
      } else {
        await writeTrigger(id, bytes);
      }
      sent = true;
      setKeyTravels(keyTravelsOf(config, keys, bytes));
      await useProfileStore.getState().recordTriggerChange(session, bytes);
      setLocalMsg(reset ? t("trigger.resetDone") : t("trigger.writeDone", { value: travel.toFixed(2) }));
    } catch (e) {
      setLocalMsg(`${t(sent ? "profile.localSaveFailed" : "common.writeFailed")}: ${e}`);
    } finally {
      setBusy("");
    }
  }

  async function toggleCalibration() {
    setBusy(t(calibrating ? "trigger.calibrateEnd" : "trigger.calibrateStart"));
    let failure = "common.writeFailed";
    try {
      if (config.calibration === "mode") {
        const mode = calibrating ? calibrationMode.current : await readAnyCalibration(id);
        if (mode === null) throw new Error(t("common.readFailed"));
        calibrationMode.current = mode;
        await setCalibration(id, mode, !calibrating);
        // A result event may have arrived while the command was still in flight.
        if (calibrationMode.current === null) return;
        setMask([]);
        setCalibrating(!calibrating);
        setLocalMsg(t(calibrating ? "trigger.calibrateStopSentMsg" : "trigger.calibrateStartSentMsg"));
      } else if (!calibrating) {
        await startCalibration(id);
        setCalibrating(true);
        setLocalMsg(t("trigger.calibrateStartMsg"));
      } else {
        await endCalibration(id);
        setCalibrating(false);
        if (config.strategy === "records") {
          // The firmware just computed new values. Capture those in the current profile.
          failure = "common.readFailed";
          const updated = await triggerPage();
          setKeyTravels(keyTravelsOf(config, keys, updated));
          failure = "profile.localSaveFailed";
          await useProfileStore.getState().recordTriggerChange(session, updated);
        }
        setLocalMsg(t("trigger.calibrateEndMsg"));
      }
    } catch (e) {
      if (!calibrating) calibrationMode.current = null;
      setLocalMsg(`${t(failure)}: ${e}`);
    } finally {
      setBusy("");
    }
  }

  async function changePollRate(code: string) {
    const hz = config.pollRates?.[code];
    if (!hz) return;
    setBusy(t("trigger.setPollRate"));
    let sent = false;
    try {
      await writePollRate(id, Number(code));
      sent = true;
      setPollRate(hz);
      await useProfileStore.getState().recordPollRateChange(session, hz);
      setLocalMsg(t("devicePanel.settingApplied"));
    } catch (e) {
      setLocalMsg(`${t(sent ? "profile.localSaveFailed" : "common.writeFailed")}: ${e}`);
    } finally {
      setBusy("");
    }
  }

  function calibratedKey({ index }: NormalizedKey) {
    if (!calibrating || config.strategy !== "bitmap") return undefined;
    const calibrated = mask[index % config.columns] & (1 << Math.floor(index / config.columns));
    return calibrated ? vars.colorAccent : undefined;
  }

  function keyLabel(k: NormalizedKey): string | undefined {
    const v = keyTravels.get(k.index);
    return v != null ? v.toFixed(2) : undefined;
  }

  return (
    <ScrollArea>
      <div {...stylex.props(panelStyles.page)}>
        <div {...stylex.props(panelStyles.card)}>
          <div {...stylex.props(panelStyles.row)}>
            <span {...stylex.props(panelStyles.label)}>{t("trigger.travel")}</span>
            <Slider
              min={config.min}
              max={maxTravel}
              step={config.step}
              value={travel}
              disabled={!!busy || calibrating}
              onChange={setTravel}
            />
            <span style={{ fontSize: 13, color: vars.colorFgDim, minWidth: 72 }}>
              {t("trigger.mm", { value: travel.toFixed(2) })}
            </span>
            <Button variant="primary" onClick={() => void applyTravel(false)} disabled={!!busy || calibrating}>
              {t("trigger.applyAll")}
            </Button>
            <Button onClick={() => void applyTravel(true)} disabled={!!busy || calibrating}>
              {t("trigger.resetTrigger")}
            </Button>
            {config.maxOffsets && (
              <Hint>{t("trigger.maxTravel", { value: maxTravel.toFixed(2) })}</Hint>
            )}
          </div>

          <div {...stylex.props(panelStyles.row)}>
            <Button onClick={() => void readTriggers()} disabled={!!busy || calibrating}>
              {t("trigger.readTriggers")}
            </Button>
            {config.calibration && (
              <Button onClick={() => void toggleCalibration()} disabled={!!busy}>
                {calibrating ? t("trigger.calibrateEnd") : t("trigger.calibrateStart")}
              </Button>
            )}
            {rates.length > 0 && (
              <>
                <span {...stylex.props(panelStyles.label)}>{t("trigger.pollRate")}</span>
                <SelectBox
                  value={rates.find(([, hz]) => hz === pollRate)?.[0] ?? ""}
                  disabled={!!busy || calibrating}
                  options={rates.map(([value, hz]) => ({ value, label: `${hz}Hz` }))}
                  onChange={(v) => void changePollRate(v)}
                />
              </>
            )}
            {selected && (
              <Hint>
                {selected.name}: {t("trigger.mm", { value: (keyTravels.get(selected.index)?.toFixed(2) ?? "-") })}
              </Hint>
            )}
          </div>

          <div {...stylex.props(panelStyles.row)}>
            {busy && <Busy>{busy}</Busy>}
            {localMsg && <Hint>{localMsg}</Hint>}
          </div>
        </div>

        <KeyboardView
          layout={layout}
          keyLabel={keyLabel}
          keyColor={calibratedKey}
          profileId={session.profile.id}
          selectedKey={selected?.index ?? null}
          onKeyClick={(k) => setSelected(k)}
        />
      </div>
    </ScrollArea>
  );
}
