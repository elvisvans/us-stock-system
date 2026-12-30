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
          ? 'border-[#a16207]/50 bg-[#a16207]/15 text-[#a16207]'
          : 'border-[rgba(36,56,46,0.12)] bg-[#f6f1e7] text-[#5c6a63] hover:border-[rgba(36,56,46,0.24)] hover:text-[#a16207]',
        className
      )}
    >
      <Star className={`h-3.5 w-3.5 ${starred ? 'fill-[#a16207]' : ''}`} aria-hidden="true" />
    </motion.button>
  );
}
