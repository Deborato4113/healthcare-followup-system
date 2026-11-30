import Link from "next/link";
import ThemeButton from "./ThemeButton";

// "← Home" and the theme button, at the top of every sign-in screen
export function AuthTopBar() {
  return (
    <div className="absolute top-4 left-4 right-4 flex items-center justify-between">
      <Link href="/" className="text-[13px] text-muted hover:text-ink">← Home</Link>
      <ThemeButton />
    </div>
  );
}

// The centred card used by the sign-in, forgot-password and reset-password screens
export default function AuthCard({ title, intro, children, footer }) {
  return (
    <div className="relative min-h-screen w-full flex items-center justify-center bg-paper px-6 py-16">
      <AuthTopBar />
      <div className="w-full max-w-sm">
        <Link href="/" className="block font-display text-[28px] text-ink text-center">PulseSync</Link>
        <div className="pulse-rule mx-auto mt-3 mb-8" />
        <div className="bg-card border border-line rounded-xl p-8">
          <h1 className="font-display text-[20px] text-ink mb-1">{title}</h1>
          {intro && <p className="text-[13px] text-muted mb-6">{intro}</p>}
          {children}
        </div>
        {footer && <div className="text-center text-[12px] text-muted mt-5">{footer}</div>}
      </div>
    </div>
  );
}
