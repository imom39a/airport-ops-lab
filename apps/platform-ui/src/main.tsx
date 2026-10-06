import React from "react";
import { createRoot } from "react-dom/client";
import "@airline/ui/styles.css";
import { PlatformEntry } from "./PlatformEntry";

createRoot(document.getElementById("root")!).render(<React.StrictMode><PlatformEntry /></React.StrictMode>);
