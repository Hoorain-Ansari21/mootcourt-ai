import Link from "next/link";
import { Scale, LogOut } from "lucide-react";
import { getUser } from "@/lib/supabase/server";

export default async function Navbar() {
  let email: string | null = null;
  try {
    const { user } = await getUser();
    email = user?.email ?? null;
  } catch {
    // Supabase env not configured yet: show the public navbar.
  }

  return (
    <header className="border-b border-ink/10 bg-ink text-parchment">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link href={email ? "/dashboard" : "/"} className="flex items-center gap-2 font-serif text-lg">
          <Scale className="h-5 w-5 text-gold" aria-hidden />
          MootCourt <span className="text-gold">AI</span>
        </Link>
        {email ? (
          <nav className="flex items-center gap-1 text-sm sm:gap-3">
            <Link href="/dashboard" className="rounded px-2 py-1 hover:bg-white/10">
              Dashboard
            </Link>
            <Link href="/cases/new" className="rounded px-2 py-1 hover:bg-white/10">
              New case
            </Link>
            <span className="hidden text-parchment/60 md:inline">{email}</span>
            <form action="/auth/signout" method="post">
              <button className="flex items-center gap-1 rounded px-2 py-1 hover:bg-white/10" title="Sign out">
                <LogOut className="h-4 w-4" aria-hidden />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </form>
          </nav>
        ) : (
          <Link href="/login" className="rounded bg-gold px-3 py-1.5 text-sm font-medium text-ink hover:bg-gold/90">
            Sign in
          </Link>
        )}
      </div>
    </header>
  );
}
