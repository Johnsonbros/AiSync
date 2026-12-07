import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
// The A2UI Icon component draws its glyphs from this font.
import "material-icons/iconfont/filled.css";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
