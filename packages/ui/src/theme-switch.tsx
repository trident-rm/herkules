/**
 * The three-way theme switch for console apps. System is the absence of both
 * `data-theme` and the stored value, so the OS preference is never frozen
 * into a browser. Storage is per origin, so each subdomain remembers its own.
 */
import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "@herkules/ui/lib/utils";

type Theme = "system" | "light" | "dark";
const THEMES: { value: Theme; icon: LucideIcon; label: string }[] = [
  { value: "system", icon: Monitor, label: "System theme" },
  { value: "light", icon: Sun, label: "Light theme" },
  { value: "dark", icon: Moon, label: "Dark theme" },
];

function storedTheme(): Theme {
  try {
    const t = localStorage.getItem("theme");
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

/** Applies the saved theme; call it before the first render. */
export function applyTheme(theme: Theme = storedTheme()) {
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

export function ThemeSwitch({ className }: { className?: string }) {
  const [theme, setTheme] = useState(storedTheme);
  return (
    <div className={cn("flex gap-0.5", className)} role="radiogroup" aria-label="Theme">
      {THEMES.map(({ value, icon: Icon, label }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={theme === value}
          aria-label={label}
          title={label}
          className={cn(
            "grid size-7 place-items-center rounded-md text-muted-foreground hover:text-foreground",
            theme === value && "bg-surface-2 text-foreground",
          )}
          onClick={() => {
            setTheme(value);
            applyTheme(value);
            try {
              if (value === "system") localStorage.removeItem("theme");
              else localStorage.setItem("theme", value);
            } catch {
              // Private windows may refuse storage; the theme still applies for this visit.
            }
          }}
        >
          <Icon className="size-3.5" />
        </button>
      ))}
    </div>
  );
}
