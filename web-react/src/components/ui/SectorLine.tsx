import { tr } from '../../lib/i18n';
import type { SectorLabel } from '../../lib/sectorLabel';
import type { Lang } from '../../types/trading';

export function SectorLine({
  lang,
  label,
  compact = false,
}: {
  lang: Lang;
  label: SectorLabel;
  compact?: boolean;
}) {
  return (
    <span
      className={`inline-flex max-w-full items-baseline gap-1 ${
        compact ? 'text-[12px]' : 'text-[13px]'
      } ${label.known ? 'font-medium text-[#3d4c45]' : 'text-[#7a8680]'}`}
      data-sector-known={label.known ? 'true' : 'false'}
    >
      <span className="shrink-0 text-[#5c6a63]">{tr(lang, '板塊', 'Sector')}</span>
      <span className="truncate">{label.text}</span>
    </span>
  );
}
