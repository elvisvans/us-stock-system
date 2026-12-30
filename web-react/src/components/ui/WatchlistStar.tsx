import { motion, useReducedMotion } from 'motion/react';
import { Star } from 'lucide-react';
import { cn } from '../../lib/utils';

export function WatchlistStar({
  starred,
  label,
  onToggle,
  className,
}: {
  starred: boolean;
  label: string;
  onToggle: () => void;
  className?: string;
}) {
  const reduced = useReducedMotion();

  return (
    <motion.button
      type="button"
      onClick={onToggle}
      aria-label={label}
      aria-pressed={starred}
      whileTap={reduced ? undefined : { scale: 0.88 }}
      animate={reduced ? undefined : { scale: starred ? 1.04 : 1 }}
      transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 22 }}
      className={cn(
        'inline-flex h-7 w-7 items-center justify-center rounded-lg border transition-[border-color,background-color,color] duration-150',
        starred
          ? 'border-[#fbbf24]/50 bg-[#fbbf24]/15 text-[#fbbf24]'
          : 'border-white/[0.1] bg-[#0c0f14] text-[#8b95a7] hover:border-white/25 hover:text-[#fbbf24]',
        className
      )}
    >
      <Star className={`h-3.5 w-3.5 ${starred ? 'fill-[#fbbf24]' : ''}`} aria-hidden="true" />
    </motion.button>
  );
}
