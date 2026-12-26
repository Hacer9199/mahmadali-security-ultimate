export const socialPlatforms = [
  { id: "tiktok", name: "TikTok", mark: "♪", className: "tiktok" },
  { id: "instagram", name: "Instagram", mark: "◎", className: "instagram" },
  { id: "telegram", name: "Telegram", mark: "➤", className: "telegram" },
  { id: "whatsapp", name: "WhatsApp", mark: "◔", className: "whatsapp" },
  { id: "twitch", name: "Twitch", mark: "T", className: "twitch" },
] as const;

export type SocialPlatformId = (typeof socialPlatforms)[number]["id"];

export type SocialLink = {
  id: SocialPlatformId;
  username: string;
  url: string;
  enabled: boolean;
  order: number;
};

export const defaultSocialLinks: SocialLink[] = socialPlatforms.map((platform, index) => ({
  id: platform.id,
  username: "",
  url: "",
  enabled: false,
  order: index + 1,
}));
