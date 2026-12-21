import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { cn } from '../../lib/utils';

export interface DirectionTabItem {
  id: string;
  label: string;
  count?: number;
  content: React.ReactNode;
}

export interface DirectionAwareTabsProps {
  tabs: DirectionTabItem[];
  activeId: string;
  onChange: (id: string) => void;
  layoutId?: string;
  rightSlot?: React.ReactNode;
  className?: string;
}

/**
 * Cult UI Direction Aware Tabs–inspired sliding pill indicator +
 * direction-aware horizontal content transition + smooth height resize.
 * Ref: https://www.cult-ui.com/docs/components/direction-aware-tabs
 */
export function DirectionAwareTabs({
  tabs,
  activeId,
  onChange,
  layoutId = 'catalyst-pill',
  rightSlot,
  className,
}: DirectionAwareTabsProps) {
  const reduced = useReducedMotion();
  const prevIdxRef = useRef<number>(Math.max(0, tabs.findIndex((t) => t.id === activeId)));
  const [direction, setDirection] = useState<number>(1);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [height, setHeight] = useState<number | 'auto'>('auto');

  const activeIdx = Math.max(
    0,
    tabs.findIndex((t) => t.id === activeId)
  );
  const currentTab = tabs[activeIdx] || tabs[0];

  const handleSelect = (id: string, nextIdx: number) => {
    const dir = nextIdx >= prevIdxRef.current ? 1 : -1;
    setDirection(dir);
    prevIdxRef.current = nextIdx;
    onChange(id);
  };

  useEffect(() => {
    prevIdxRef.current = activeIdx;
  }, [activeIdx]);

  useLayoutEffect(() => {
    const node = contentRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.height > 0) {
          setHeight(Math.ceil(entry.contentRect.height));
        }
      }
    });
    ro.observe(node);
    return () => ro.disconnect();
  }, [activeId, tabs.length]);

  const variants = {
    enter: (dir: number) =>
      reduced
        ? { opacity: 0 }
        : {
            x: dir > 0 ? 36 : -36,
            opacity: 0,
            filter: 'blur(3px)',
          },
    center: {
      x: 0,
      opacity: 1,
      filter: 'blur(0px)',
    },
    exit: (dir: number) =>
      reduced
        ? { opacity: 0 }
        : {
            x: dir > 0 ? -36 : 36,
            opacity: 0,
            filter: 'blur(3px)',
          },
  };

  return (
    <div className={cn('w-full', className)}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="tablist"
          className="inline-flex flex-wrap items-center gap-1 rounded-full border border-white/12 bg-[#070914]/80 p-1"
        >
          {tabs.map((tab, idx) => {
            const isActive = currentTab && tab.id === currentTab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={isActive}
                data-cat-tab={tab.id}
                onClick={() => handleSelect(tab.id, idx)}
                className={cn(
                  'relative inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors',
                  isActive ? 'text-white' : 'text-slate-400 hover:text-slate-100'
                )}
              >
                {isActive && (
                  <motion.span
                    layoutId={layoutId}
                    transition={{ type: 'spring', bounce: 0.2, duration: 0.42 }}
                    className="absolute inset-0 rounded-full border border-cyan-400/55 bg-gradient-to-r from-cyan-500/25 via-sky-500/20 to-violet-500/25 shadow-[0_0_16px_rgba(0,240,255,0.2)]"
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
                {tab.count != null && (
                  <span className="relative z-10 rounded-full bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {rightSlot && <div className="flex flex-wrap items-center gap-2">{rightSlot}</div>}
      </div>

      <motion.div
        animate={{ height }}
        transition={reduced ? { duration: 0 } : { type: 'spring', bounce: 0.14, duration: 0.36 }}
        className="relative overflow-hidden"
      >
        <div ref={contentRef}>
          <AnimatePresence mode="wait" initial={false} custom={direction}>
            {currentTab && (
              <motion.div
                key={currentTab.id}
                custom={direction}
                variants={variants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={
                  reduced
                    ? { duration: 0.01 }
                    : { type: 'spring', stiffness: 360, damping: 32, mass: 0.7 }
                }
              >
                {currentTab.content}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </div>
  );
}
