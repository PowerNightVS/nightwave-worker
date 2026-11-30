import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "./supabase/server";

/** Every page and server action calls this: signed in AND listed in app_owner. */
export async function requireOwner() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: isOwner } = await supabase.rpc("is_owner");
  if (!isOwner) redirect("/login?error=not-owner");
  return { supabase, user };
}
