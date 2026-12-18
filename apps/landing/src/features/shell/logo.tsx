// The Flux mark, from apps/desktop/public/app-icon.svg: a wire that forks into two nodes.
/** `size`: fixed pixels, for the share images (Satori needs them) */
export function FluxMark({ className, size }: { className?: string; size?: number }) {
  return (
    <svg viewBox="100 100 824 824" aria-hidden className={className} width={size} height={size}>
      <rect x="100" y="100" width="824" height="824" rx="186" fill="#F26A2E" />
      <g transform="translate(0 28)" stroke="#DB5520" fill="#DB5520">
        <path d="M352 690Q352 536 506 536H544M352 690V424Q352 290 486 290H624" strokeWidth="100" fill="none" />
        <circle cx="352" cy="742" r="84" stroke="none" />
        <circle cx="676" cy="290" r="84" stroke="none" />
        <circle cx="596" cy="536" r="84" stroke="none" />
      </g>
      <path d="M352 690Q352 536 506 536H544" stroke="#F1DFC6" strokeWidth="100" fill="none" />
      <path d="M352 690V424Q352 290 486 290H624" stroke="#FFF6E9" strokeWidth="100" fill="none" />
      <circle cx="352" cy="742" r="84" fill="#FFF6E9" />
      <circle cx="676" cy="290" r="84" fill="#FFC94D" />
      <circle cx="596" cy="536" r="84" fill="#FFC94D" />
      <g fill="#CF4A17">
        <circle cx="352" cy="742" r="36" />
        <circle cx="676" cy="290" r="36" />
        <circle cx="596" cy="536" r="36" />
      </g>
    </svg>
  );
}

/** The mark and the name, linking home */
export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`flex items-center gap-2 text-xl font-bold tracking-[-0.04em] ${className}`}>
      <FluxMark className="size-7" />
      Flux
    </span>
  );
}
