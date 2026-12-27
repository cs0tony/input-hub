import {
  ArrowFatUpIcon,
  CommandIcon,
  ControlIcon,
  MagnifyingGlassIcon,
  MicrophoneIcon,
  MoonIcon,
  OptionIcon,
  PlayIcon,
  RowsIcon,
  SkipBackIcon,
  SkipForwardIcon,
  SpeakerHighIcon,
  SpeakerLowIcon,
  SpeakerSlashIcon,
  SquaresFourIcon,
  SunDimIcon,
  SunIcon,
  type Icon,
} from "@phosphor-icons/react";
import {
  KeyboardBacklightDecreaseIcon,
  KeyboardBacklightIncreaseIcon,
} from "./components/icons/KeyboardBacklightIcon";

import type { DeviceProfile } from "./api/device";
import { getCatalog, type KeyEntry } from "./keycatalog";

export type MacIconName =
  | "command"
  | "option"
  | "control"
  | "shift"
  | "search"
  | "siri"
  | "dnd"
  | "mission"
  | "launchpad"
  | "brightnessI"
  | "brightnessD"
  | "backlightI"
  | "backlightD"
  | "nextTr"
  | "prevTr"
  | "playPause"
  | "mute"
  | "volumI"
  | "volumD";

export interface MacKeycapSpec {
  icons: MacIconName[];
  /** 图标后缀文本（组合键主键，如 ⌘+A 的 "A"） */
  trail?: string;
}

function lastSegment(label?: string) {
  return label?.split("+").pop()?.trim() || undefined;
}

export function macKeycapSpec(
  entry: KeyEntry & { raw: number },
  baseLabel: string | undefined,
  profile: DeviceProfile,
): MacKeycapSpec | null {
  const catalog = getCatalog(profile);
  const { raw, modifiers = 0, usage } = entry;
  const spec = catalog.icons?.[raw];
  if (spec && spec.icons.every(name => Object.prototype.hasOwnProperty.call(MAC_ICON_COMPONENTS, name))) return spec;
  if (entry.kind !== "normal" || !modifiers) return null;
  const icons = [...new Set((catalog.modifierIcons ?? [])
    .filter(([bit, name]) => (modifiers & bit) && Object.prototype.hasOwnProperty.call(MAC_ICON_COMPONENTS, name))
    .map(([, name]) => name))];
  if (!icons.length) return null;
  const trail = usage === 0 ? undefined : catalog.trailingLabels?.[usage] ?? lastSegment(baseLabel);
  return { icons, trail };
}

export const MAC_ICON_COMPONENTS: Record<MacIconName, Icon> = {
  command: CommandIcon, // mac/command.png ⌘
  option: OptionIcon, // mac/option.png ⌥
  control: ControlIcon, // mac/control.png ⌃

  shift: ArrowFatUpIcon as unknown as Icon,
  search: MagnifyingGlassIcon, // mac/search.png 聚焦搜索

  siri: MicrophoneIcon,
  dnd: MoonIcon, // mac/dnd.png 勿扰

  mission: RowsIcon,
  launchpad: SquaresFourIcon,
  brightnessI: SunIcon, // mac/brightness_i.png 屏幕亮度+
  brightnessD: SunDimIcon, // mac/brightness_d.png 屏幕亮度-

  backlightI: KeyboardBacklightIncreaseIcon,
  backlightD: KeyboardBacklightDecreaseIcon,
  nextTr: SkipForwardIcon, // mac/NextTr.png
  prevTr: SkipBackIcon, // mac/PrevTr.png

  playPause: PlayIcon,
  mute: SpeakerSlashIcon, // mac/Mute.png
  volumI: SpeakerHighIcon, // mac/VolumI.png
  volumD: SpeakerLowIcon, // mac/VolumD.png
};
