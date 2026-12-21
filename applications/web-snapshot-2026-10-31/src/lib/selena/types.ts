// Shared types for the Selena app
export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface PlatformUser {
  authenticated: boolean;
  userId: string | null;
  displayName: string;
  role: string; // user | admin | superadmin
  plan: string; // free | plus | pro | ultra | boss | team
  paying: boolean;
  credits: number | null;
  usesLeft: number | null;
  dailyLeft: number | null;
  // WELCOME-50 (أمر المالك 2026-10-19): المتبقي من الرسايل الترحيبية
  // (بيرجع من /auth/me للمستخدم العادي — الأدمن بلا قيود أصلًا)
  welcome?: { total: number; remaining: number } | null;
}

export interface RosterModel {
  id: string; // null-safe: "" = default (Gemini)
  key: string;
  name: string;
  provider: string;
  contextWindow: string;
  inputCost: string;
  outputCost: string;
  roleAr: string;
  must: boolean;
  badge: "back" | "new" | null;
  paidOnly: boolean;
}
