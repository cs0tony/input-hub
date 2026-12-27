import type { DeviceProfile } from "./api/device";
import type { StoredProfile } from "./api/profiles";
import { decodeLight, validateProfile } from "./store/profileDevice";

const format = "input-hub-profile";
const version = 1;
type Dict = Record<string, unknown>;

function record(v: unknown): v is Dict {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function indexed(v: unknown, size: number) {
  if (!record(v) || Object.keys(v).length !== size) throw new Error("Invalid indexed byte count");
  return Array.from({ length: size }, (_, i) => {
    const b = v[i];
    if (typeof b !== "number" || !Number.isInteger(b) || b < 0 || b > 255) throw new Error("Invalid indexed byte");
    return b;
  });
}

export function hasLayers(device: DeviceProfile, p: StoredProfile) {
  const k = device.capabilities.keymap;
  return k.systems.every((_, os) =>
    k.layers.every((_, layer) =>
      p.layers.some((l) => l.os === os && l.layer === layer && !l.unverified && l.data.length === k.layerBytes),
    ),
  );
}

// A numbered-byte format cannot represent unverified default layers.
export function exportDocument(device: DeviceProfile, p: StoredProfile, index: number) {
  const { exchange: x, lighting: l, profile } = device.capabilities;
  if (profile.apply) validateProfile(device, p);
  else if (!hasLayers(device, p)) throw new Error("Incomplete layers");
  if (
    x?.format === "indexedBytes" &&
    l &&
    hasLayers(device, p) &&
    !p.triggerBytes &&
    !p.pollRateHz &&
    p.ledEffect &&
    p.ledEffect.length === l.effectBytes &&
    p.ledColors?.length === 3 * l.count
  ) {
    const layers: Record<number, Record<number, Uint8Array>> = {};
    for (const layer of p.layers) {
      const bytes = new Uint8Array(x.layerPadding);
      bytes.set(layer.data);
      (layers[layer.os] ??= {})[layer.layer] = bytes;
    }
    const colors = new Uint8Array(x.colorPadding);
    colors.set(p.ledColors);
    const f = x.fields;
    const content = {
      name: p.name,
      index,
      isDefault: index === 0,
      [f.layers]: layers,
      [f.profileBytes]: new Uint8Array(p.profileBytes),
      [f.ledEffect]: new Uint8Array(p.ledEffect),
      [f.ledColors]: colors,
    };
    return { content, extension: String(x.extension), official: true };
  }
  const { name, osMode, profileBytes, layers, light, ledEffect, ledColors, triggerBytes, pollRateHz } = p;
  const snapshot = { name, osMode, profileBytes, layers, light, ledEffect, ledColors, triggerBytes, pollRateHz };
  return {
    content: { format, version, pluginId: device.pluginId, deviceId: device.profileGroup ?? device.modelId, profile: snapshot },
    extension: "json",
    official: false,
  };
}

function fromIndexed(device: DeviceProfile, obj: Dict): StoredProfile {
  const c = device.capabilities;
  const { exchange: x, lighting: l, keymap: k } = c;
  if (x?.format !== "indexedBytes" || !l || typeof obj.name !== "string" || !obj.name.trim())
    throw new Error("Invalid profile format");
  const f = x.fields;
  const source = obj[f.layers];
  if (!record(source)) throw new Error("Invalid layers");
  const layers: StoredProfile["layers"] = [];
  for (const os of k.systems.keys()) {
    const table = source[os];
    if (!record(table)) throw new Error("Invalid system table");
    for (const layer of k.layers.keys()) {
      layers.push({ os, layer, data: indexed(table[layer], x.layerPadding).slice(0, k.layerBytes) });
    }
  }
  const profileBytes = indexed(obj[f.profileBytes], c.profileBytes);
  const ledEffect = indexed(obj[f.ledEffect], l.effectBytes);
  const ledColors = indexed(obj[f.ledColors], x.colorPadding).slice(0, 3 * l.count);
  const light = decodeLight(device, profileBytes);
  if (light) {
    const offset = light.mode * l.effectStride;
    if (offset + 2 < ledEffect.length)
      light.rgb = (ledEffect[offset] << 16) | (ledEffect[offset + 1] << 8) | ledEffect[offset + 2];
  }
  return {
    id: "",
    name: obj.name,
    osMode: profileBytes[c.fields?.osMode] ?? 0,
    profileBytes,
    layers,
    light,
    ledEffect,
    ledColors,
    updatedMs: Date.now(),
  };
}

export function importDocument(device: DeviceProfile, obj: unknown) {
  if (!device.capabilities.profile.apply || !record(obj)) throw new Error("Unsupported profile");
  if (obj.format === undefined) {
    const p = fromIndexed(device, obj);
    validateProfile(device, p);
    return { p, modelUnverified: true };
  }
  if (
    obj.format !== format ||
    obj.version !== version ||
    obj.pluginId !== device.pluginId ||
    obj.deviceId !== (device.profileGroup ?? device.modelId)
  )
    throw new Error("Profile does not match this device");
  const raw = obj.profile;
  if (
    !record(raw) ||
    typeof raw.name !== "string" ||
    !raw.name.trim() ||
    !Array.isArray(raw.profileBytes) ||
    !Array.isArray(raw.layers) ||
    !raw.layers.every((l) => record(l) && (l.unverified == null || typeof l.unverified === "boolean")) ||
    (raw.light != null && (!record(raw.light) || !Object.values(raw.light).every(Number.isFinite))) ||
    "macros" in raw
  )
    throw new Error("Invalid profile data");
  const p = { ...raw, id: "", updatedMs: Date.now() } as StoredProfile;
  validateProfile(device, p);
  return { p, modelUnverified: false };
}
