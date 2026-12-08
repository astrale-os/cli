/**
 * This page's own id, for this load: its events stream and what it says it shows carry it
 * (`STUDIO_PAGE_PATTERN`), so the Studio tells its pages apart and hears when one is gone.
 */
export const PAGE_ID = Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
  byte.toString(16).padStart(2, '0'),
).join('')
