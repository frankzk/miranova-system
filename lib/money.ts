// Monedas en que se pagan gastos y costos (gastos del negocio, traslados) y su paso a dólares con el
// tipo de cambio de la plataforma. Sin base de datos ni Next.

export const MONEY_CURRENCIES = [
  { id: "USD", label: "Dólares", symbol: "$" },
  { id: "HNL", label: "Lempiras", symbol: "L" },
  { id: "GTQ", label: "Quetzales", symbol: "Q" },
  { id: "CRC", label: "Colones", symbol: "₡" },
] as const;
export type MoneyCurrency = (typeof MONEY_CURRENCIES)[number]["id"];
export const isMoneyCurrency = (v: unknown): v is MoneyCurrency => MONEY_CURRENCIES.some((c) => c.id === v);
export const moneySymbol = (c: string) => MONEY_CURRENCIES.find((x) => x.id === c)?.symbol ?? "$";

/** Dólares por unidad de cada moneda (USD = 1); null o ausente = no se conoce. */
export type CurrencyRates = Partial<Record<string, number | null>>;

/** Un monto en su moneda → dólares (null si no se conoce el tipo de cambio). */
export function toUsd(amount: number, currency: string, rates: CurrencyRates): number | null {
  if (currency === "USD") return amount;
  const r = rates[currency];
  return r && Number.isFinite(r) && r > 0 ? amount * r : null;
}
