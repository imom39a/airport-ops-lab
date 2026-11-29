import type { Preview } from "@storybook/react-vite";
import { createElement, useEffect, useLayoutEffect } from "react";
import { setDeveloperMode } from "../src/developer-mode";
import "../src/styles.css";

const preview: Preview = {
  initialGlobals: { theme: "light", developerMode: "off" },
  globalTypes: {
    theme: {
      description: "Document theme, including portaled controls",
      toolbar: { icon: "circlehollow", items: [{ value: "light", title: "Light" }, { value: "dark", title: "Dark" }], dynamicTitle: true },
    },
    developerMode: {
      description: "Developer mode: show lab and diagnostic detail",
      toolbar: { icon: "wrench", items: [{ value: "off", title: "Developer mode off" }, { value: "on", title: "Developer mode on" }], dynamicTitle: true },
    },
  },
  decorators: [function CatalogTheme(Story, context) {
    const theme = context.globals.theme === "dark" ? "dark" : "light";
    const developer = (context.parameters.developerMode ?? context.globals.developerMode) === "on";
    useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
    useLayoutEffect(() => { setDeveloperMode(developer); }, [developer]);
    return createElement("div", { className: `w-full min-w-0 bg-background text-foreground ${context.parameters.layout === "fullscreen" ? "" : "max-w-6xl"}` }, createElement(Story));
  }],
  parameters: {
    layout: "centered",
    controls: { expanded: true },
    options: { storySort: { order: ["Catalog", "Controls", "App"] } },
  },
};
export default preview;
