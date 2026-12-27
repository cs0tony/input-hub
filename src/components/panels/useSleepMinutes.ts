import { useTranslation } from "react-i18next";
import { readPage, writeField, writePage, writeSleep, type ConnectResult } from "../../api/device";
import { activeSlot, useProfileStore } from "../../store/profileStore";

type SleepConfig = {
  storage: "field" | "page" | "level";
  unitSeconds: number;
  minMinutes: number;
  maxMinutes: number;
  stepMinutes: number;
  options?: number[];
};

// Stored bytes restore the UI. Whole-page edits use a fresh page, and the
// protocol can obtain its own field-edit base when no session copy exists.
export async function writeSetting(
  session: ConnectResult,
  fieldName: string,
  value: number,
  storage: SleepConfig["storage"] = "field",
) {
  const { fields, profileBytes, settings } = session.profile.capabilities;
  const id = session.sessionId;
  const offset = fields?.[fieldName];
  if (!settings?.includes(fieldName === "sleepUnits" ? "sleep" : fieldName)
      || !Number.isInteger(profileBytes) || !Number.isInteger(offset) || offset < 0 || offset >= profileBytes
      || !Number.isInteger(value) || value < 0 || value > 255) {
    throw new Error("Invalid setting");
  }
  if (storage === "page") {
    const slot = await activeSlot(session);
    const page = await readPage(id, slot);
    if (!page || page.length !== profileBytes) throw new Error("Incomplete settings page");
    page[offset] = value;
    await writePage(id, slot, page);
  } else if (storage === "level") {
    if (!(await writeSleep(id, value))) throw new Error("Could not apply sleep level");
  } else if (storage === "field") {
    const base = useProfileStore.getState().deviceShadow?.profileBytes;
    if (!(await writeField(id, offset, value, base?.length === profileBytes ? base : undefined))) {
      throw new Error("Could not write setting");
    }
  } else {
    throw new Error("Unknown setting storage");
  }
  await useProfileStore.getState().recordDeviceSettingChange(session, offset, value);
}

// Both panels subscribe to the same current profile. A level-only device may
// have no safe read command, so the empty value is explicit until first edit.
export function useSleepMinutes(session: ConnectResult) {
  const { t } = useTranslation();
  const current = useProfileStore((s) => s.currentProfile?.profileBytes);
  const { fields, settings, sleep } = session.profile.capabilities;
  const config: SleepConfig | undefined = settings?.includes("sleep") ? sleep : undefined;
  const units = current?.[fields?.sleepUnits] ?? null;
  const flag = current?.[fields?.neverSleeps] ?? null;
  const sleepMinutes = config && units !== null ? units * config.unitSeconds / 60 : null;
  const neverSleeps = flag === null ? null : !!flag;

  async function writeSleepMinutes(m: number) {
    if (!config || config.options || m < config.minMinutes || m > config.maxMinutes) throw new Error(t("common.writeFailed"));
    await writeSetting(session, "sleepUnits", Math.round(m * 60 / config.unitSeconds), config.storage);
  }

  async function writeLevel(level: number) {
    if (!config?.options?.includes(level)) throw new Error(t("common.writeFailed"));
    await writeSetting(session, "sleepUnits", level, config.storage);
  }

  async function writeNeverSleeps(enabled: boolean) {
    if (!config || flag === null) throw new Error(t("common.writeFailed"));
    await writeSetting(session, "neverSleeps", Number(enabled), config.storage);
  }

  return { config, sleepMinutes, writeSleepMinutes, units, writeLevel, neverSleeps, writeNeverSleeps };
}
