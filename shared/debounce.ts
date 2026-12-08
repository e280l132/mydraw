/** A debounce that cannot be postponed for ever. */

/** Wait before running: `delay` after the latest change, but at most `maxWait` after the first one (`since`). */
export function debounceDelay(since: number, now: number, delay: number, maxWait: number): number {
  return Math.max(0, Math.min(delay, since + maxWait - now));
}
