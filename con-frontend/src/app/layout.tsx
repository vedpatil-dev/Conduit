import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import GlobalLoader from "@/components/GlobalLoader";
import { ClientLayout } from "@/components/ClientLayout";
import { ReactQueryProvider } from "@/components/providers/ReactQueryProvider";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://conduit.vedpatil.in"),
  title: "Conduit — Self-Hosted CI/CD Platform",
  description: "Self-hosted CI/CD pipelines, visual workflow builder, and real-time execution observability.",
  icons: {
    icon: "/icon.svg",
  },
};

// Apply persisted accent attribute before React hydrates so initial paint matches the user's accent theme.
// Prevents a flash of the default Indigo accent when reloading under Blue, Emerald, Violet, Orange, or Rose.
const ACCENT_INIT_SCRIPT = `(function(){try{var a=localStorage.getItem("conduit_accent");if(a&&["indigo","blue","emerald","violet","orange","rose"].indexOf(a)!==-1){document.documentElement.setAttribute("data-accent",a);}}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: ACCENT_INIT_SCRIPT }} />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} font-sans antialiased`}
      >
        <ThemeProvider>
          <ReactQueryProvider>
            <GlobalLoader />
            <ClientLayout>{children}</ClientLayout>
          </ReactQueryProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
