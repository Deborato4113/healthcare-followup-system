import "./globals.css";
import Sidebar from "./components/Sidebar";
import PwaRegister from "./components/PwaRegister";
import CommandPalette from "./components/CommandPalette";
import Toaster from "./components/Toaster";
import DemoBanner from "./components/DemoBanner";
import { AuthProvider } from "./lib/auth";
import { ThemeApplier, THEME_SCRIPT } from "./lib/theme";

export const metadata = {
  title: "PulseSync — Clinic Follow-up Dashboard",
  description: "Appointment and patient follow-up dashboard",
  applicationName: "PulseSync",
  appleWebApp: { capable: true, title: "PulseSync", statusBarStyle: "default" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#2f6f62",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* App Router layouts apply to every page, so this lint rule (written for the Pages Router) does not apply */}
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600&family=Inter:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <PwaRegister />
        <ThemeApplier />
        <AuthProvider>
          <div className="flex flex-col md:flex-row min-h-screen">
            <Sidebar />
            <main className="flex-1 min-w-0">
              <DemoBanner />
              {children}
            </main>
          </div>
          <CommandPalette />
          <Toaster />
        </AuthProvider>
      </body>
    </html>
  );
}
