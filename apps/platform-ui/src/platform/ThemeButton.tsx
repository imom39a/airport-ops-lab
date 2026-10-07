import { useEffect, useState } from "react";
import { Button } from "@airline/ui";

export function ThemeButton() {
  const [theme, setTheme] = useState(() => localStorage.getItem("airline-platform-theme") === "dark" ? "dark" : "light");
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem("airline-platform-theme", theme); }, [theme]);
  return <Button variant="ghost" aria-label={theme === "light" ? "Use dark theme" : "Use light theme"} onClick={() => setTheme(theme === "light" ? "dark" : "light")}>{theme === "light" ? "◐" : "☼"}</Button>;
}
