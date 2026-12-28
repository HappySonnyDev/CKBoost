import {AdminTabSession} from "@/lib/revamp/admin-tab-session";

export default function AdminLayout({children}: {children: React.ReactNode}) {
  return <AdminTabSession>{children}</AdminTabSession>;
}
