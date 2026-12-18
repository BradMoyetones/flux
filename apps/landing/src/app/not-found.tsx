import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { site } from "@/config/site";
import { cn } from "@/lib/utils";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="text-sm font-semibold text-muted-foreground">404</p>
      <h1 className="text-[32px] leading-tight font-bold tracking-tight">This page does not exist</h1>
      <p className="max-w-sm text-muted-foreground">The link may have changed, or it may be misspelled.</p>
      <Link href="/" className={cn(buttonVariants({ size: "lg" }), "mt-4")}>Go to {site.name}</Link>
    </main>
  );
}
