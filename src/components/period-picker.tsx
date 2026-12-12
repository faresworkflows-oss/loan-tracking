import { useState } from "react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PERIOD_LABELS, periodFor, type Period, type PeriodPreset } from "@/lib/branches";
import { formatDate } from "@/lib/format";

/** The reporting period for branch figures. Defaults to this month. */
export function usePeriod() {
  const [preset, setPreset] = useState<PeriodPreset>("this_month");
  const [custom, setCustom] = useState(() => {
    const p = periodFor("this_month");
    return { from: p.from, to: p.to };
  });
  const period = periodFor(preset, custom);
  return { period, preset, setPreset, custom, setCustom };
}

export function periodText(period: Period) {
  return period.from === period.to
    ? formatDate(period.from)
    : `${formatDate(period.from)} – ${formatDate(period.to)}`;
}

export function PeriodPicker({ state }: { state: ReturnType<typeof usePeriod> }) {
  const { preset, setPreset, custom, setCustom } = state;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={preset} onValueChange={(v) => setPreset(v as PeriodPreset)}>
        <SelectTrigger className="w-[160px]" aria-label="Period">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(PERIOD_LABELS) as PeriodPreset[]).map((p) => (
            <SelectItem key={p} value={p}>
              {PERIOD_LABELS[p]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {preset === "custom" ? (
        <>
          <Input
            type="date"
            value={custom.from}
            onChange={(e) => setCustom({ ...custom, from: e.target.value })}
            className="w-[160px]"
            aria-label="From"
          />
          <span className="text-muted-foreground text-sm">to</span>
          <Input
            type="date"
            value={custom.to}
            onChange={(e) => setCustom({ ...custom, to: e.target.value })}
            className="w-[160px]"
            aria-label="To"
          />
        </>
      ) : (
        <span className="text-muted-foreground text-sm">{periodText(state.period)}</span>
      )}
    </div>
  );
}
