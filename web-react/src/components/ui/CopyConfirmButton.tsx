import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, Copy } from 'lucide-react';
import { cn } from '../../lib/utils';
import { EV_EASE, motionDuration } from '../../lib/uiMotion';

export function CopyConfirmButton({
  onCopy,
  idleLabel,
  copiedLabel,
  className,
}: {
  onCopy: () => void;
  idleLabel: string;
  copiedLabel: string;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleClick = () => {
    onCopy();
    setCopied(true);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className={cn(
        'ev-btn-secondary inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3.5 py-2 text-[13px]',
        copied && 'border-[#34d399]/45 text-[#34d399]',
        className
      )}
    >
      <span className="relative inline-flex h-3.5 w-3.5 items-center justify-center" aria-hidden="true">
        <AnimatePresence mode="wait" initial={false}>
          {copied ? (
            <motion.span
              key="check"
              initial={reduced ? false : { opacity: 0, scale: 0.7 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={reduced ? undefined : { opacity: 0, scale: 0.7 }}
              transition={{ duration: motionDuration(reduced, 0.16), ease: EV_EASE }}
              className="absolute inset-0 flex items-center justify-center"
            >
              <Check className="h-3.5 w-3.5 text-[#34d399]" />
            </motion.span>
          ) : (
            <motion.span
              key="copy"
              initial={reduced ? false : { opacity: 0, scale: 0.7 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={reduced ? undefined : { opacity: 0, scale: 0.7 }}
              transition={{ duration: motionDuration(reduced, 0.16), ease: EV_EASE }}
              className="absolute inset-0 flex items-center justify-center"
            >
              <Copy className="h-3.5 w-3.5 text-[#8b95a7]" />
            </motion.span>
          )}
        </AnimatePresence>
      </span>
      <span>{copied ? copiedLabel : idleLabel}</span>
    </button>
  );
}
