import { readLayerPage, type ConnectResult, type DeviceProfile } from "./api/device";
import { resourceById } from "./api/plugins";
import { decodeAction, getCatalog } from "./keycatalog";

export interface NormalizedKey {
  index: number;
  name: string;
  hidCode: number;
  code1: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface NormalizedLayout {
  keys: NormalizedKey[];
  widthUnits: number;
  heightUnits: number;
  bg?: { width: number; height: number };
  effects?: LayoutEffect[];
  /** When present, resolve the display keys against the immutable firmware key table. */
  resolve?: { layer: number; entries: number };
}

export interface LayoutEffect {
  value: number;
  name: string;
  color: boolean;
  brightness: boolean;
  speed: boolean;
  direction: string | null;
}

// Runtime indices are specific to the connected device. Do not mutate shared plugin resources.
const resolved = new WeakMap<DeviceProfile, NormalizedLayout>();
export function getLayout(profile: DeviceProfile): NormalizedLayout | null {
  if (!profile.layout) return null;
  const layout = resourceById<NormalizedLayout>(profile.layout);
  return layout.resolve ? resolved.get(profile) ?? null : layout;
}

export function getLightingEffects(profile: DeviceProfile): LayoutEffect[] | null {
  return profile.layout ? resourceById<NormalizedLayout>(profile.layout)?.effects ?? null : null;
}

export async function resolveLayout(session: ConnectResult): Promise<void> {
  const { profile } = session;
  if (!profile.layout) return;
  const layout = resourceById<NormalizedLayout>(profile.layout);
  if (!layout.resolve) return;
  resolved.delete(profile);
  const { layer, entries } = layout.resolve;
  try {
    const defaults = await readLayerPage(session.sessionId, layer, false);
    const width = profile.capabilities.keymap.entrySize;
    if (!defaults || !width || !Number.isSafeInteger(entries) || entries <= 0 ||
        entries * width > defaults.length) return;
    const catalog = getCatalog(profile);
    const positions = new Map<number, number>();
    for (let index = 0; index < entries; index++) {
      const { usage } = decodeAction(catalog, defaults, index * width, width);
      if (usage > 0 && !positions.has(usage)) positions.set(usage, index);
    }
    const keys = layout.keys.flatMap((key) => {
      const index = positions.get(key.hidCode);
      return index === undefined ? [] : [{ ...key, index }];
    });
    if (keys.length) resolved.set(profile, { ...layout, keys });
  } catch (e) {
    // Keep an unavailable layout out of key, colour and trigger writes. Other tabs can still work.
    console.warn("Could not resolve physical key positions", e);
  }
}
