import { z } from "zod";

export interface DeepSeekBalanceResult {
  isAvailable: boolean | null;
  balances: Array<{
    currency: string;
    totalBalance: string;
    grantedBalance: string;
    toppedUpBalance: string;
  }>;
}

const DeepSeekBalancePayloadSchema = z.object({
  is_available: z.boolean().optional(),
  balance_infos: z
    .array(
      z.object({
        currency: z.string(),
        total_balance: z.string(),
        granted_balance: z.string().optional(),
        topped_up_balance: z.string().optional(),
      }),
    )
    .optional(),
});

export async function fetchDeepSeekBalance(
  apiKey: string,
  baseUrl: string,
): Promise<DeepSeekBalanceResult> {
  const root = baseUrl.trim().replace(/\/+$/, "") || "https://api.deepseek.com";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`${root}/user/balance`, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(
        `DeepSeek API ${response.status}${text ? `: ${text.replace(/\s+/g, " ").slice(0, 160)}` : ""}`,
      );
    }
    const parsed = DeepSeekBalancePayloadSchema.safeParse(await response.json());
    if (!parsed.success) throw new Error("DeepSeek API returned an unexpected payload");
    return {
      isAvailable: parsed.data.is_available ?? null,
      balances: (parsed.data.balance_infos ?? []).map((item) => ({
        currency: item.currency,
        totalBalance: item.total_balance,
        grantedBalance: item.granted_balance ?? "0",
        toppedUpBalance: item.topped_up_balance ?? "0",
      })),
    };
  } finally {
    clearTimeout(timer);
  }
}
