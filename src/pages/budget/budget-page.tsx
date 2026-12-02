import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { BudgetErrorAlert } from '@/components/budget-error-alert'
import { BudgetTable } from '@/components/budget/budget-table'
import { CopyBudgetDialog } from '@/components/budget/copy-budget-dialog'
import { MonthNav } from '@/components/budget/month-nav'
import { useBudgets } from '@/hooks/use-budgets'
import { useCategoryGroups } from '@/hooks/use-category-groups'
import { useDebts } from '@/hooks/use-debts'
import { useMonthlyActuals } from '@/hooks/use-monthly-actuals'
import { useMonthlyDebtActuals } from '@/hooks/use-monthly-debt-actuals'
import { useMonthlyGoalActuals } from '@/hooks/use-monthly-goal-actuals'
import { useMsiPayments } from '@/hooks/use-msi-payments'
import { useMsiPlans } from '@/hooks/use-msi-plans'
import { useSavingsGoals } from '@/hooks/use-savings-goals'
import { useAddTransaction } from '@/lib/add-transaction-context'
import { formatCurrency } from '@/lib/accounts'
import { findBudgetErrorCodeInMessage, type BudgetErrorCode } from '@/lib/budget-errors'
import { currentMonthKey } from '@/lib/budgets'
import { computeInstallmentForMonth, computeMsiMonthIndex } from '@/lib/msi'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'

const AUTOSAVE_DEBOUNCE_MS = 700

// Los planes MSI no pasan por aquí: su mensualidad se deriva (no se asigna) y lo que sí se captura
// —cuánto se pagó— vive en `msi_payments`, no en `budgets`. Ver handleChangeMsiPaid.
function keyToPayload(key: string, monto: number | undefined, goalIds: Set<string>, debtIds: Set<string>) {
  if (goalIds.has(key)) return { category_id: null, meta_id: key, deuda_id: null, monto: monto ?? null }
  if (debtIds.has(key)) return { category_id: null, meta_id: null, deuda_id: key, monto: monto ?? null }
  return { category_id: key, meta_id: null, deuda_id: null, monto: monto ?? null }
}

// CU-042 (editar) + CU-047 (real/% consumido/disponible) combinados en una sola vista estilo YNAB,
// por decisión explícita del usuario, en dos tablas — "Inflow" (grupos con flujo inflow) y
// "Outflow" (grupos con flujo outflow + metas de ahorro activas al final) — en vez de tarjetas
// separadas. `amounts` es el estado local "pendiente" de edición (llaveado por `category_id` o
// `meta_id`, ambos uuid — no colisionan); `snapshot` es la última versión confirmada guardada. El
// guardado es automático (debounced) en cada edición, sin botón — ver `trySave` más abajo. Cada
// meta activa es su propio renglón presupuestable (RN-150 en docs/pdr/ahorros.md), reemplazando el
// antiguo pseudo-registro único de Ahorros (`categoria_reservada`, retirado).
export function BudgetPage() {
  const [mes, setMes] = useState(currentMonthKey())
  const { budgets, refetch: refetchBudgets } = useBudgets(mes)
  const { actuals: categoryActuals, refetch: refetchActuals } = useMonthlyActuals(mes)
  const { actuals: goalActuals, refetch: refetchGoalActuals } = useMonthlyGoalActuals(mes)
  const { actuals: debtActuals, refetch: refetchDebtActuals } = useMonthlyDebtActuals(mes)
  const { groups } = useCategoryGroups(false)
  const { goals } = useSavingsGoals(false)
  const { debts } = useDebts(false)
  const { plans: msiPlans, refetch: refetchMsiPlans } = useMsiPlans()
  const { payments: msiPayments, refetch: refetchMsiPayments } = useMsiPayments(mes)

  // MSI (sin PRD todavía) — un plan solo aparece en Budget en los meses que caen dentro de su
  // ventana [mes de la compra, mes de la compra + meses). Se recalcula cada vez que cambian los
  // planes o el mes visible — no hay tabla propia que filtrar por mes en el servidor.
  const activeMsiPlans = useMemo(() => {
    if (!msiPlans) return []
    return msiPlans.flatMap((plan) => {
      const monthIndex = computeMsiMonthIndex(plan, mes)
      if (monthIndex === null) return []
      return [{ plan, monthIndex, installment: computeInstallmentForMonth(plan, mes) ?? 0 }]
    })
  }, [msiPlans, mes])

  const actuals = useMemo(
    () => ({ ...(categoryActuals ?? {}), ...(goalActuals ?? {}), ...(debtActuals ?? {}) }),
    [categoryActuals, goalActuals, debtActuals],
  )

  const refetchAllActuals = useCallback(() => {
    refetchActuals()
    refetchGoalActuals()
    refetchDebtActuals()
    refetchMsiPlans()
  }, [refetchActuals, refetchGoalActuals, refetchDebtActuals, refetchMsiPlans])

  // El botón global "Add record" del header (fuera de esta página, vía AddTransactionProvider) no
  // conoce el `refetch` de esta página — se suscribe a cualquier alta exitosa, sin importar desde
  // dónde se haya abierto el modal, mismo patrón usado en TransactionsPage. Solo `actuals` puede
  // cambiar por una transacción nueva; `budgets` no se ve afectado. `refetchAllActuals` debe
  // resuscribirse cuando `mes` cambia (`refetchActuals`/`refetchGoalActuals` son `useCallback`
  // dependientes de `mes`) — omitir esa dependencia dejaría el listener refrescando el mes viejo.
  const { subscribe } = useAddTransaction()
  useEffect(() => subscribe(refetchAllActuals), [subscribe, refetchAllActuals])

  const [amounts, setAmounts] = useState<Record<string, number | undefined>>({})
  const [snapshot, setSnapshot] = useState<Record<string, number | undefined>>({})
  // Espejo local de `msi_payments` para que el input responda de inmediato; adopta lo que devuelve
  // el servidor en cada refetch y al cambiar de mes, salvo en los renglones con edición pendiente
  // (ver `msiDirtyRef`).
  const [msiPaid, setMsiPaid] = useState<Record<string, number | undefined>>({})
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})
  const [errorCode, setErrorCode] = useState<BudgetErrorCode | null>(null)

  // Planes con una edición sin confirmar (tecleando, esperando el debounce o con el guardado en
  // vuelo). Lo que el servidor devuelva para ellos es viejo por definición y no debe pisar lo que
  // el usuario lleva escrito.
  const msiDirtyRef = useRef<Set<string>>(new Set())
  // Un temporizador por plan, con el mes al que pertenece esa edición: dos renglones editados
  // seguidos no deben cancelarse entre sí.
  const msiPendingRef = useRef<Record<string, { timer: ReturnType<typeof setTimeout>; mes: string }>>({})
  const msiFlushRef = useRef<(planId: string, mes: string) => void>(() => {})
  const msiPaidRef = useRef(msiPaid)
  msiPaidRef.current = msiPaid

  // Al desmontar se dispara lo que quedara pendiente, en vez de descartarlo: salir de Budget
  // enseguida de escribir una cifra no debe perderla.
  useEffect(() => {
    const pending = msiPendingRef.current
    const flush = msiFlushRef
    return () => {
      for (const [planId, entry] of Object.entries(pending)) {
        clearTimeout(entry.timer)
        flush.current(planId, entry.mes)
      }
    }
  }, [])

  useEffect(() => {
    if (!msiPayments) return
    setMsiPaid((prev) => {
      const next: Record<string, number | undefined> = { ...msiPayments }
      for (const planId of msiDirtyRef.current) next[planId] = prev[planId]
      return next
    })
  }, [msiPayments])

  const goalIds = useMemo(() => new Set((goals ?? []).map((g) => g.id)), [goals])
  const debtIds = useMemo(() => new Set((debts ?? []).map((d) => d.id)), [debts])

  // Sembrado de `amounts`/`snapshot` una sola vez por mes (no en cada refetch posterior de
  // `budgets`) — el autoguardado dispara sus propios `refetchBudgets()`, y si este efecto
  // reaccionara a cada uno pisaría cualquier edición hecha por el usuario mientras ese guardado
  // seguía en vuelo.
  const seededMesRef = useRef<string | null>(null)
  useEffect(() => {
    if (!budgets || seededMesRef.current === mes) return
    seededMesRef.current = mes
    const initial: Record<string, number | undefined> = {}
    for (const budget of budgets) {
      const key = budget.category_id ?? budget.meta_id ?? budget.deuda_id
      if (key) initial[key] = budget.monto
    }
    setAmounts(initial)
    setSnapshot(initial)
    setErrorCode(null)
  }, [budgets, mes])

  const amountsRef = useRef(amounts)
  amountsRef.current = amounts
  const snapshotRef = useRef(snapshot)
  snapshotRef.current = snapshot
  const mesRef = useRef(mes)
  mesRef.current = mes
  const goalIdsRef = useRef(goalIds)
  goalIdsRef.current = goalIds
  const debtIdsRef = useRef(debtIds)
  debtIdsRef.current = debtIds
  const isSavingRef = useRef(false)

  async function trySave() {
    if (isSavingRef.current) return
    const currentAmounts = amountsRef.current
    const currentSnapshot = snapshotRef.current
    const keys = new Set([...Object.keys(currentAmounts), ...Object.keys(currentSnapshot)])
    const dirtyKeys = [...keys].filter(
      (key) => (currentAmounts[key] ?? undefined) !== (currentSnapshot[key] ?? undefined),
    )
    if (dirtyKeys.length === 0) return

    isSavingRef.current = true
    setErrorCode(null)
    const items = dirtyKeys.map((key) =>
      keyToPayload(key, currentAmounts[key], goalIdsRef.current, debtIdsRef.current),
    )
    const { error } = await supabase.rpc('save_budgets', { p_mes: mesRef.current, p_items: items })
    isSavingRef.current = false

    if (error) {
      setErrorCode(findBudgetErrorCodeInMessage(error.message) ?? 'SYS_001')
      return
    }
    setSnapshot((prev) => {
      const next = { ...prev }
      for (const key of dirtyKeys) next[key] = currentAmounts[key]
      return next
    })
    refetchBudgets()
    refetchAllActuals()
    // Cualquier edición que haya llegado mientras esta llamada estaba en vuelo ya quedó reflejada
    // en `amountsRef` — se reintenta de inmediato en vez de esperar otro debounce.
    trySave()
  }

  function handleChangeAmount(key: string, value: number | undefined) {
    setAmounts((prev) => ({ ...prev, [key]: value }))
  }

  // El pago de una parcialidad se guarda por su cuenta, no con el lote de `save_budgets`: no vive en
  // `budgets` (ver keyToPayload). Va con su propio debounce por plan, igual que el lote de montos.
  // Se escribía en cada tecleo y por ahí entraba el defecto que esto corrige: cada dígito disparaba
  // un guardado y su refetch, y la respuesta de un dígito anterior llegaba después del siguiente,
  // devolviéndole al input un valor ya viejo — el campo "se brincaba" dígitos mientras se escribía.
  // Además, dos guardados en vuelo podían confirmarse en desorden y dejar en la base un prefijo de
  // lo tecleado.
  async function saveMsiPayment(planId: string, mesDeLaEdicion: string) {
    // El valor más reciente, no el que existía al programar el guardado: entre el último tecleo y
    // el disparo del temporizador pudieron entrar más dígitos.
    const value = msiPaidRef.current[planId]
    const { error } = await supabase.rpc('save_msi_payment', {
      p_msi_transaction_id: planId,
      p_mes: mesDeLaEdicion,
      p_monto: value ?? null,
    })
    if (error) {
      setErrorCode(findBudgetErrorCodeInMessage(error.message) ?? 'SYS_001')
      return
    }
    // Solo se deja de proteger el renglón si el usuario no siguió escribiendo mientras la llamada
    // iba en vuelo; si siguió, su edición es más nueva que lo que el refetch va a traer.
    if (msiPaidRef.current[planId] === value) msiDirtyRef.current.delete(planId)
    refetchMsiPayments()
  }

  function handleChangeMsiPaid(planId: string, value: number | undefined) {
    msiDirtyRef.current.add(planId)
    setMsiPaid((prev) => ({ ...prev, [planId]: value }))

    // `mes` se captura aquí y no se lee al disparar: si el usuario cambia de mes antes de que venza
    // el temporizador, el pago pertenece al mes en que lo escribió.
    const mesDeLaEdicion = mes
    clearTimeout(msiPendingRef.current[planId]?.timer)
    msiPendingRef.current[planId] = {
      mes: mesDeLaEdicion,
      timer: setTimeout(() => {
        delete msiPendingRef.current[planId]
        saveMsiPayment(planId, mesDeLaEdicion)
      }, AUTOSAVE_DEBOUNCE_MS),
    }
  }

  msiFlushRef.current = saveMsiPayment

  function handleToggleGroup(groupId: string) {
    setOpenGroups((prev) => ({ ...prev, [groupId]: !(prev[groupId] ?? true) }))
  }

  const isDirty = useMemo(() => {
    const keys = new Set([...Object.keys(amounts), ...Object.keys(snapshot)])
    for (const key of keys) {
      if ((amounts[key] ?? undefined) !== (snapshot[key] ?? undefined)) return true
    }
    return false
  }, [amounts, snapshot])

  useEffect(() => {
    if (!isDirty) return
    const timeout = setTimeout(() => {
      trySave()
    }, AUTOSAVE_DEBOUNCE_MS)
    return () => clearTimeout(timeout)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amounts, snapshot])

  // RN-118 (categorías) — el grupo declara su flujo explícitamente; ya no se identifica por nombre.
  // El orden dentro de cada tabla viene heredado de `groups` (useCategoryGroups ya lo entrega
  // ordenado por `orden`, RN-119). `investment` se agregó como tercer valor de `flujo` (antes un
  // subconjunto de outflow) — gana su propia tabla, separada de Outflow.
  const incomeGroups = useMemo(() => (groups ?? []).filter((g) => g.group.flujo === 'inflow'), [groups])
  const outflowGroups = useMemo(() => (groups ?? []).filter((g) => g.group.flujo === 'outflow'), [groups])
  const investmentGroups = useMemo(() => (groups ?? []).filter((g) => g.group.flujo === 'investment'), [groups])

  const sumGroups = (entries: typeof incomeGroups) =>
    entries.reduce(
      (sum, entry) => sum + entry.categories.reduce((s, category) => s + (amounts[category.id] ?? 0), 0),
      0,
    )
  const incomeTotal = sumGroups(incomeGroups)
  const outflowTotal = sumGroups(outflowGroups)
  const investmentTotal = sumGroups(investmentGroups)
  const goalsTotal = (goals ?? []).reduce((sum, goal) => sum + (amounts[goal.id] ?? 0), 0)
  const debtsTotal = (debts ?? []).reduce((sum, debt) => sum + (amounts[debt.id] ?? 0), 0)
  // MSI se trata igual que Debts para este total — es dinero ya gastado (la tarjeta ya refleja la
  // deuda completa) que el usuario necesita encontrar espacio para pagar este mes, misma lógica que
  // un pago de deuda externa. Se usa la mensualidad derivada, no lo capturado como pagado: lo que
  // reduce el dinero disponible para repartir es el compromiso, no si ya se saldó o no.
  const msiTotal = activeMsiPlans.reduce((sum, entry) => sum + entry.installment, 0)
  // RN-075 — ingreso presupuestado menos grupos Outflow, grupos Investment, metas de ahorro activas,
  // deudas activas y planes MSI activos este mes.
  const toAssign = incomeTotal - outflowTotal - investmentTotal - goalsTotal - debtsTotal - msiTotal

  function handleCopied() {
    seededMesRef.current = null
    refetchBudgets()
    refetchAllActuals()
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-medium text-foreground">Budget</h1>
          <p className="text-sm text-muted-foreground">
            Plan how much you expect to spend or receive each month.
          </p>
        </div>
        <CopyBudgetDialog mesDestino={mes} onCopied={handleCopied} />
      </div>

      <div className="flex items-center justify-between">
        <MonthNav mes={mes} onChange={setMes} />
        <div className="text-right">
          <p className="text-xs text-muted-foreground">To assign</p>
          <p className={cn('text-lg font-medium', toAssign < 0 ? 'text-destructive' : 'text-foreground')}>
            {formatCurrency(toAssign)}
          </p>
        </div>
      </div>

      <BudgetErrorAlert code={errorCode} />

      <BudgetTable
        title="Inflow"
        groups={incomeGroups}
        amounts={amounts}
        actuals={actuals}
        isIncome
        openGroups={openGroups}
        onToggleGroup={handleToggleGroup}
        onChangeAmount={handleChangeAmount}
        emptyMessage="No income categories yet."
      />

      <BudgetTable
        title="Outflow"
        groups={outflowGroups}
        amounts={amounts}
        actuals={actuals}
        isIncome={false}
        shadeGroupRows
        openGroups={openGroups}
        onToggleGroup={handleToggleGroup}
        onChangeAmount={handleChangeAmount}
        goals={goals ?? []}
        debts={debts ?? []}
        msiPlans={activeMsiPlans}
        msiPaid={msiPaid}
        onChangeMsiPaid={handleChangeMsiPaid}
        emptyMessage="No categories yet."
      />

      <BudgetTable
        title="Investment"
        groups={investmentGroups}
        amounts={amounts}
        actuals={actuals}
        isIncome={false}
        shadeGroupRows
        openGroups={openGroups}
        onToggleGroup={handleToggleGroup}
        onChangeAmount={handleChangeAmount}
        emptyMessage="No investment categories yet."
      />
    </div>
  )
}
