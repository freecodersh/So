import { COUNTRY_INFO } from "../data/countries";

const STORED = "freebuff-country";

/** Common IANA zones → ISO country, used only when the edge and locale are silent. */
const TZ_COUNTRY: Record<string, string> = {
  "Australia/Sydney": "AU",
  "Australia/Melbourne": "AU",
  "Australia/Brisbane": "AU",
  "Australia/Perth": "AU",
  "Australia/Adelaide": "AU",
  "Australia/Hobart": "AU",
  "Australia/Darwin": "AU",
  "Pacific/Auckland": "NZ",
  "Europe/London": "GB",
  "Europe/Dublin": "IE",
  "Europe/Paris": "FR",
  "Europe/Berlin": "DE",
  "Europe/Madrid": "ES",
  "Europe/Rome": "IT",
  "Europe/Amsterdam": "NL",
  "Europe/Stockholm": "SE",
  "Europe/Oslo": "NO",
  "Europe/Warsaw": "PL",
  "Europe/Lisbon": "PT",
  "Asia/Kolkata": "IN",
  "Asia/Calcutta": "IN",
  "Asia/Tokyo": "JP",
  "Asia/Seoul": "KR",
  "Asia/Shanghai": "CN",
  "Asia/Singapore": "SG",
  "Asia/Jakarta": "ID",
  "Asia/Manila": "PH",
  "Asia/Karachi": "PK",
  "Asia/Dhaka": "BD",
  "Asia/Dubai": "AE",
  "Africa/Lagos": "NG",
  "Africa/Johannesburg": "ZA",
  "Africa/Cairo": "EG",
  "America/New_York": "US",
  "America/Chicago": "US",
  "America/Denver": "US",
  "America/Los_Angeles": "US",
  "America/Phoenix": "US",
  "America/Anchorage": "US",
  "Pacific/Honolulu": "US",
  "America/Toronto": "CA",
  "America/Vancouver": "CA",
  "America/Sao_Paulo": "BR",
  "America/Mexico_City": "MX",
  "America/Argentina/Buenos_Aires": "AR",
  "America/Bogota": "CO",
};

const isCountry = (code: string | null | undefined): code is string =>
  typeof code === "string" && /^[A-Z]{2}$/.test(code) && code !== "XX" && code !== "T1";

/**
 * Best-effort country from browser signals: explicit language region first
 * (en-AU → AU), then the timezone. Kept pure so the render check can exercise it.
 */
export function countryFromLocale(
  language?: string | null,
  timeZone?: string | null,
): string | null {
  if (language) {
    const parts = language.split(/[-_]/);
    const region = parts.length > 1 ? parts[parts.length - 1].toUpperCase() : "";
    if (isCountry(region) && COUNTRY_INFO[region]) return region;
    // Some tags use a 3-letter region (en-AUS): try the last two letters.
    if (region.length === 3) {
      const short = region.slice(1);
      if (isCountry(short) && COUNTRY_INFO[short]) return short;
    }
  }
  if (timeZone) {
    const byZone = TZ_COUNTRY[timeZone];
    if (byZone) return byZone;
  }
  return null;
}

/** A country the reader picked themselves, remembered on this browser. */
export function readStoredCountry(): string | null {
  try {
    const raw = localStorage.getItem(STORED);
    return isCountry(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function storeCountry(code: string) {
  try {
    localStorage.setItem(STORED, code);
  } catch {
    /* private mode */
  }
}

/**
 * Decide which country the station panel opens on: the stored manual choice,
 * else Cloudflare's edge location (`/api/me`), else locale/timezone, else AU.
 */
export async function detectViewerCountry(signal?: AbortSignal): Promise<string> {
  const stored = readStoredCountry();
  if (stored) return stored;

  try {
    const res = await fetch("/api/me", { signal, headers: { accept: "application/json" } });
    if (res.ok) {
      const body = (await res.json()) as { country?: string | null };
      const code = (body.country ?? "").toUpperCase();
      if (isCountry(code)) return code;
    }
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
  }

  try {
    const language = typeof navigator !== "undefined" ? navigator.language : null;
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const fromLocale = countryFromLocale(language, timeZone);
    if (fromLocale) return fromLocale;
  } catch {
    /* no Intl */
  }

  return "AU";
}
