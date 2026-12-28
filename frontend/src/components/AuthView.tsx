import { useState, type FormEvent } from "react";
import { ShieldCheck, Cpu, FileSearch, Eye, EyeOff } from "lucide-react";
import { api, setToken } from "../api";
import type { User } from "../types";

interface AuthViewProps {
  onAuthenticated: (user: User) => void;
}

export function AuthView({ onAuthenticated }: AuthViewProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const result =
        mode === "register"
          ? await api.register({ name: name.trim(), email: email.trim(), password })
          : await api.login({ email: email.trim(), password });
      setToken(result.token);
      onAuthenticated(result.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth-shell">
      <div className="auth-grid">
        <section className="auth-brand" aria-label="About DocuMind AI">
          <div className="brand-row">
            <span className="brand-mark" aria-hidden="true">
              <ShieldCheck size={20} />
            </span>
            <span className="brand-name">DocuMind AI</span>
          </div>
          <h1>Ask your documents. Verify every claim.</h1>
          <p className="auth-lead">
            Local retrieval with hybrid search, reranking, and exact page citations.
          </p>
          <ul className="auth-features">
            <li>
              <FileSearch size={18} aria-hidden="true" />
              <span>Hybrid vector and lexical search with Reciprocal Rank Fusion</span>
            </li>
            <li>
              <ShieldCheck size={18} aria-hidden="true" />
              <span>Inline citations linking directly to page numbers and excerpts</span>
            </li>
            <li>
              <Cpu size={18} aria-hidden="true" />
              <span>Runs locally on your machine with Ollama and Qdrant</span>
            </li>
          </ul>
        </section>

        <section className="auth-card" aria-labelledby="auth-heading">
          <div className="auth-tabs" role="tablist" aria-label="Account access">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              className={mode === "login" ? "auth-tab active" : "auth-tab"}
              onClick={() => {
                setMode("login");
                setError(null);
              }}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "register"}
              className={mode === "register" ? "auth-tab active" : "auth-tab"}
              onClick={() => {
                setMode("register");
                setError(null);
              }}
            >
              Create account
            </button>
          </div>

          <h2 id="auth-heading" className="auth-title">
            {mode === "login" ? "Welcome back" : "Set up your workspace"}
          </h2>

          <form onSubmit={handleSubmit} className="auth-form">
            {mode === "register" && (
              <div className="field">
                <label htmlFor="auth-name">Full name</label>
                <input
                  id="auth-name"
                  type="text"
                  autoComplete="name"
                  required
                  minLength={2}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                />
              </div>
            )}

            <div className="field">
              <label htmlFor="auth-email">Email address</label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </div>

            <div className="field">
              <label htmlFor="auth-password">Password</label>
              <div className="password-wrap">
                <input
                  id="auth-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                />
                <button
                  type="button"
                  className="icon-btn password-toggle"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}

            <button type="submit" className="btn-primary auth-submit" disabled={loading}>
              {loading
                ? mode === "login"
                  ? "Signing in…"
                  : "Creating account…"
                : mode === "login"
                  ? "Sign in"
                  : "Create workspace"}
            </button>
          </form>
        </section>
      </div>
    </main>
  );
}
