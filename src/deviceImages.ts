import { getProfile, resource } from "./api/plugins";

export function getDeviceImage(profileId: string, background = false): string | null {
  try {
    const profile = getProfile(profileId);
    const path = (background && profile.background) || profile.image;
    return path ? resource<string>(profile, path) : null;
  } catch {
    // An in-flight render can outlive a disabled or removed plugin.
    return null;
  }
}
