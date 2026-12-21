"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";

const key = "bizmaster.theme";
const changed = "bizmaster:theme";
type Theme = "light" | "dark" | "system";
let temporary: Theme | undefined;

function readTheme(): Theme {
  if (temporary) return temporary;
  try {
    const value = localStorage.getItem(key);
    if (value === "light" || value === "dark") return value;
  } catch {
    // Browser storage may be disabled.
  }
  return "system";
}

function chooseTheme(theme: Theme) {
  try {
    if (theme === "system") localStorage.removeItem(key);
    else localStorage.setItem(key, theme);
    temporary = undefined;
  } catch {
    temporary = theme;
  }
  window.dispatchEvent(new Event(changed));
}

function subscribe(update: () => void) {
  window.addEventListener(changed, update);
  window.addEventListener("storage", update);
  return () => {
    window.removeEventListener(changed, update);
    window.removeEventListener("storage", update);
  };
}

function useTheme() {
  return useSyncExternalStore(subscribe, readTheme, () => "system");
}

export function WorkspaceTheme({ children }: { children: ReactNode }) {
  return <div className={"workspace " + useTheme()}>{children}</div>;
}

export function ThemeToggle() {
  return (["dark", "light"] as const).map((theme) => {
    const label = `Switch to ${theme} mode`;
    const Icon = theme === "dark" ? Moon : Sun;
    return (
      <button
        key={theme}
        type="button"
        className={`icon switch-to-${theme}`}
        aria-label={label}
        title={label}
        onClick={() => chooseTheme(theme)}
      >
        <Icon />
      </button>
    );
  });
}

export function ThemePicker({ className }: { className: string }) {
  const selected = useTheme();
  return (
    <fieldset>
      <legend>Theme on this browser</legend>
      <div className={className}>
        {(
          [
            ["system", Monitor],
            ["light", Sun],
            ["dark", Moon],
          ] as const
        ).map(([theme, Icon]) => (
          <button
            key={theme}
            type="button"
            aria-pressed={selected === theme}
            onClick={() => chooseTheme(theme)}
          >
            <Icon aria-hidden="true" /> {theme[0].toUpperCase() + theme.slice(1)}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
