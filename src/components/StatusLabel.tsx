import { AlertTriangle, CheckCircle2, Clock, MinusCircle, XCircle } from 'lucide-react';

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

const TONE_CLASSES: Record<Tone, string> = {
  success: 'text-[#39865A] bg-[#39865A]/10 border-[#39865A]/25',
  warning: 'text-[#9A6F0F] bg-[#D6A32C]/15 border-[#D6A32C]/35',
  danger: 'text-[#C84B4B] bg-[#C84B4B]/10 border-[#C84B4B]/25',
  info: 'text-[#17365D] bg-[#EBF1F8] border-[#17365D]/20',
  neutral: 'text-slate-700 bg-slate-100 border-slate-200',
};

export function StatusLabel({
  label,
  tone,
}: {
  label: string;
  tone: Tone;
}) {
  const Icon =
    tone === 'success'
      ? CheckCircle2
      : tone === 'warning'
        ? AlertTriangle
        : tone === 'danger'
          ? XCircle
          : tone === 'info'
            ? Clock
            : MinusCircle;

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-xs font-semibold rounded border whitespace-nowrap ${TONE_CLASSES[tone]}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function stockStatusProps(status: string): { label: string; tone: Tone } {
  switch (status) {
    case 'OUT_OF_STOCK':
      return { label: 'Out of Stock', tone: 'danger' };
    case 'CRITICAL':
      return { label: 'Critical Stock', tone: 'danger' };
    case 'LOW':
      return { label: 'Low Stock', tone: 'warning' };
    default:
      return { label: 'Normal', tone: 'success' };
  }
}

export function poStatusProps(
  status: string,
  isOverdue?: boolean
): { label: string; tone: Tone } {
  if (isOverdue) {
    return { label: `${status} (Overdue)`, tone: 'danger' };
  }
  switch (status) {
    case 'Completed':
      return { label: 'Completed', tone: 'success' };
    case 'Partially Received':
      return { label: 'Partially Received', tone: 'warning' };
    case 'Cancelled':
      return { label: 'Cancelled', tone: 'neutral' };
    default:
      return { label: 'Pending', tone: 'info' };
  }
}
