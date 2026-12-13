import ThemeRuntime from '../glass/runtime';
import OrbitAppBackground from '../orbit-app-background';
import StartupRuntime from '../startup-runtime';
import PersistentMusic from '../persistent-music';
import type { Metadata, Viewport } from "next";
import "../globals.css";
import "../orbit.css";
import "../uploads.css";
import "../launcher.css";
import "../audio-theme.css";
import "../refinements.css";
import "../community.css";
import "../glass-surfaces.css";
import "../glass/glass.css";
import "../ui-tokens.css";
import "../orbit-app-background.css";

export const metadata: Metadata = {
  title: "Orbit Media",
  description: "Browse your music and video libraries in Orbit.",
  robots: { index: false, follow: false },
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Orbit" },
  icons: {
    apple: "/orbit-brand-180.png",
    icon: "/orbit-brand-96.png",
  },
};
export const viewport: Viewport={width:'device-width',initialScale:1,viewportFit:'cover',themeColor:'#070a12'};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased orbit-theme orbit-hosted-shell">
        <ThemeRuntime/><StartupRuntime/><OrbitAppBackground/><PersistentMusic>{children}</PersistentMusic>
      </body>
    </html>
  );
}
