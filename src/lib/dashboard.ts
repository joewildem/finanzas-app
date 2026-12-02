import type { Account } from '@/lib/accounts'

// RN-227/RN-235 (Balance) — no excluidas primero, de mayor a menor saldo_actual; luego excluidas
// en el mismo criterio. Para tarjetas de crédito (sin concepto de exclusión) se usa directamente
// `sortByBalanceDesc`.
export function sortByBalanceDesc(accounts: Account[]): Account[] {
  return [...accounts].sort((a, b) => b.saldo_actual - a.saldo_actual)
}

export function sortDebitCashAccounts(accounts: Account[]): Account[] {
  const notExcluded = sortByBalanceDesc(accounts.filter((a) => !a.excluir_de_stats))
  const excluded = sortByBalanceDesc(accounts.filter((a) => a.excluir_de_stats))
  return [...notExcluded, ...excluded]
}

// RN-232/RN-240 — año navegable acotado a [año de creación de la cuenta activa más antigua del
// tipo relevante, año en curso]. `null` si no hay cuentas de ese tipo (sin rango que ofrecer).
export function computeNavigableYearRange(accounts: Account[]): { min: number; max: number } | null {
  if (accounts.length === 0) return null
  const currentYear = new Date().getFullYear()
  const oldestYear = Math.min(...accounts.map((a) => new Date(a.created_at).getFullYear()))
  return { min: Math.min(oldestYear, currentYear), max: currentYear }
}
