import { useEffect, useState } from "react";
import { Button } from "@airline/ui";

type Theme = "light" | "dark";
function initialTheme(): Theme {
  // Keep the applied choice across login/shell mounts even if persistence fails.
  const current = document.documentElement.dataset.theme;
  if (current === "light" || current === "dark") return current;
  try { return localStorage.getItem("airline-platform-theme") === "dark" ? "dark" : "light"; }
  catch { return "light"; }
}
export function ThemeButton() {
  const [theme, setTheme] = useState(initialTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("airline-platform-theme", theme); }
    catch { /* Theme storage is optional; the current document keeps the choice. */ }
  }, [theme]);
  return <Button variant="ghost" aria-label={theme === "light" ? "Use dark theme" : "Use light theme"} onClick={() => setTheme(current => current === "light" ? "dark" : "light")}>{theme === "light" ? "◐" : "☼"}</Button>;
}
