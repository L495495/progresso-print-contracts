import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/admin")({
  ssr: false,
  beforeLoad: async () => {
    const { data: userData, error: userErr } = await supabase.auth.getUser();
    if (userErr || !userData.user) {
      throw redirect({ to: "/auth", replace: true });
    }
    const { data: profile, error: profileErr } = await supabase
      .from("profiles")
      .select("role,is_active")
      .eq("id", userData.user.id)
      .maybeSingle();
    if (profileErr || !profile) {
      throw redirect({ to: "/auth", replace: true });
    }
    if (!profile.is_active) {
      await supabase.auth.signOut();
      throw redirect({ to: "/auth", replace: true });
    }
    if (profile.role !== "admin") {
      throw redirect({ to: "/gerar-contrato", replace: true });
    }
  },
  component: () => <Outlet />,
});