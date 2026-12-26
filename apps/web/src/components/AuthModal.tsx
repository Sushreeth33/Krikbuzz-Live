import { useState, type FormEvent } from "react";
import { ApiError } from "../api";

export function AuthModal(props: {
  open: boolean;
  onClose: () => void;
  onLogin: (input: { email: string; password: string }) => Promise<void>;
  onSignup: (input: {
    email: string;
    password: string;
    name: string;
  }) => Promise<void>;
}) {
  const { open, onClose, onLogin, onSignup } = props;
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "login") {
        await onLogin({ email, password });
      } else {
        await onSignup({ name, email, password });
      }
      setPassword("");
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Authentication failed.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-sm rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 id="auth-modal-title" className="text-base font-bold text-[#0F172A]">
            {mode === "login" ? "Sign in to Krikbuzz" : "Create Fan Account"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="rounded-lg px-2 py-1 text-sm text-[#64748B] hover:bg-[#F3F4F6] hover:text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
          >
            ✕
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl bg-[#F3F4F6] p-1">
          {(["login", "signup"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMode(m);
                setError(null);
              }}
              className={`rounded-lg py-1.5 text-xs font-bold transition ${
                mode === m
                  ? "bg-white text-[#1D4ED8] shadow-xs"
                  : "text-[#64748B] hover:text-[#0F172A]"
              }`}
            >
              {m === "login" ? "Sign in" : "Sign up"}
            </button>
          ))}
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3">
          {mode === "signup" && (
            <div>
              <label
                htmlFor="auth-name"
                className="mb-1 block text-xs font-semibold text-[#0F172A]"
              >
                Display name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/25"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="auth-email"
              className="mb-1 block text-xs font-semibold text-[#0F172A]"
            >
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/25"
            />
          </div>

          <div>
            <label
              htmlFor="auth-password"
              className="mb-1 block text-xs font-semibold text-[#0F172A]"
            >
              Password (min 8 chars)
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={8}
              autoComplete={
                mode === "login" ? "current-password" : "new-password"
              }
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/25"
            />
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-[#DC2626]"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-[#1D4ED8] py-2.5 text-sm font-bold text-white transition hover:bg-[#1E40AF] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] disabled:opacity-50"
          >
            {busy
              ? "Please wait..."
              : mode === "login"
                ? "Sign in"
                : "Create account"}
          </button>
        </form>
      </div>
    </div>
  );
}
