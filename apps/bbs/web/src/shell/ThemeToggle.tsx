/** One button, three states (跟随系统 → 浅色 → 深色). */
import { Monitor, Moon, Sun } from "lucide-react";

import { themeLabel } from "./theme.ts";
import { useTheme } from "./useTheme.ts";

const ICONS = { system: Monitor, light: Sun, dark: Moon };

export function ThemeToggle() {
  const { theme, cycle } = useTheme();
  const Icon = ICONS[theme];
  const label = `主题：${themeLabel(theme)}`;
  return (
    <button
      type="button"
      className="grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-ink"
      aria-label={label}
      title={label}
      onClick={cycle}
    >
      <Icon className="size-3.5" />
    </button>
  );
}
