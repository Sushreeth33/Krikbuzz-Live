import {
  Router,
  type NextFunction,
  type RequestHandler,
  type Response,
} from "express";
import type { DemoLoopHandle } from "../engine/simulator.js";

export interface DemoRouterAuth {
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}

export function createDemoRouter(
  simulatorLoop: DemoLoopHandle,
  auth: DemoRouterAuth,
): Router {
  const router = Router();
  const { requireAuth, requireAdmin } = auth;

  router.get("/status", async (_req, res: Response, next: NextFunction) => {
    try {
      const status = await simulatorLoop.getStatus();
      res.status(200).json(status);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/toggle",
    requireAuth,
    requireAdmin,
    async (_req, res: Response, next: NextFunction) => {
      try {
        const status = await simulatorLoop.togglePause();
        res.status(200).json(status);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/pause",
    requireAuth,
    requireAdmin,
    async (_req, res: Response, next: NextFunction) => {
      try {
        const status = await simulatorLoop.setManualPaused(true);
        res.status(200).json(status);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/resume",
    requireAuth,
    requireAdmin,
    async (_req, res: Response, next: NextFunction) => {
      try {
        const status = await simulatorLoop.setManualPaused(false);
        res.status(200).json(status);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
