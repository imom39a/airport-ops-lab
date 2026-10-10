import type { Preview } from "@storybook/react-vite";
import { createElement, useEffect } from "react";
import "../src/styles.css";

const preview: Preview = {
  initialGlobals: { theme: "light" },
  globalTypes: {
    theme: {
      description: "Document theme, including portaled controls",
      toolbar: { icon: "circlehollow", items: [{ value: "light", title: "Light" }, { value: "dark", title: "Dark" }], dynamicTitle: true },
    },
  },
  decorators: [function CatalogTheme(Story, context) {
    const theme = context.globals.theme === "dark" ? "dark" : "light";
    useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
    return createElement("div", { className: `w-full min-w-0 bg-background text-foreground ${context.parameters.layout === "fullscreen" ? "" : "max-w-6xl"}` }, createElement(Story));
  }],
  parameters: {
    layout: "centered",
    controls: { expanded: true },
    options: { storySort: { order: ["Catalog", "Controls", "App"] } },
  },
};
export default preview;
