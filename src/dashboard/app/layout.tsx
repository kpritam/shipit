import type { Metadata } from "next";
import { Header } from "@/components/header";
import { MotionProvider, NavProvider, TransitionRouterProvider } from "@/components/providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "Pipeline Control // run wall",
  description: "Shipit pipeline run dashboard",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <MotionProvider>
          <NavProvider>
            <TransitionRouterProvider>
              <Header />
              {children}
            </TransitionRouterProvider>
          </NavProvider>
        </MotionProvider>
      </body>
    </html>
  );
}
