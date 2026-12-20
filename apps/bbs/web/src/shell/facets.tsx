/** Typed values: one icon per facet, so 学校, 兵种 and 方向 read apart at a glance. */
import { Button } from "@herkules/ui/components/button";
import { Input } from "@herkules/ui/components/input";
import { cn } from "@herkules/ui/lib/utils";
import {
  Bot,
  CalendarDays,
  ChevronDown,
  Compass,
  FileText,
  School,
  X,
  type LucideIcon,
} from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import type { Facet, FacetOption } from "../articles/model.ts";

export const FACET_ICONS: Record<Facet, LucideIcon> = {
  field: Compass,
  robot: Bot,
  kind: FileText,
  school: School,
  season: CalendarDays,
};

export const CHIP =
  "inline-flex items-center gap-1 rounded-[4px] bg-surface-2 px-1.5 py-px text-xs whitespace-nowrap text-ink-2";

/** The inside of a chip or link: the facet's icon, then the value. */
export function Typed({ facet, children }: { facet: Facet; children: ReactNode }) {
  const Icon = FACET_ICONS[facet];
  return (
    <>
      <Icon className="size-3 flex-none text-muted-foreground" aria-hidden="true" />
      {children}
    </>
  );
}

export interface FacetGroup<K extends string> {
  readonly key: K;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly value: string | number | undefined;
  readonly options: readonly FacetOption[];
}

/** Past this many options the panel gets its own filter box. */
const MANY = 24;

/**
 * One row of facet buttons. A button opens its options below the row; a chosen
 * value replaces the button's label and clears with its ×.
 */
export function FacetBar<K extends string>({
  groups,
  onChange,
  children,
}: {
  groups: readonly FacetGroup<K>[];
  onChange: (key: K, value: string | number | undefined) => void;
  children?: ReactNode;
}) {
  const [openKey, setOpenKey] = useState<K | null>(null);
  const [needle, setNeedle] = useState("");
  const panel = useId();
  const open = groups.find((group) => group.key === openKey);
  const shown = open?.options.filter((option) => String(option.value).includes(needle.trim()));

  function toggle(key: K) {
    setOpenKey(openKey === key ? null : key);
    setNeedle("");
  }

  return (
    <div className="mb-4">
      <div className="flex flex-wrap items-center gap-2">
        {groups.map(({ key, label, icon: Icon, value, options }) => {
          if (options.length === 0 && value === undefined) return null;
          return (
            <span
              key={key}
              className={cn(
                "inline-flex h-8 items-center rounded-md border bg-surface",
                value !== undefined && "border-accent bg-accent-soft",
                openKey === key && "border-ink-2",
              )}
            >
              <button
                type="button"
                className="flex h-full cursor-pointer items-center gap-1.5 px-2.5 text-[13px]"
                aria-expanded={openKey === key}
                aria-controls={panel}
                aria-label={value === undefined ? label : `${label}：${value}`}
                onClick={() => toggle(key)}
              >
                <Icon className="size-3.5 text-muted-foreground" />
                {value === undefined ? label : <span className="font-medium">{value}</span>}
                {value === undefined && (
                  <ChevronDown
                    className={cn(
                      "size-3 text-muted-foreground transition-transform",
                      openKey === key && "rotate-180",
                    )}
                  />
                )}
              </button>
              {value !== undefined && (
                <button
                  type="button"
                  className="grid h-full w-7 cursor-pointer place-items-center text-muted-foreground hover:text-ink"
                  aria-label={`清除${label}`}
                  onClick={() => onChange(key, undefined)}
                >
                  <X className="size-3.5" />
                </button>
              )}
            </span>
          );
        })}
        {children}
      </div>
      {open && (
        <div id={panel} className="mt-2 rounded-md border bg-surface p-3" role="group">
          {open.options.length > MANY && (
            <Input
              autoFocus
              className="mb-2.5 h-8 max-w-60 bg-paper"
              aria-label={`筛选${open.label}`}
              placeholder={`筛选${open.label}`}
              value={needle}
              onChange={(event) => setNeedle(event.target.value)}
            />
          )}
          <div className="flex max-h-56 flex-wrap gap-1 overflow-y-auto">
            {shown?.map(({ value, count }) => (
              <Button
                key={value}
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 px-2 text-[13px] font-normal hover:bg-surface-2 hover:text-ink aria-pressed:bg-accent aria-pressed:text-accent-ink dark:hover:bg-surface-2"
                aria-pressed={open.value === value}
                onClick={() => {
                  onChange(open.key, open.value === value ? undefined : value);
                  setOpenKey(null);
                }}
              >
                {value}
                <span className="text-xs opacity-65">{count}</span>
              </Button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
