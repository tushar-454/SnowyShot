import {
  loadPreferences,
  preferencesSchema,
  type Preferences,
} from "../shared/preferences";

const KEY = "snowyshot.preferences.v1";

type Storage = Pick<ClientStorageAPI, "getAsync" | "setAsync">;

/** Only small preferences are stored. Imported HTML and assets never are. */
export async function loadStoredPreferences(
  storage: Storage,
): Promise<Preferences> {
  try {
    return loadPreferences(await storage.getAsync(KEY));
  } catch {
    return loadPreferences(undefined);
  }
}

export async function saveStoredPreferences(
  storage: Storage,
  prefs: Preferences,
) {
  const parsed = preferencesSchema.safeParse(prefs);
  if (parsed.success) await storage.setAsync(KEY, parsed.data);
}
