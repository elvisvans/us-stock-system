export type UsMarketSessionCode = 'REGULAR' | 'PRE' | 'POST' | 'OVERNIGHT' | 'CLOSED' | 'UNKNOWN';

export interface UsMarketSession {
  code: UsMarketSessionCode;
  label: string;
  cls: 'live' | 'pre' | 'post' | 'neutral';
  nyDate: string;
  etClock: string;
  weekday: string;
  minutesEt: number;
}

const NY_TZ = 'America/New_York';

function nyParts(now: Date): Record<string, string> {
  const parts: Record<string, string> = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: NY_TZ,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
    .formatToParts(now)
    .forEach((p) => {
      parts[p.type] = p.value;
    });
  return parts;
}

/**
 * US equity session in America/New_York, including DST via the IANA zone.
 * Regular: 09:30–16:00 ET. Pre: 04:00–09:30. After-hours: 16:00–20:00.
 */
export function computeUsMarketSession(now: Date = new Date()): UsMarketSession {
  try {
    const parts = nyParts(now);
    const wd = parts.weekday || '';
    let h = parseInt(parts.hour, 10);
    if (!Number.isFinite(h)) h = 0;
    h = h % 24;
    const m = parseInt(parts.minute, 10) || 0;
    const mins = h * 60 + m;
    const etClock = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} ET`;
    const nyDate = `${parts.month} ${parts.day}, ${parts.year}`;

    if (wd === 'Sat' || wd === 'Sun') {
      return {
        code: 'CLOSED',
        label: `WEEKEND CLOSED · ${etClock}`,
        cls: 'neutral',
        nyDate,
        etClock,
        weekday: wd,
        minutesEt: mins,
      };
    }
    if (mins >= 570 && mins < 960) {
      return {
        code: 'REGULAR',
        label: `MARKET LIVE · ${etClock}`,
        cls: 'live',
        nyDate,
        etClock,
        weekday: wd,
        minutesEt: mins,
      };
    }
    if (mins >= 240 && mins < 570) {
      const rem = 570 - mins;
      return {
        code: 'PRE',
        label: `PRE-MARKET · OPEN IN ${Math.floor(rem / 60)}H${rem % 60}M`,
        cls: 'pre',
        nyDate,
        etClock,
        weekday: wd,
        minutesEt: mins,
      };
    }
    if (mins >= 960 && mins < 1200) {
      return {
        code: 'POST',
        label: `AFTER-HOURS · ${etClock}`,
        cls: 'post',
        nyDate,
        etClock,
        weekday: wd,
        minutesEt: mins,
      };
    }
    return {
      code: 'OVERNIGHT',
      label: `OVERNIGHT · ${etClock}`,
      cls: 'post',
      nyDate,
      etClock,
      weekday: wd,
      minutesEt: mins,
    };
  } catch {
    return {
      code: 'UNKNOWN',
      label: 'NEW YORK',
      cls: 'neutral',
      nyDate: '--',
      etClock: '--:-- ET',
      weekday: '',
      minutesEt: 0,
    };
  }
}

export function isRegularSession(session: UsMarketSession | UsMarketSessionCode): boolean {
  const code = typeof session === 'string' ? session : session.code;
  return code === 'REGULAR';
}

export function isExtendedHoursSession(session: UsMarketSession | UsMarketSessionCode): boolean {
  const code = typeof session === 'string' ? session : session.code;
  return code === 'PRE' || code === 'POST' || code === 'OVERNIGHT';
}
