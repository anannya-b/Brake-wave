import { useBusStatus } from '../iot/bus';

export function ModeBadge() {
  const { mode, status, detail } = useBusStatus();
  const dot = status === 'connected' ? 'bg-emerald-400' : status === 'connecting' ? 'bg-amber-400 animate-pulse' : 'bg-red-500';
  const label = mode === 'aws' ? (status === 'connected' ? 'Live AWS' : 'AWS: ' + status) : 'Local demo mode';
  return (
    <span title={detail} data-testid="mode-badge" data-mode={mode}
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${mode === 'aws' ? 'border-emerald-700 text-emerald-300' : 'border-amber-600 text-amber-300'}`}>
      <span className={`h-2.5 w-2.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}
