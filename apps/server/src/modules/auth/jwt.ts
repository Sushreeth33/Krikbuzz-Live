import jwt, { type SignOptions } from "jsonwebtoken";
import { userRoleSchema, type AuthUser } from "@krikbuzz/shared";

export const PINNED_JWT_ALGORITHM = "HS256" as const;

export interface JwtPayload {
  sub: string;
  email: string;
  name: string;
  role: AuthUser["role"];
}

export function signAuthToken(
  user: AuthUser,
  secret: string,
  expiresIn: string = "7d",
): string {
  const payload: JwtPayload = {
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
  const options: SignOptions = {
    algorithm: PINNED_JWT_ALGORITHM,
    expiresIn: expiresIn as SignOptions["expiresIn"],
  };
  return jwt.sign(payload, secret, options);
}

export function verifyAuthToken(token: string, secret: string): AuthUser {
  const decoded = jwt.verify(token, secret, {
    algorithms: [PINNED_JWT_ALGORITHM],
  });

  if (typeof decoded !== "object" || decoded === null) {
    throw new Error("Invalid token payload");
  }

  const sub = decoded.sub;
  const email = (decoded as Record<string, unknown>).email;
  const name = (decoded as Record<string, unknown>).name;
  const roleParsed = userRoleSchema.safeParse(
    (decoded as Record<string, unknown>).role,
  );

  if (
    typeof sub !== "string" ||
    typeof email !== "string" ||
    typeof name !== "string" ||
    !roleParsed.success
  ) {
    throw new Error("Malformed token claims");
  }

  return {
    id: sub,
    email,
    name,
    role: roleParsed.data,
  };
}
