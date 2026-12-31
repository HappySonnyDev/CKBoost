import {AdminListSession} from "@/lib/revamp/admin-list-session";

export default function AdminLayout({children}: {children: React.ReactNode}) {
  return <AdminListSession>{children}</AdminListSession>;
}
