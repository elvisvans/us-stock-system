/** Shared easing used across EV CAPITAL micro-interactions. */
export const EV_EASE = [0.22, 1, 0.36, 1] as const;

export function motionDuration(reduced: boolean | null | undefined, seconds: number): number {
  return reduced ? 0 : seconds;
}

export function layoutSpring(reduced: boolean | null | undefined) {
  if (reduced) return { duration: 0 };
  return { type: 'spring' as const, stiffness: 460, damping: 36 };
}
