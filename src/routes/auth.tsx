import { createFileRoute, useNavigate, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Entrar — Progresso Print" },
      { name: "description", content: "Acesse o gerador de contratos da Progresso Print." },
      { name: "robots", content: "noindex" },
    ],
  }),
  beforeLoad: async () => {
    if (typeof window === "undefined") return;
    const { data } = await supabase.auth.getSession();
    if (data.session) throw redirect({ to: "/gerar-contrato" });
  },
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<"signin" | "forgot">("signin");
  const [resetEmail, setResetEmail] = useState("");
  const [resetLoading, setResetLoading] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (error) {
      const msg = /invalid/i.test(error.message)
        ? "Email ou senha incorretos."
        : /email not confirmed/i.test(error.message)
          ? "Email ainda não confirmado. Fale com o administrador."
          : "Não foi possível entrar. Tente novamente.";
      toast.error(msg);
      return;
    }
    toast.success("Bem-vindo!");
    navigate({ to: "/gerar-contrato" });
  };

  const onForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetLoading) return;
    setResetLoading(true);
    await supabase.auth.resetPasswordForEmail(resetEmail, {
      redirectTo: window.location.origin + "/redefinir-senha",
    });
    setResetLoading(false);
    setResetSent(true);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-navy px-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-md bg-primary font-bold text-primary-foreground">
            PP
          </div>
          <CardTitle>Progresso Print</CardTitle>
          <CardDescription>
            {mode === "signin" ? "Gerador de contratos — acesso restrito" : "Recuperar acesso à sua conta"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {mode === "signin" ? (
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="voce@progressoprint.com.br"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="password">Senha</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <Button type="submit" disabled={loading} className="w-full">
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Entrar"}
            </Button>
            <div className="flex flex-col items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setResetEmail(email);
                  setResetSent(false);
                  setMode("forgot");
                }}
                className="text-primary underline-offset-4 hover:underline"
              >
                Esqueci minha senha?
              </button>
              <p className="text-muted-foreground">Não tem acesso? Solicite ao administrador.</p>
            </div>
          </form>
          ) : resetSent ? (
            <div className="space-y-4 text-center">
              <p className="text-sm text-muted-foreground">
                Se este email estiver cadastrado, enviaremos um link para redefinir a senha em instantes.
                Verifique sua caixa de entrada e a pasta de spam.
              </p>
              <Button
                variant="outline"
                className="w-full"
                onClick={() => {
                  setMode("signin");
                  setResetSent(false);
                }}
              >
                Voltar ao login
              </Button>
            </div>
          ) : (
            <form onSubmit={onForgot} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="reset-email">Email</Label>
                <Input
                  id="reset-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="voce@progressoprint.com.br"
                />
              </div>
              <Button type="submit" disabled={resetLoading} className="w-full">
                {resetLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Enviar link de recuperação"}
              </Button>
              <button
                type="button"
                onClick={() => setMode("signin")}
                className="block w-full text-center text-xs text-muted-foreground underline-offset-4 hover:underline"
              >
                Voltar ao login
              </button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}