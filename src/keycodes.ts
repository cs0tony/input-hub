
import type { KeyEntry } from "./keycatalog";
import type { MacIconName } from "./macKeys";

export interface KeyCode {
  usage: number;
  label: string;
}

export const BASIC_KEYCODES: KeyCode[] = [
  { usage: 0x04, label: "A" }, { usage: 0x05, label: "B" }, { usage: 0x06, label: "C" },
  { usage: 0x07, label: "D" }, { usage: 0x08, label: "E" }, { usage: 0x09, label: "F" },
  { usage: 0x0a, label: "G" }, { usage: 0x0b, label: "H" }, { usage: 0x0c, label: "I" },
  { usage: 0x0d, label: "J" }, { usage: 0x0e, label: "K" }, { usage: 0x0f, label: "L" },
  { usage: 0x10, label: "M" }, { usage: 0x11, label: "N" }, { usage: 0x12, label: "O" },
  { usage: 0x13, label: "P" }, { usage: 0x14, label: "Q" }, { usage: 0x15, label: "R" },
  { usage: 0x16, label: "S" }, { usage: 0x17, label: "T" }, { usage: 0x18, label: "U" },
  { usage: 0x19, label: "V" }, { usage: 0x1a, label: "W" }, { usage: 0x1b, label: "X" },
  { usage: 0x1c, label: "Y" }, { usage: 0x1d, label: "Z" },
  { usage: 0x1e, label: "1" }, { usage: 0x1f, label: "2" }, { usage: 0x20, label: "3" },
  { usage: 0x21, label: "4" }, { usage: 0x22, label: "5" }, { usage: 0x23, label: "6" },
  { usage: 0x24, label: "7" }, { usage: 0x25, label: "8" }, { usage: 0x26, label: "9" },
  { usage: 0x27, label: "0" },
  { usage: 0x28, label: "Enter" }, { usage: 0x29, label: "Esc" }, { usage: 0x2a, label: "Backspace" },
  { usage: 0x2b, label: "Tab" }, { usage: 0x2c, label: "Space" }, { usage: 0x2d, label: "-" },
  { usage: 0x2e, label: "=" }, { usage: 0x2f, label: "[" }, { usage: 0x30, label: "]" },
  { usage: 0x31, label: "\\" }, { usage: 0x33, label: ";" }, { usage: 0x34, label: "'" },
  { usage: 0x35, label: "`" }, { usage: 0x36, label: "," }, { usage: 0x37, label: "." },
  { usage: 0x38, label: "/" }, { usage: 0x39, label: "Caps" },
  { usage: 0x3a, label: "F1" }, { usage: 0x3b, label: "F2" }, { usage: 0x3c, label: "F3" },
  { usage: 0x3d, label: "F4" }, { usage: 0x3e, label: "F5" }, { usage: 0x3f, label: "F6" },
  { usage: 0x40, label: "F7" }, { usage: 0x41, label: "F8" }, { usage: 0x42, label: "F9" },
  { usage: 0x43, label: "F10" }, { usage: 0x44, label: "F11" }, { usage: 0x45, label: "F12" },
  { usage: 0x46, label: "PrtSc" }, { usage: 0x47, label: "Scroll" }, { usage: 0x48, label: "Pause" },
  { usage: 0x49, label: "Ins" }, { usage: 0x4a, label: "Home" }, { usage: 0x4b, label: "PgUp" },
  { usage: 0x4c, label: "Del" }, { usage: 0x4d, label: "End" }, { usage: 0x4e, label: "PgDn" },
  { usage: 0x4f, label: "→" }, { usage: 0x50, label: "←" }, { usage: 0x51, label: "↓" },
  { usage: 0x52, label: "↑" },
  { usage: 0x53, label: "Num" }, { usage: 0x54, label: "Num/" }, { usage: 0x55, label: "Num*" },
  { usage: 0x56, label: "Num-" }, { usage: 0x57, label: "Num+" }, { usage: 0x58, label: "NumEnter" },
  { usage: 0x59, label: "Num1" }, { usage: 0x5a, label: "Num2" }, { usage: 0x5b, label: "Num3" },
  { usage: 0x5c, label: "Num4" }, { usage: 0x5d, label: "Num5" }, { usage: 0x5e, label: "Num6" },
  { usage: 0x5f, label: "Num7" }, { usage: 0x60, label: "Num8" }, { usage: 0x61, label: "Num9" },
  { usage: 0x62, label: "Num0" }, { usage: 0x63, label: "Num." },
  { usage: 0x64, label: "\\（非美式）" }, { usage: 0x65, label: "Menu" },
  { usage: 0xe0, label: "LCtrl" }, { usage: 0xe1, label: "LShift" }, { usage: 0xe2, label: "LAlt" },
  { usage: 0xe3, label: "LWin" }, { usage: 0xe4, label: "RCtrl" }, { usage: 0xe5, label: "RShift" },
  { usage: 0xe6, label: "RAlt" }, { usage: 0xe7, label: "RWin" },
  { usage: 0x00, label: "禁用" },
];

export function usageLabel(usage: number): string {
  return BASIC_KEYCODES.find((k) => k.usage === usage)?.label ?? usage.toString(16);
}

export const SHIFTED_KEY_LABELS: Record<string, string> = {
  "1": "1!", "2": "2@", "3": "3#", "4": "4$", "5": "5%",
  "6": "6^", "7": "7&", "8": "8*", "9": "9(", "0": "0)",
  "-": "-_", "=": "=+", "[": "[{", "]": "]}", "\\": "\\|",
  ";": ";:", "'": "'\"", "`": "`~", ",": ",<", ".": ".>", "/": "/?",
};

export const WIN_MODIFIER_LABELS: Record<string, string> = {
  LCtrl: "L-Ctrl", RCtrl: "R-Ctrl",
  LShift: "L-Shift", RShift: "R-Shift",
  LAlt: "L-Alt", RAlt: "R-Alt",
  LWin: "L-Win",
};

export const MAC_MODIFIER_LABELS: Record<string, string> = {
  LCtrl: "Control", RCtrl: "Control",
  LShift: "L-Shift", RShift: "R-Shift",
  LAlt: "Option", RAlt: "Option",
  LWin: "Command",
};

const MAC_MODIFIER_ICONS: Record<string, MacIconName> = {
  LCtrl: "control", RCtrl: "control",
  LAlt: "option", RAlt: "option",
  LWin: "command",
};

export const USAGE_MODIFIER_LABELS: Record<number, [string, string]> = {
  224: ["L-Ctrl", "Control"],
  225: ["L-Shift", "L-Shift"],
  226: ["L-Alt", "Option"],
  227: ["L-Win", "Command"],
  228: ["R-Ctrl", "Control"],
  229: ["R-Shift", "R-Shift"],
  230: ["R-Alt", "Option"],
  231: ["R-Win", "Command"],
};

export const PARA_MODIFIER_LABELS: Record<number, [string, string]> = {
  1: ["L-Ctrl", "Control"],
  2: ["L-Shift", "L-Shift"],
  4: ["L-Alt", "Option"],
  8: ["L-Win", "Command"],
  16: ["R-Ctrl", "Control"],
  32: ["R-Shift", "R-Shift"],
  64: ["R-Alt", "Option"],
  128: ["R-Win", "Command"],
};

const PARA_MODIFIER_ICONS: Record<number, MacIconName> = {
  1: "control", 16: "control",
  2: "shift", 32: "shift",
  4: "option", 64: "option",
  8: "command", 128: "command",
};

export function osModifierEntryLabel(
  entry: KeyEntry,
  mac: boolean,
): string | undefined {
  const { usage, modifiers = 0 } = entry;
  if (entry.kind !== "normal") return undefined;
  if (usage === 0 && PARA_MODIFIER_LABELS[modifiers] !== undefined) {
    return PARA_MODIFIER_LABELS[modifiers][mac ? 1 : 0];
  }
  if (modifiers === 0 && USAGE_MODIFIER_LABELS[usage] !== undefined) {
    return USAGE_MODIFIER_LABELS[usage][mac ? 1 : 0];
  }
  return undefined;
}

export function osModifierEntryIcon(
  entry: KeyEntry,
): MacIconName | null {
  const { usage, modifiers = 0 } = entry;
  if (entry.kind !== "normal") return null;
  return (usage === 0 && PARA_MODIFIER_ICONS[modifiers]) || null;
}

export function shiftedKeyName(name: string): string {
  return SHIFTED_KEY_LABELS[name] ?? name;
}

export function osModifierLabel(name: string, mac: boolean): string | undefined {
  return (mac ? MAC_MODIFIER_LABELS : WIN_MODIFIER_LABELS)[name];
}

export function macModifierIcon(name: string): MacIconName | null {
  return MAC_MODIFIER_ICONS[name] ?? null;
}

const CODE_TO_USAGE: Record<string, number> = {
  Escape: 0x29, Enter: 0x28, Backspace: 0x2a, Tab: 0x2b, Space: 0x2c, CapsLock: 0x39,
  Minus: 0x2d, Equal: 0x2e, BracketLeft: 0x2f, BracketRight: 0x30, Backslash: 0x31,
  Semicolon: 0x33, Quote: 0x34, Backquote: 0x35, Comma: 0x36, Period: 0x37, Slash: 0x38,
  IntlBackslash: 0x64, ContextMenu: 0x65,
  ArrowUp: 0x52, ArrowDown: 0x51, ArrowLeft: 0x50, ArrowRight: 0x4f,
  Insert: 0x49, Home: 0x4a, PageUp: 0x4b, Delete: 0x4c, End: 0x4d, PageDown: 0x4e,
  PrintScreen: 0x46, ScrollLock: 0x47, Pause: 0x48,
  ControlLeft: 0xe0, ShiftLeft: 0xe1, AltLeft: 0xe2, MetaLeft: 0xe3,
  ControlRight: 0xe4, ShiftRight: 0xe5, AltRight: 0xe6, MetaRight: 0xe7,
  NumLock: 0x53, NumpadDivide: 0x54, NumpadMultiply: 0x55, NumpadSubtract: 0x56,
  NumpadAdd: 0x57, NumpadEnter: 0x58, NumpadDecimal: 0x63,
};

"ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").forEach((ch, i) => { CODE_TO_USAGE[`Key${ch}`] = 0x04 + i; });
["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"].forEach((d, i) => { CODE_TO_USAGE[`Digit${d}`] = 0x1e + i; });
for (let f = 1; f <= 12; f++) CODE_TO_USAGE[`F${f}`] = 0x3a + f - 1;
["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"].forEach((d, i) => { CODE_TO_USAGE[`Numpad${d}`] = 0x59 + i; });

export function eventCodeToUsage(code: string): number | null {
  const usage = CODE_TO_USAGE[code];
  return usage === undefined ? null : usage;
}
