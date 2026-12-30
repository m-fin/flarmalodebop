export type PartnerStatus = {
  kind: 'online' | 'typing' | 'lastSeen' | 'hidden';
  text: string;
  showDot: boolean;
  online: boolean;
};

export function formatLastSeen(activeAt: string | Date | null | undefined, now: Date = new Date()): string | null {
  if (!activeAt) return null;
  const at = activeAt instanceof Date ? activeAt : new Date(activeAt);
  if (Number.isNaN(at.getTime())) return null;
  const sec = Math.max(0, Math.floor((now.getTime() - at.getTime()) / 1000));
  if (sec < 45) return 'Active just now';
  const min = Math.max(1, Math.floor(sec / 60));
  if (min < 60) return `Active ${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return hr === 1 ? 'Active 1h ago' : `Active ${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day === 1) return 'Active yesterday';
  if (day < 7) return `Active ${day}d ago`;
  return `Active ${at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

export function partnerStatusLabel(opts: {
  online: boolean;
  typing?: boolean;
  lastSeen?: string | Date | null;
  now?: Date;
}): PartnerStatus {
  if (opts.typing) {
    return { kind: 'typing', text: 'typing…', showDot: true, online: true };
  }
  if (opts.online) {
    return { kind: 'online', text: 'Online', showDot: true, online: true };
  }
  const text = formatLastSeen(opts.lastSeen, opts.now);
  if (text) {
    return { kind: 'lastSeen', text, showDot: true, online: false };
  }
  return { kind: 'hidden', text: '', showDot: false, online: false };
}
