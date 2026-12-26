import { Router, type NextFunction, type Response } from "express";
import type { DemoLoopHandle } from "../engine/simulator.js";

export function createDemoRouter(simulatorLoop: DemoLoopHandle): Router {
  const router = Router();

  router.get("/status", async (_req, res: Response, next: NextFunction) => {
    try {
      const status = await simulatorLoop.getStatus();
      res.status(200).json(status);
    } catch (err) {
      next(err);
    }
  });

  router.post("/toggle", async (_req, res: Response, next: NextFunction) => {
    try {
      const status = await simulatorLoop.togglePause();
      res.status(200).json(status);
    } catch (err) {
      next(err);
    }
  });

  router.post("/pause", async (_req, res: Response, next: NextFunction) => {
    try {
      const status = await simulatorLoop.setManualPaused(true);
      res.status(200).json(status);
    } catch (err) {
      next(err);
    }
  });

  router.post("/resume", async (_req, res: Response, next: NextFunction) => {
    try {
      const status = await simulatorLoop.setManualPaused(false);
      res.status(200).json(status);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
