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
 * Apple Liquid Glass Segmented Direction-Aware Tabs (Cult UI–inspired).
 * Ref: https://www.cult-ui.com/docs/components/direction-aware-tabs
 */
export function DirectionAwareTabs({
  tabs,
  activeId,
  onChange,
  layoutId = 'apple-dir-pill',
  rightSlot,
  className,
}: DirectionAwareTabsProps) {
  const reduced = useReducedMotion();
  const prevIdxRef = useRef<number>(Math.max(0, tabs.findIndex((t) => t.id === activeId)));
  const [direction, setDirection] = useState<number>(1);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [height, setHeight] = useState<number | 'auto'>('auto');

  const activeIdx = Math.max(0, tabs.findIndex((t) => t.id === activeId));
  const currentTab = tabs[activeIdx] || tabs[0];

  const handleSelect = (id: string, nextIdx: number) => {
    setDirection(nextIdx >= prevIdxRef.current ? 1 : -1);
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
      reduced ? { opacity: 0 } : { x: dir > 0 ? 28 : -28, opacity: 0, filter: 'blur(3px)' },
    center: {
      x: 0,
      opacity: 1,
      filter: 'blur(0px)',
      transition: reduced
        ? { duration: 0.01 }
        : { type: 'spring' as const, stiffness: 420, damping: 34, mass: 0.65 },
    },
    exit: (dir: number) =>
      reduced
        ? { opacity: 0, transition: { duration: 0.01 } }
        : {
            x: dir > 0 ? -24 : 24,
            opacity: 0,
            filter: 'blur(2px)',
            transition: { duration: 0.14, ease: [0.32, 0, 0.67, 0] as const },
          },
  };

  return (
    <div className={cn('w-full', className)}>
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="tablist"
          className="inline-flex flex-wrap items-center gap-1 rounded-full border border-white/10 bg-white/[0.045] p-1 backdrop-blur-xl"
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
                  isActive ? 'text-white' : 'text-[#a1a1a6] hover:text-white'
                )}
              >
                {isActive && (
                  <motion.span
                    layoutId={layoutId}
                    transition={{ type: 'spring', bounce: 0.18, duration: 0.4 }}
                    className="absolute inset-0 rounded-full border border-white/22 bg-white/[0.14] shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_4px_14px_rgba(0,0,0,0.28)]"
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
                {tab.count != null && (
                  <span className="relative z-10 rounded-full bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-[#64d2ff]">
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
        transition={reduced ? { duration: 0 } : { type: 'spring', bounce: 0.12, duration: 0.34 }}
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
