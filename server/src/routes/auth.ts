import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { Router, type Response } from "express";
import type { RowDataPacket } from "mysql2/promise";
import { z } from "zod";
import { pool } from "../db.js";
import {
  requireAuth,
  signToken,
  type AuthenticatedRequest,
} from "../middleware/auth.js";

export const authRouter = Router();

const registerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(255),
  password: z.string().min(6).max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

interface UserRow extends RowDataPacket {
  id: string;
  name: string;
  email: string;
  password_hash: string;
}

authRouter.post("/register", async (req, res: Response) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid input." });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const [existing] = await pool.query<UserRow[]>(
    "SELECT id FROM users WHERE email = ? LIMIT 1",
    [email]
  );
  if (existing.length > 0) {
    res.status(409).json({ error: "An account with that email already exists." });
    return;
  }

  const userId = crypto.randomUUID();
  const passwordHash = await bcrypt.hash(parsed.data.password, 10);
  await pool.query(
    "INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)",
    [userId, parsed.data.name, email, passwordHash]
  );

  const user = { id: userId, name: parsed.data.name, email };
  const token = signToken(user);
  res.status(201).json({ token, user });
});

authRouter.post("/login", async (req, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Email and password are required." });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const [rows] = await pool.query<UserRow[]>(
    "SELECT id, name, email, password_hash FROM users WHERE email = ? LIMIT 1",
    [email]
  );
  const userRow = rows[0];
  if (!userRow) {
    res.status(401).json({ error: "Invalid email or password." });
    return;
  }

  const matches = await bcrypt.compare(parsed.data.password, userRow.password_hash);
  if (!matches) {
    res.status(401).json({ error: "Invalid email or password." });
    return;
  }

  const user = { id: userRow.id, name: userRow.name, email: userRow.email };
  const token = signToken(user);
  res.json({ token, user });
});

authRouter.get("/me", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json({ user: req.user });
});
