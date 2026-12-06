const THREE_OR_MORE_DIGIT_SUFFIX_RE = /^(.+?)[_-](\d{3,4})$/;
const TWO_DIGIT_SUFFIX_RE = /^(.+?)[_-](\d{2})$/;

/**
 * Extracts the canonical class/rombel name when a Moodle cohort or user lastname
 * carries a per-student sequence suffix (e.g. "7A_001" -> "7A", "8B-012" -> "8B").
 */
export function normalizeClassGroupName(
  rawName: string,
  siblingNames?: readonly string[],
): string {
  const trimmed = rawName.trim();
  if (!trimmed) return "";

  const threeDigitMatch = trimmed.match(THREE_OR_MORE_DIGIT_SUFFIX_RE);
  if (threeDigitMatch) {
    const base = threeDigitMatch[1].trim();
    if (base.length > 0) {
      return base;
    }
  }

  const twoDigitMatch = trimmed.match(TWO_DIGIT_SUFFIX_RE);
  if (twoDigitMatch && siblingNames && siblingNames.length > 1) {
    const base = twoDigitMatch[1].trim();
    const baseLower = base.toLowerCase();
    if (base.length > 0) {
      let siblingCount = 0;
      for (const s of siblingNames) {
        const m = s.trim().match(TWO_DIGIT_SUFFIX_RE);
        if (m && m[1].trim().toLowerCase() === baseLower) {
          siblingCount++;
          if (siblingCount >= 2) {
            return base;
          }
        }
      }
    }
  }

  return trimmed;
}
