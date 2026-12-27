const KNOWN_MATCH_IDS = new Set(["demo", "sandbox"]);

/**
 * Extracts `?matchId=` from `window.location.search` so clicking a wicket
 * push notification opens that exact match, falling back cleanly to `"demo"`
 * when missing or unknown.
 */
export function resolveInitialMatchId(search: string): string {
  try {
    const params = new URLSearchParams(search);
    const raw = params.get("matchId")?.trim().toLowerCase();
    if (raw && KNOWN_MATCH_IDS.has(raw)) {
      return raw;
    }
  } catch {
    // Fallback to default match on malformed query string.
  }
  return "demo";
}
