import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isEmailConfirmed } from "@/modules/auth/email-confirmation";

export default async function HomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user && isEmailConfirmed(user)) {
    redirect("/dashboard");
  }
  if (user) {
    redirect("/auth/check-email");
  }
  redirect("/login");
}
