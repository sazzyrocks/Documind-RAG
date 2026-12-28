import "dotenv/config";

const nodeEnv = process.env.NODE_ENV || "development";
const rawJwtSecret = process.env.JWT_SECRET || "";
const isWeakSecret =
  !rawJwtSecret ||
  rawJwtSecret.length < 24 ||
  rawJwtSecret.includes("change-me") ||
  rawJwtSecret.includes("dev-documind");

if (nodeEnv === "production" && isWeakSecret) {
  throw new Error(
    "FATAL: JWT_SECRET must be set to a strong random value (at least 24 chars) in production."
  );
}

export const config = {
  port: Number(process.env.PORT || 3001),
  nodeEnv,
  corsOrigin: process.env.CORS_ORIGIN || "http://localhost:5173",
  jwtSecret: rawJwtSecret || "dev-documind-secret-change-in-production",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
  mysql: {
    host: process.env.MYSQL_HOST || "localhost",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "documind",
    password: process.env.MYSQL_PASSWORD || "documind_pass",
    database: process.env.MYSQL_DATABASE || "documind",
  },
  aiServiceUrl: (process.env.AI_SERVICE_URL || "http://localhost:8000").replace(/\/$/, ""),
  aiServiceInternalKey: process.env.AI_SERVICE_INTERNAL_KEY || "",
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB || 20),
};
