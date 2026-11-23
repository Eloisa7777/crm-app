
import "./globals.css";
import { headers } from "next/headers";
import AppLayout from "@/components/AppLayout";

export const metadata = {
  title: "YJ Building Evolution",
  description: "YJ Management System",
};

export default async function RootLayout({ children }) {
  const requestHeaders = await headers();

  const uid = requestHeaders.get("x-crm-uid");
  const role = requestHeaders.get("x-crm-role-id");

  const isAuthenticated = Boolean(uid && role);

  return (
    <html lang="en" className="light">
      <body className="bg-gray-50 text-gray-900">
        <AppLayout
          isAuthenticated={isAuthenticated}
          role={role}
        >
          {children}
        </AppLayout>
      </body>
    </html>
  );
}
