import { lazy, Suspense, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import "@/lib/settings";
import { useStore } from "@/lib/store";

const Editor = lazy(() => import("./Editor"));

function Loading({ children }: { children: string }) {
  return <div className="flex h-screen items-center justify-center text-sm text-muted-foreground" role="status">{children}</div>;
}

export default function App() {
  const { user, ready, init } = useStore();
  useEffect(() => { void init(); }, [init]);
  if (!ready && user === null) return <Loading>Проверяем вход…</Loading>;
  if (!user) return <Login />;
  return (
    <Suspense fallback={<Loading>Загружаются инструменты редактора…</Loading>}>
      <Editor />
    </Suspense>
  );
}

// Sign-in without passwords: the email gets a letter with a link and a code; either one signs in.
function Login() {
  const { sendCode, verifyCode } = useStore();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<string | null>) => {
    setBusy(true);
    const e = await fn();
    setError(e ?? "");
    setBusy(false);
    return !e;
  };
  return (
    <div className="flex h-screen items-center justify-center bg-stone-100">
      <form
        className="w-80 space-y-4 rounded-xl border bg-background p-6 shadow-sm"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!sent) setSent(await act(() => sendCode(email)));
          else await act(() => verifyCode(email, code));
        }}
      >
        <div className="flex items-center gap-2">
          <img src="./favicon.svg" className="size-7" alt="" />
          <div className="font-semibold">Last Chronicle</div>
        </div>
        {!sent ? (
          <div className="space-y-1.5">
            <Label htmlFor="email">Почта</Label>
            <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </div>
        ) : (
          <div className="space-y-1.5">
            <p className="text-sm">Письмо ушло на <b>{email}</b>. Нажмите ссылку в нём или введите код из письма.</p>
            <Label htmlFor="code">Код</Label>
            <Input id="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required autoFocus />
          </div>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button className="w-full" disabled={busy}>{sent ? "Войти" : "Прислать письмо"}</Button>
        {sent && (
          <button type="button" className="w-full text-xs text-muted-foreground hover:text-foreground" onClick={() => { setSent(false); setCode(""); setError(""); }}>
            Другая почта или новое письмо
          </button>
        )}
      </form>
    </div>
  );
}
