import type { DeviceProfile } from "./api/device";
import { resource } from "./api/plugins";
import type { MacIconName, MacKeycapSpec } from "./macKeys";

export interface CatalogKey {
  name: string;
  raw: number;
  label: string;
  i18nKey?: string;
}

export interface KeyEntry {
  kind: "normal" | "macro" | "combo" | "fn" | "none";
  usage: number;
  modifiers?: number;
  physicalUsage?: number;
  macroIndex?: number;
  slot?: number;
  mode?: number;
  count?: number;
}

type ByteField = Exclude<keyof KeyEntry, "kind">;
type ByteTemplate = (number | ByteField | "modeOrCount" | "*")[];
export interface KeyCatalog {
  actions: Partial<Record<KeyEntry["kind"], ByteTemplate>>;
  usageMap?: Record<number, number[]>;
  usageAliases?: ByteTemplate[];
  modes?: { value: number; label: string }[];
  countMode?: number;
  maxRepeat?: number;
  byteOrder?: "big" | "little";
  tap?: { field: number; enable: number; delayShift: number; defaultDelay?: number; maxDelay: number; layer: number };
  reset?: number;
  keys?: CatalogKey[];
  categories?: Record<string, CatalogKey[]>;
  translations?: Record<string, Record<string, string>>;
  labels?: Record<number, string>;
  mediaMenu?: string[];
  shortcutMenu?: string[];
  macNames?: Record<string, string>;
  macRemap?: Record<number, number>;
  hiddenMac?: string[];
  hiddenWindows?: string[];
  icons?: Record<number, MacKeycapSpec>;
  modifierIcons?: [number, MacIconName][];
  trailingLabels?: Record<number, string>;
  knob?: number;
}

export function getCatalog(profile: DeviceProfile): KeyCatalog {
  return profile.catalog ? resource<KeyCatalog>(profile, profile.catalog) : { actions: {} };
}

function checkedByte(value: number | undefined): number {
  if (value === undefined || !Number.isInteger(value) || value < 0 || value > 255) {
    throw new Error("Invalid key action byte");
  }
  return value;
}

/** Render exactly one record. Unknown fields and width mismatches are never padded into writes. */
export function encodeAction(catalog: KeyCatalog, width: number, entry: KeyEntry): number[] {
  const mapping = entry.kind === "normal" && !entry.modifiers && catalog.usageMap?.[entry.usage];
  const template = mapping || catalog.actions[entry.kind];
  if (!template || !width || template.length !== width) throw new Error("Invalid key action template");
  return template.map((field) => {
    if (typeof field === "number") return checkedByte(field);
    if (field === "*") throw new Error("Read-only action template");
    if (field === "modeOrCount") {
      return checkedByte(entry.mode === catalog.countMode ? entry.count : entry.mode);
    }
    return checkedByte(entry[field]);
  });
}

/** Keep unrecognised encodings as opaque bytes. Only a matched record is editable as a known action. */
export function decodeAction(catalog: KeyCatalog, bytes: number[], offset: number, width: number): KeyEntry {
  const none: KeyEntry = { kind: "none", usage: 0 };
  if (offset < 0 || width <= 0 || offset + width > bytes.length) return none;
  for (const [code, mapped] of Object.entries(catalog.usageMap ?? {})) {
    if (mapped.length === width && mapped.every((byte, i) => byte === bytes[offset + i])) {
      const fn = catalog.actions.fn;
      const matchesFn = fn?.length === width &&
        fn.every((field, i) => typeof field !== "number" || field === bytes[offset + i]);
      return { kind: matchesFn ? "fn" : "normal", usage: Number(code) };
    }
  }
  const read = (kind: KeyEntry["kind"], template: ByteTemplate): KeyEntry | undefined => {
    if (template.length !== width) return undefined;
    const entry: KeyEntry = { kind, usage: 0 };
    for (let i = 0; i < width; i++) {
      const field = template[i], value = bytes[offset + i];
      if (typeof field === "number") {
        if (field !== value) return undefined;
      } else if (field === "modeOrCount") {
        const repeat = value > 0 && value <= (catalog.maxRepeat ?? 255);
        entry.mode = repeat ? catalog.countMode : value;
        entry.count = repeat ? value : 1;
      } else if (field !== "*") {
        entry[field] = value;
      }
    }
    return entry;
  };
  for (const [name, template] of Object.entries(catalog.actions)) {
    const entry = read(name as KeyEntry["kind"], template);
    if (entry) return entry;
  }
  for (const alias of catalog.usageAliases ?? []) {
    const entry = read("normal", alias);
    if (entry) return entry;
  }
  return none;
}

/** Raw catalog values are unsigned integers; byte order is set by the catalog. */
export function actionBytes(catalog: KeyCatalog, width: number, raw: number): number[] {
  if (!Number.isSafeInteger(width) || width < 1 || width > 4 || !Number.isInteger(raw) ||
      raw < 0 || raw >= 2 ** (width * 8)) throw new Error("Invalid raw action");
  const bytes = Array.from({ length: width }, (_, i) => raw >>> (i * 8) & 255);
  return catalog.byteOrder === "little" ? bytes : bytes.reverse();
}

export function actionNumber(catalog: KeyCatalog, bytes: number[]): number {
  const big = catalog.byteOrder === "little" ? [...bytes].reverse() : bytes;
  return big.reduce((n, byte) => n * 256 + checkedByte(byte), 0);
}
