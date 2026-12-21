"use client";

import {LoginButton} from "@telegram-auth/react";

export function telegramLoginAvailable(host: string) {
  const domain = process.env.NEXT_PUBLIC_TELEGRAM_BOT_DOMAIN?.trim().toLowerCase();
  if (domain) return host === domain;
  return !["localhost", "127.0.0.1", "[::1]"].includes(host);
}

export function TelegramWidgetSection() {
  return <LoginButton
    botUsername={process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "") || "ckboost_bot"}
    authCallbackUrl="/identity?source=telegram"
    buttonSize="large"
    cornerRadius={8}
    showAvatar={false}
    lang="en"
  />;
}
