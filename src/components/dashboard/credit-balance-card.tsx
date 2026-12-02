import { Link } from 'react-router-dom'

import { CreditUtilizationBar } from '@/components/accounts/credit-utilization-bar'
import { ACCOUNT_IMAGE_ASPECT_CLASS, formatCurrency, type Account } from '@/lib/accounts'

// CU-063 — mismo shell visual que AccountCardTile (imagen de fondo o degradado por color, scrim
// para legibilidad) y misma estructura de contenido: nombre y saldo centrados, un renglón anclado
// abajo. Lo propio de una tarjeta de crédito es qué ocupa ese renglón: la barra de utilización de
// línea (RN-234/RN-352) en vez del tipo de cuenta, que aquí no aporta nada porque siempre es
// `credito`. Esa barra vive en `CreditUtilizationBar`, compartida con el detalle de la tarjeta: los
// cortes de color son lo que no debe divergir entre pantallas.
//
// El avance de gasto del ciclo (RN-236/RN-237) no se muestra aquí, sino en el detalle de la tarjeta
// — la card tiene que medir y estructurarse igual tenga o no `gasto_minimo_mensual` configurado, y
// colgar de él un bloque entero hacía que unas cards se estructuraran distinto de otras dentro de
// la misma cuadrícula.
//
// Enlaza al detalle de cuenta del Dashboard, igual que AccountCardTile.
export function CreditBalanceCard({ account }: { account: Account }) {
  const hasImage = Boolean(account.imagen_url)
  const lineaCredito = account.linea_credito ?? 0

  return (
    <Link
      to={`/accounts/${account.id}`}
      className={`relative block overflow-hidden rounded-xl ${ACCOUNT_IMAGE_ASPECT_CLASS}`}
      style={
        hasImage
          ? undefined
          : {
              background: `linear-gradient(135deg, ${account.color}, color-mix(in srgb, ${account.color} 55%, black))`,
            }
      }
    >
      {hasImage && (
        <img src={account.imagen_url!} alt="" className="absolute inset-0 size-full object-cover" />
      )}

      <div
        className={`absolute inset-0 bg-gradient-to-t ${hasImage ? 'from-black/80 via-black/10' : 'from-black/40'} to-transparent`}
      />

      <div className="relative flex h-full flex-col p-4">
        <div className="flex flex-1 flex-col justify-center gap-1 pt-4">
          <p className="truncate text-sm font-medium text-white/80">{account.nombre}</p>
          <p className="font-mono text-2xl font-medium text-white">{formatCurrency(account.saldo_actual)}</p>
        </div>

        <CreditUtilizationBar
          lineaCredito={lineaCredito}
          saldoActual={account.saldo_actual}
          tone="overlay"
        />
      </div>
    </Link>
  )
}
