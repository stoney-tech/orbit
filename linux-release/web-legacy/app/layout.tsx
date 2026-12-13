import ThemeRuntime from './glass/runtime';
import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./orbit.css";
import "./uploads.css";
import "./launcher.css";
import "./audio-theme.css";
import "./refinements.css";
import "./community.css";
import "./glass-surfaces.css";
import "./glass/glass.css";

export const metadata: Metadata = {
  title: "Orbit Mobile — Sean's music",
  description: "Your world. Your sound. Sean's music collection in Orbit Mobile.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Orbit" },
  icons: {
    apple: "/orb-icon-v2-180.png",
    icon: "/orb-icon-v2.svg",
    shortcut: "/orb-icon-v2.svg",
  },
};
export const viewport: Viewport={width:'device-width',initialScale:1,minimumScale:1,maximumScale:1,userScalable:false,viewportFit:'cover',themeColor:'#070a12'};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased orbit-theme"><ThemeRuntime/>{children}</body>
    </html>
  );
}
