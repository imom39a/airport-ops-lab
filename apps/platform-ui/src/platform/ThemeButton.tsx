import { Button } from "@airline/ui";
import { useTheme } from "./theme";

/** Sign-in has no Settings dialog, so it keeps a direct theme control. */
export function ThemeButton() {
  const [theme, setTheme] = useTheme();
  return <Button variant="ghost" aria-label={theme === "light" ? "Use dark theme" : "Use light theme"} onClick={() => setTheme(theme === "light" ? "dark" : "light")}>{theme === "light" ? "◐" : "☼"}</Button>;
}
