import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { type Request, type Response, type NextFunction } from "express";
import { firestore, docToObj } from "@workspace/db";

const JWT_SECRET = process.env["JWT_SECRET"] ?? "yunora-secret-key-change-in-production";

export function signToken(payload: { userId: number; email: string; role: string }): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
}

export function verifyToken(token: string): { userId: number; email: string; role: string } {
  return jwt.verify(token, JWT_SECRET) as { userId: number; email: string; role: string };
}

export function signDangerToken(payload: { userId: number; email: string; role: string }): string {
  return jwt.sign(
    {
      userId: payload.userId,
      email: payload.email,
      role: payload.role,
      scope: "danger_zone",
    },
    JWT_SECRET,
    { expiresIn: "15m" }
  );
}

export function verifyDangerToken(token: string, expectedUserId: number): boolean {
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as { userId?: number; role?: string; scope?: string };
    return (
      decoded?.scope === "danger_zone" &&
      Number(decoded.userId) === Number(expectedUserId) &&
      (decoded.role === "admin" || decoded.role === "superadmin")
    );
  } catch {
    return false;
  }
}

export async function verifyAdminPasswordForUser(
  caller: { userId: number; email: string; role: string },
  password: string,
): Promise<boolean> {
  if (!password || !caller?.userId) return false;

  const userDoc = await firestore.collection("users").doc(String(caller.userId)).get();
  const found = docToObj(userDoc) as any;
  if (found?.isActive && found?.passwordHash) {
    const ok = await bcrypt.compare(password, found.passwordHash);
    if (ok) return true;
  }

  // Fallback for configured admin test account if no passwordHash exists
  try {
    const paymentSnap = await firestore.collection("settings").doc("payment").get();
    if (paymentSnap.exists) {
      const pData = paymentSnap.data() as any;
      if (
        pData?.testAccountEmail &&
        pData?.testAccountPassword &&
        String(caller.email || "").toLowerCase().trim() === String(pData.testAccountEmail).toLowerCase().trim() &&
        password === pData.testAccountPassword
      ) {
        return true;
      }
    }
  } catch {}

  return false;
}

export async function assertDangerZoneAuthorized(req: Request, res: Response): Promise<boolean> {
  const caller = (req as any).user as { userId: number; email: string; role: string } | undefined;
  if (!caller || (caller.role !== "admin" && caller.role !== "superadmin")) {
    res.status(403).json({ error: "Only admins can access the Danger Zone" });
    return false;
  }

  const headerToken = String(req.headers["x-danger-token"] || "").trim();
  if (headerToken && verifyDangerToken(headerToken, caller.userId)) {
    return true;
  }

  const bodyPassword = typeof (req.body as any)?.password === "string" ? (req.body as any).password : "";
  if (bodyPassword && (await verifyAdminPasswordForUser(caller, bodyPassword))) {
    return true;
  }

  res.status(401).json({ error: "Danger Zone password verification required or expired", code: "DANGER_AUTH_REQUIRED" });
  return false;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers["authorization"];
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const token = authHeader.slice(7);
  try {
    const payload = verifyToken(token);
    (req as Request & { user: typeof payload }).user = payload;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}

export function simpleEncrypt(text: string): string {
  const key = JWT_SECRET.slice(0, 32).padEnd(32, "0");
  const encoded = Buffer.from(text).toString("base64");
  const keyBuf = Buffer.from(key);
  const textBuf = Buffer.from(encoded);
  const out = Buffer.alloc(textBuf.length);
  for (let i = 0; i < textBuf.length; i++) {
    out[i] = textBuf[i] ^ keyBuf[i % keyBuf.length];
  }
  return out.toString("hex");
}

export function simpleDecrypt(hex: string): string {
  if (!hex || typeof hex !== "string") return "";
  const val = hex.trim();
  if (!val) return "";

  // If it's already a known plain API key format, return as-is
  if (
    val.startsWith("AIzaSy") ||
    val.startsWith("sk-") ||
    val.startsWith("gsk_") ||
    val.startsWith("ghp_") ||
    val.startsWith("github_pat_") ||
    val.startsWith("xai-") ||
    val.startsWith("nvapi-")
  ) {
    return val;
  }

  // If it's not even a valid hex string, it is already plaintext
  if (!/^[0-9a-fA-F]+$/.test(val) || val.length % 2 !== 0) {
    return val;
  }

  try {
    const key = JWT_SECRET.slice(0, 32).padEnd(32, "0");
    const keyBuf = Buffer.from(key);
    const encBuf = Buffer.from(val, "hex");
    if (encBuf.length === 0) return val;
    const out = Buffer.alloc(encBuf.length);
    for (let i = 0; i < encBuf.length; i++) {
      out[i] = encBuf[i] ^ keyBuf[i % keyBuf.length];
    }
    const b64Str = out.toString("ascii");
    const dec = Buffer.from(b64Str, "base64").toString("utf8");
    if (dec && /^[\x20-\x7E\s]+$/.test(dec) && dec.length >= 6) {
      return dec;
    }
    return val;
  } catch {
    return val;
  }
}
