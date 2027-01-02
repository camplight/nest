/** Resolve and validate the selected installed Nest workspace. */
export function linkNest(
  root: string,
  requested?: string,
  options?: { requireExisting?: boolean },
): string
