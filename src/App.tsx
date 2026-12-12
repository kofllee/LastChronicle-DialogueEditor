import { lazy, Suspense, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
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

function Login() {
  const { signIn, authError } = useStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(authError);
  const submit = async () => {
    setError("");
    setBusy(true);
    try {
      await signIn();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="flex h-screen items-center justify-center bg-stone-100">
      <div className="w-80 space-y-4 rounded-xl border bg-background p-6 shadow-sm">
        <div className="flex items-center gap-2">
          <img src="./favicon.svg" className="size-7" alt="" />
          <div className="font-semibold">Last Chronicle</div>
        </div>
        <Button className="w-full" disabled={busy} onClick={submit}>
          {busy ? "Открываем Google…" : "Войти через Google"}
        </Button>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
    </div>
  );
}
