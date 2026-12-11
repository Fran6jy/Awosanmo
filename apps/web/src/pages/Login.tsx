import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, logout, setTokens } from "../lib/api";
import { cachedWallpaper } from "../components/Shell";

type Session = { token: string };
type LoginResult = Session | { twoFactorRequired: true; ticket: string };

export function Login() {
  const nav = useNavigate();
  const locked = useLocation().pathname === "/lock";
  const finish = () => { localStorage.removeItem("awosanmo-locked"); nav(locked ? (sessionStorage.getItem("awosanmo-lock-return") ?? "/") : "/", { replace: true }); };
  const [mode, setMode] = useState<"login" | "register">("login");
  const rememberedEmail = localStorage.getItem("awosanmo-last-email") ?? "";
  const [email, setEmail] = useState(rememberedEmail);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const appConfig = useQuery({ queryKey: ["app-config"], queryFn: () => api<{ allowRegistration: boolean }>("/api/app-config"), staleTime: 60_000 });
  // 2FA step
  const [ticket, setTicket] = useState<string | null>(null);
  const [code, setCode] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const path = mode === "login" ? "/api/login" : "/api/register";
      const result = await api<LoginResult>(path, { method: "POST", body: JSON.stringify({ email, password }) });
      if ("twoFactorRequired" in result) {
        setTicket(result.ticket);
      } else {
        localStorage.setItem("awosanmo-last-email", email.trim());
        setTokens(result);
        finish();
      }
    } catch (e) {
      const msg = (e as Error).message;
      setError(
        mode === "register"
          ? (/disabled/i.test(msg) ? "Account creation is currently disabled." : /exists/i.test(msg) ? "An account with that email already exists." : "Could not create account. Use a valid email and 8+ char password.")
          : "Invalid email or password.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const session = await api<Session>("/api/login/2fa", { method: "POST", body: JSON.stringify({ ticket, code }) });
      localStorage.setItem("awosanmo-last-email", email.trim());
      setTokens(session);
      finish();
    } catch {
      setError("Invalid or expired code.");
    } finally {
      setBusy(false);
    }
  }

  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 15_000); return () => clearInterval(timer); }, []);
  const initial = (email.trim()[0] ?? "A").toUpperCase();
  const heading = ticket ? "Two-factor code" : locked ? (rememberedEmail.split("@")[0] || "Locked") : mode === "login" ? (rememberedEmail ? "Welcome back" : "Sign in") : "Create account";
  const hint = ticket ? "Enter the 6-digit code from your authenticator app." : locked ? "Enter your password to unlock." : mode === "login" ? "Sign in to your private cloud." : "Your files stay private to your account.";

  return (
    <main className="lock-screen" style={(() => { const w = cachedWallpaper(); return w ? { backgroundImage: `linear-gradient(rgba(6,12,24,.08), rgba(6,12,24,.42)), url(${w})` } : undefined; })()}>
      <div className="lock-clock" aria-hidden="true">
        <span>{now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</span>
        <strong>{now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</strong>
      </div>
      <form onSubmit={ticket ? submitCode : submit} className="lock-panel" aria-labelledby="lock-heading">
        <span className="lock-avatar" aria-hidden="true">{ticket ? "🔒" : initial}</span>
        <h1 id="lock-heading">{heading}</h1>
        <p className="lock-hint">{hint}</p>
        {ticket ? (
          <input autoFocus aria-label="Authentication code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className="lock-field lock-code" placeholder="••••••" />
        ) : (<>
          {(!locked || !rememberedEmail) && <input id="email" aria-label="Email" type="email" autoComplete="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className="lock-field" autoFocus={!rememberedEmail} required />}
          <div className="lock-password">
            <input id="password" aria-label="Password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} className="lock-field" autoFocus={Boolean(rememberedEmail) || locked} required />
            <button disabled={busy || !email || !password} aria-label={mode === "login" ? "Sign in" : "Create account"} className="lock-go">{busy ? <span className="lock-spinner" /> : "→"}</button>
          </div>
        </>)}
        <p role="alert" className="lock-error">{error}</p>
        {ticket ? (<>
          <button disabled={busy || code.length !== 6} className="lock-primary">{busy ? "Verifying…" : "Verify"}</button>
          <button type="button" onClick={() => { setTicket(null); setCode(""); setError(""); }} className="lock-link">Back</button>
        </>) : locked ? (
          <button type="button" onClick={() => { localStorage.removeItem("awosanmo-locked"); void logout(); }} className="lock-link">Not you? Log out</button>
        ) : appConfig.data?.allowRegistration ? (
          <button type="button" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }} className="lock-link">
            {mode === "login" ? "New here? Create an account" : "Already have an account? Sign in"}
          </button>
        ) : null}
      </form>
    </main>
  );
}
