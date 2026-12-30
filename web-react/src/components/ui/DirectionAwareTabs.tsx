import React, { useEffect, useId, useRef, useState } from 'react';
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
  ariaLabel?: string;
  rightSlot?: React.ReactNode;
  className?: string;
}

export function DirectionAwareTabs({
  tabs,
  activeId,
  onChange,
  layoutId = 'ev-dir-tab',
  ariaLabel = 'Section views',
  rightSlot,
  className,
}: DirectionAwareTabsProps) {
  const reduced = useReducedMotion();
  const baseId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const prevIdxRef = useRef<number>(Math.max(0, tabs.findIndex((t) => t.id === activeId)));
  const [direction, setDirection] = useState<number>(1);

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

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (tabs.length < 2) return;
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;

    if (nextIdx != null) {
      e.preventDefault();
      const target = tabs[nextIdx];
      handleSelect(target.id, nextIdx);
      tabRefs.current[nextIdx]?.focus();
    }
  };

  const variants = {
    enter: (dir: number) =>
      reduced ? { opacity: 0 } : { x: dir > 0 ? 18 : -18, opacity: 0 },
    center: {
      x: 0,
      opacity: 1,
      transition: reduced
        ? { duration: 0.01 }
        : { duration: 0.2, ease: [0.22, 1, 0.36, 1] as const },
    },
    exit: (dir: number) =>
      reduced
        ? { opacity: 0, transition: { duration: 0.01 } }
        : {
            x: dir > 0 ? -14 : 14,
            opacity: 0,
            transition: { duration: 0.14, ease: [0.22, 1, 0.36, 1] as const },
          },
  };

  return (
    <div className={cn('w-full min-w-0', className)}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[rgba(36,56,46,0.10)] pb-0">
        <div
          role="tablist"
          aria-label={ariaLabel}
          className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto"
        >
          {tabs.map((tab, idx) => {
            const isActive = currentTab && tab.id === currentTab.id;
            const tabId = `${baseId}-tab-${tab.id}`;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                id={tabId}
                role="tab"
                type="button"
                aria-selected={isActive}
                tabIndex={isActive ? 0 : -1}
                data-cat-tab={tab.id}
                onClick={() => handleSelect(tab.id, idx)}
                onKeyDown={(e) => handleKeyDown(e, idx)}
                className={cn(
                  'relative inline-flex shrink-0 items-center gap-2 whitespace-nowrap px-3.5 py-2.5 text-[13px] font-medium transition-colors duration-150',
                  isActive ? 'text-[#1c2822]' : 'text-[#5c6a63] hover:text-[#1c2822]'
                )}
              >
                <span>{tab.label}</span>
                {tab.count != null && (
                  <span
                    className={cn(
                      'tabular-nums text-[12px]',
                      isActive ? 'font-semibold text-[#1f7a45]' : 'text-[#5c6a63]'
                    )}
                  >
                    {tab.count}
                  </span>
                )}
                {isActive && (
                  <motion.span
                    layoutId={layoutId}
                    transition={
                      reduced
                        ? { duration: 0 }
                        : { type: 'spring', stiffness: 460, damping: 36 }
                    }
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] border-b-2 border-[#1f7a45]"
                  />
                )}
              </button>
            );
          })}
        </div>
        {rightSlot && <div className="mb-2 flex flex-wrap items-center gap-2">{rightSlot}</div>}
      </div>

      <div
        role="tabpanel"
        aria-labelledby={currentTab ? `${baseId}-tab-${currentTab.id}` : undefined}
        className="min-w-0"
      >
        <AnimatePresence mode="wait" initial={false} custom={direction}>
          {currentTab && (
            <motion.div
              key={currentTab.id}
              custom={direction}
              variants={variants}
              initial="enter"
              animate="center"
              exit="exit"
              className="min-w-0"
            >
              {currentTab.content}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
