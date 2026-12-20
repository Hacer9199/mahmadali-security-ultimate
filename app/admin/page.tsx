import type { Metadata } from "next";
import ExeUploader from "../exe-uploader";

export const metadata: Metadata = {
  title: "Панели админ | SafeShield",
  description: "Идоракунии хусусии файлҳои SafeShield.",
};

export default function AdminPage() {
  return <ExeUploader />;
}
