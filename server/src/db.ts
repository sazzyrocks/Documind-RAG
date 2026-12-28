import mysql from "mysql2/promise";
import { config } from "./config.js";

export const pool = mysql.createPool({
  host: config.mysql.host,
  port: config.mysql.port,
  user: config.mysql.user,
  password: config.mysql.password,
  database: config.mysql.database,
  allowPublicKeyRetrieval: process.env.MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL !== "false",
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  namedPlaceholders: false,
});

export async function initDatabase(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id CHAR(36) PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      email VARCHAR(255) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS documents (
      id CHAR(36) PRIMARY KEY,
      user_id CHAR(36) NOT NULL,
      filename VARCHAR(255) NOT NULL,
      file_type VARCHAR(20) NOT NULL,
      size_bytes INT UNSIGNED NOT NULL,
      content_hash CHAR(64) NOT NULL,
      page_count INT UNSIGNED NOT NULL DEFAULT 0,
      chunk_count INT UNSIGNED NOT NULL DEFAULT 0,
      status ENUM('processing', 'indexed', 'failed') NOT NULL DEFAULT 'processing',
      error_message TEXT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_user_hash (user_id, content_hash),
      INDEX idx_docs_user (user_id, created_at DESC),
      CONSTRAINT fk_docs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS conversations (
      id CHAR(36) PRIMARY KEY,
      user_id CHAR(36) NOT NULL,
      title VARCHAR(255) NOT NULL DEFAULT 'New Conversation',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_conv_user (user_id, updated_at DESC),
      CONSTRAINT fk_conv_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS messages (
      id CHAR(36) PRIMARY KEY,
      conversation_id CHAR(36) NOT NULL,
      role ENUM('user', 'assistant') NOT NULL,
      content LONGTEXT NOT NULL,
      model VARCHAR(120) NULL,
      retrieval_meta JSON NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_msg_conv (conversation_id, created_at ASC),
      CONSTRAINT fk_msg_conv FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS message_citations (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      message_id CHAR(36) NOT NULL,
      citation_index INT UNSIGNED NOT NULL,
      chunk_id VARCHAR(64) NOT NULL,
      document_id CHAR(36) NOT NULL,
      source_file VARCHAR(255) NOT NULL,
      page_number INT UNSIGNED NOT NULL,
      score DOUBLE NOT NULL,
      excerpt TEXT NOT NULL,
      char_start INT UNSIGNED NOT NULL DEFAULT 0,
      char_end INT UNSIGNED NOT NULL DEFAULT 0,
      INDEX idx_cit_msg (message_id, citation_index ASC),
      CONSTRAINT fk_cit_msg FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
}

export async function checkMysqlHealth(): Promise<{ ok: boolean; detail: string }> {
  try {
    await pool.query("SELECT 1");
    return { ok: true, detail: `connected (${config.mysql.host}:${config.mysql.port})` };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, detail: message };
  }
}
