import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "./App";
import frameScript from "virtual:frame-script";
import { bundledFont } from "./bundled-fonts";
import { ControllerContext } from "./context";
import { Controller } from "./controller";
import { createFigmaTransport } from "./transport";

const controller = new Controller(
  createFigmaTransport(),
  bundledFont,
  frameScript,
);
controller.start();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ControllerContext.Provider value={controller}>
      <App />
    </ControllerContext.Provider>
  </StrictMode>,
);
