import type { Metadata } from "next";
import VideoLibrary from "./video-library";

export const metadata: Metadata = {
  title: "Видеоҳо | MAHMADALI SECURITY ULTIMATE",
  description: "Видеоҳои омӯзишӣ ва нашршудаи MAHMADALI SECURITY ULTIMATE.",
};

export default function VideosPage() {
  return <VideoLibrary />;
}
