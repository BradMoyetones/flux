"use client";

// Light, dark or the system's, with next-themes as shadcn suggests: it sets .dark (and color-scheme) before the first
// paint and remembers the choice in localStorage ("theme").
import { ThemeProvider as NextThemesProvider, useTheme } from "next-themes";
import type { ComponentProps } from "react";

function ThemeProvider(props: ComponentProps<typeof NextThemesProvider>) {
  return (
    <NextThemesProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange {...props} />
  );
}

// useTheme is re-exported so the app reads and changes the theme without depending on next-themes
export { ThemeProvider, useTheme };
