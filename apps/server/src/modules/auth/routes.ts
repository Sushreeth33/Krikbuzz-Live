import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import {
  loginRequestSchema,
  signupRequestSchema,
  type AuthUser,
} from "@krikbuzz/shared";
import { signAuthToken, verifyAuthToken } from "./jwt.js";
import { hashPassword, verifyPassword } from "./password.js";
import { toPublicUser, type UserStore } from "./store.js";

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

export interface AuthConfig {
  jwtSecret: string;
  jwtExpiresIn: string;
  loginRateLimitMax?: number;
  loginRateLimitWindowMs?: number;
  signupRateLimitMax?: number;
  signupRateLimitWindowMs?: number;
}

export interface AuthMiddlewareOptions {
  /**
   * Optional live DB lookup to verify user still exists and enforce current role
   * so demoted or deleted admins cannot retain privileges until token expiry.
   */
  resolveUser?: (
    userId: string,
  ) => Promise<{ id: string; role: "fan" | "admin"; name?: string; email?: string } | null>;
}

export function createAuthMiddleware(
  jwtSecret: string,
  options?: AuthMiddlewareOptions,
) {
  const requireAuth = (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ): void => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) {
      res.status(401).json({ error: "Missing or invalid Authorization header" });
      return;
    }

    const token = header.slice("Bearer ".length).trim();
    if (!token) {
      res.status(401).json({ error: "Missing bearer token" });
      return;
    }

    let decoded: AuthUser;
    try {
      decoded = verifyAuthToken(token, jwtSecret);
    } catch {
      res.status(401).json({ error: "Invalid or expired token" });
      return;
    }

    if (!options?.resolveUser) {
      req.user = decoded;
      next();
      return;
    }

    void options
      .resolveUser(decoded.id)
      .then((liveUser) => {
        if (!liveUser) {
          res.status(401).json({ error: "Account no longer active" });
          return;
        }
        req.user = {
          ...decoded,
          role: liveUser.role,
          ...(liveUser.name ? { name: liveUser.name } : {}),
          ...(liveUser.email ? { email: liveUser.email } : {}),
        };
        next();
      })
      .catch(() => {
        res.status(503).json({ error: "Unable to verify session right now" });
      });
  };

  const requireAdmin = (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ): void => {
    if (!req.user) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    if (req.user.role !== "admin") {
      res.status(403).json({ error: "Admin access required" });
      return;
    }
    next();
  };

  return { requireAuth, requireAdmin };
}

function createLoginRateLimiter(maxAttempts: number, windowMs: number) {
  const attempts = new Map<string, number[]>();
  const pruneTimer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, timestamps] of attempts.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        attempts.delete(key);
      } else {
        attempts.set(key, fresh);
      }
    }
  }, Math.max(windowMs, 60_000));
  pruneTimer.unref();

  return (key: string): boolean => {
    const now = Date.now();
    const cutoff = now - windowMs;
    const recent = (attempts.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= maxAttempts) {
      attempts.set(key, recent);
      return false;
    }
    recent.push(now);
    attempts.set(key, recent);
    return true;
  };
}

function isUniqueViolation(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const code = (err as { code?: string; cause?: { code?: string } }).code;
  const causeCode = (err as { cause?: { code?: string } }).cause?.code;
  return code === "23505" || causeCode === "23505";
}

export function createAuthRouter(
  userStore: UserStore,
  config: AuthConfig,
): Router {
  const router = Router();
  const checkLoginLimit = createLoginRateLimiter(
    config.loginRateLimitMax ?? 10,
    config.loginRateLimitWindowMs ?? 60_000,
  );
  const checkSignupLimit = createLoginRateLimiter(
    config.signupRateLimitMax ?? 100,
    config.signupRateLimitWindowMs ?? 15 * 60_000,
  );

  router.post("/signup", async (req: Request, res: Response) => {
    // Validate body BEFORE incrementing signup limiter so typos don't burn quota.
    const parsed = signupRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid signup payload",
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const signupIp = req.ip ?? "unknown";
    if (!checkSignupLimit(signupIp)) {
      res.setHeader(
        "Retry-After",
        String(Math.ceil((config.signupRateLimitWindowMs ?? 15 * 60_000) / 1000)),
      );
      res
        .status(429)
        .json({ error: "Too many signups from this IP. Please try again later." });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    try {
      const existing = await userStore.findByEmail(email);
      if (existing) {
        res.status(409).json({ error: "Email already registered" });
        return;
      }

      const passwordHash = await hashPassword(parsed.data.password);
      // Security invariant: always hardcode role='fan' on signup.
      const created = await userStore.createUser({
        email,
        passwordHash,
        name: parsed.data.name,
        role: "fan",
      });

      const user = toPublicUser(created);
      const token = signAuthToken(user, config.jwtSecret, config.jwtExpiresIn);
      res.status(201).json({ token, user });
    } catch (err) {
      if (isUniqueViolation(err)) {
        res.status(409).json({ error: "Email already registered" });
        return;
      }
      res.status(500).json({ error: "Signup failed" });
    }
  });

  router.post("/login", async (req: Request, res: Response) => {
    const parsed = loginRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid login payload",
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const rateKey = `${req.ip ?? "unknown"}:${email}`;
    if (!checkLoginLimit(rateKey)) {
      res
        .status(429)
        .json({ error: "Too many login attempts. Please try again later." });
      return;
    }

    try {
      const existing = await userStore.findByEmail(email);
      if (!existing) {
        res.status(401).json({ error: "Invalid email or password" });
        return;
      }

      const valid = await verifyPassword(
        parsed.data.password,
        existing.passwordHash,
      );
      if (!valid) {
        res.status(401).json({ error: "Invalid email or password" });
        return;
      }

      const user = toPublicUser(existing);
      const token = signAuthToken(user, config.jwtSecret, config.jwtExpiresIn);
      res.status(200).json({ token, user });
    } catch {
      res.status(500).json({ error: "Login failed" });
    }
  });

  return router;
}
