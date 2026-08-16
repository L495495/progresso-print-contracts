import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  listUsers,
  createUser,
  setUserActive,
  setUserRole,
  type UserRow,
} from "@/lib/users.functions";

export const Route = createFileRoute("/_authenticated/admin/usuarios")({
  head: () => ({
    meta: [
      { title: "Usuários — Progresso Print" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminUsersPage,
});

function AdminUsersPage() {
  const list = useServerFn(listUsers);
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ["users"],
    queryFn: () => list(),
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ["users"] });

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Usuários</h1>
          <p className="text-sm text-muted-foreground">
            Crie funcionários, defina papéis e ative/desative acessos.
          </p>
        </div>
        <CreateUserDialog onCreated={invalidate} />
      </div>

      <Card>
        <CardContent className="p-4">
          {error && (
            <div className="mb-3 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              {error.message}
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                  <th className="py-2 pr-3">Nome</th>
                  <th className="py-2 pr-3">Email</th>
                  <th className="py-2 pr-3">Papel</th>
                  <th className="py-2 pr-3">Ativo</th>
                  <th className="py-2 pr-3">Desde</th>
                </tr>
              </thead>
              <tbody>
                {(data ?? []).map((u) => (
                  <UserRowView key={u.id} user={u} onChanged={invalidate} />
                ))}
                {!isLoading && (data ?? []).length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-muted-foreground">
                      Nenhum usuário cadastrado.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function UserRowView({ user, onChanged }: { user: UserRow; onChanged: () => void }) {
  const roleFn = useServerFn(setUserRole);
  const activeFn = useServerFn(setUserActive);
  const [busy, setBusy] = useState(false);

  const changeRole = async (role: "employee" | "admin") => {
    setBusy(true);
    try {
      await roleFn({ data: { id: user.id, role } });
      toast.success("Papel atualizado.");
      onChanged();
    } catch (e: any) {
      toast.error(e.message ?? "Falha ao atualizar papel.");
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (v: boolean) => {
    setBusy(true);
    try {
      await activeFn({ data: { id: user.id, is_active: v } });
      toast.success(v ? "Usuário ativado." : "Usuário desativado.");
      onChanged();
    } catch (e: any) {
      toast.error(e.message ?? "Falha ao atualizar status.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <tr className="border-b last:border-0">
      <td className="py-2 pr-3 font-medium">{user.full_name || "—"}</td>
      <td className="py-2 pr-3 text-muted-foreground">{user.email}</td>
      <td className="py-2 pr-3">
        <Select value={user.role} onValueChange={(v) => changeRole(v as any)} disabled={busy}>
          <SelectTrigger className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="employee">Funcionário</SelectItem>
            <SelectItem value="admin">Administrador</SelectItem>
          </SelectContent>
        </Select>
      </td>
      <td className="py-2 pr-3">
        <div className="flex items-center gap-2">
          <Switch checked={user.is_active} onCheckedChange={toggleActive} disabled={busy} />
          <Badge variant={user.is_active ? "default" : "outline"}>
            {user.is_active ? "Ativo" : "Inativo"}
          </Badge>
        </div>
      </td>
      <td className="py-2 pr-3 text-muted-foreground">
        {new Date(user.created_at).toLocaleDateString("pt-BR")}
      </td>
    </tr>
  );
}

function CreateUserDialog({ onCreated }: { onCreated: () => void }) {
  const create = useServerFn(createUser);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"employee" | "admin">("employee");
  const [busy, setBusy] = useState(false);

  const generatePassword = () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
    let out = "";
    const arr = new Uint32Array(16);
    crypto.getRandomValues(arr);
    for (const n of arr) out += chars[n % chars.length];
    setPassword(out);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password || !fullName) {
      toast.error("Preencha todos os campos.");
      return;
    }
    setBusy(true);
    try {
      await create({ data: { email, password, full_name: fullName, role } });
      toast.success("Usuário criado.");
      setOpen(false);
      setEmail("");
      setFullName("");
      setPassword("");
      setRole("employee");
      onCreated();
    } catch (e: any) {
      toast.error(e.message ?? "Falha ao criar usuário.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>Novo usuário</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Novo usuário</DialogTitle>
          <DialogDescription>
            Copie a senha temporária e envie ao funcionário. Ele pode trocar depois.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="fn">Nome completo</Label>
            <Input id="fn" value={fullName} onChange={(e) => setFullName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="em">Email</Label>
            <Input
              id="em"
              type="email"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pw">Senha temporária</Label>
            <div className="flex gap-2">
              <Input
                id="pw"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <Button type="button" variant="outline" onClick={generatePassword}>
                Gerar
              </Button>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Papel</Label>
            <Select value={role} onValueChange={(v) => setRole(v as any)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="employee">Funcionário</SelectItem>
                <SelectItem value="admin">Administrador</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {busy ? "Criando…" : "Criar usuário"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}