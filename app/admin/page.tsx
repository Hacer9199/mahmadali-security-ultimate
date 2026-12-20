import type { Metadata } from "next";
import AdminPanel from "./admin-panel";

export const metadata: Metadata = {
  title: "Панели админ | SafeShield",
  description: "Идоракунии хусусии файлҳои SafeShield.",
};

export default function AdminPage() {
  return <AdminPanel />;
}
