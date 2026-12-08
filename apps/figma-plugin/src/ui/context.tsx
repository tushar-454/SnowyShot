import { createContext, useContext } from "react";
import type { Controller } from "./controller";

export const ControllerContext = createContext<Controller | undefined>(
  undefined,
);

export function useController(): Controller {
  const controller = useContext(ControllerContext);
  if (!controller) throw new Error("Controller is not available.");
  return controller;
}
