import React, { useEffect, useState } from 'react'
import { Eye, ClipboardList, Mail, UserPlus, CreditCard, Euro, Users, Undo2 } from 'lucide-react'
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts'
import { getPlan } from '../../data/plans'

const API_URL = import.meta.env.VITE_API_URL || ''
const PERIODS = [[7, '7 días'], [30, '30 días'], [90, '90 días']]

const pct = (a, b) => (b > 0 ? `${(100 * a / b).toFixed(a / b < 0.1 ? 1 : 0)} %` : '–')
const planName = id => getPlan(id)?.name || id

function Kpi({ icon: Icon, label, value, hint, color = '#F97316' }) {
  return (
    <div className="card p-5 flex items-start gap-3">
      <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: `${color}20` }}>
        <Icon className="w-5 h-5" style={{ color }} />
      </div>
      <div className="min-w-0">
        <p className="text-xs text-gray-500 dark:text-gray-400">{label}</p>
        <p className="text-2xl font-bold text-gray-800 dark:text-gray-100 leading-tight">{value}</p>
        {hint && <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{hint}</p>}
      </div>
    </div>
  )
}

// Panel de marketing: visitas, embudo de venta y conversión de los leads del
// test de nivel. Los datos de visitas empiezan el día en que se desplegó.
export default function MarketingPanel() {
  const [days, setDays] = useState(30)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    setError('')
    fetch(`${API_URL}/api/admin/marketing?days=${days}`, { headers: { Authorization: `Bearer ${localStorage.getItem('auth_token')}` } })
      .then(r => { if (!r.ok) throw new Error(); return r.json() })
      .then(d => { if (alive) setData(d) })
      .catch(() => { if (alive) setError('No se pudieron cargar los datos de marketing.') })
    return () => { alive = false }
  }, [days])

  const t = data?.totals
  const funnel = t ? [
    ['Visitantes', t.visitors],
    ['Entran al test de nivel', t.testVisitors],
    ['Dejan su email (leads)', t.leads],
    ['Crean una cuenta', t.signups],
    ['Compran', t.purchases],
  ] : []
  const maxFunnel = Math.max(1, ...funnel.map(f => f[1]))
  const lc = data?.leadConversion

  return (
    <section className="mb-10">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-xl font-bold text-gray-800 dark:text-gray-100">Marketing y ventas</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">Visitas a la web, leads del test de nivel y compras.</p>
        </div>
        <div className="flex rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden text-sm">
          {PERIODS.map(([d, label]) => (
            <button
              key={d}
              onClick={() => setDays(d)}
              className={`px-3 py-1.5 font-semibold ${days === d ? 'bg-orange-500 text-white' : 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
            >{label}</button>
          ))}
        </div>
      </div>

      {error && <p className="card p-4 text-sm text-red-600">{error}</p>}
      {!data && !error && <p className="card p-4 text-sm text-gray-500">Cargando…</p>}

      {data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
            <Kpi icon={Eye} label="Visitantes" value={t.visitors.toLocaleString('es')} hint={`${t.pageViews.toLocaleString('es')} páginas vistas`} color="#3B82F6" />
            <Kpi icon={Mail} label="Leads del test" value={t.leads.toLocaleString('es')} hint={`${pct(t.leads, t.visitors)} de los visitantes`} color="#8B5CF6" />
            <Kpi icon={CreditCard} label="Compras" value={t.purchases.toLocaleString('es')} hint={`${pct(t.purchases, t.visitors)} de los visitantes`} color="#22C55E" />
            <Kpi icon={Euro} label="Ingresos del periodo" value={`${t.revenue.toLocaleString('es')} €`} hint="Primer pago, sin devoluciones" />
            <Kpi icon={ClipboardList} label="Lead → compra" value={pct(lc.period.bought, lc.period.leads)} hint={`${lc.period.bought} de ${lc.period.leads} leads del periodo`} color="#EC4899" />
            <Kpi icon={UserPlus} label="Cuentas nuevas" value={t.signups.toLocaleString('es')} hint={`${pct(t.purchases, t.signups)} acaban comprando`} color="#3B82F6" />
            <Kpi icon={Users} label="Suscriptores activos" value={t.activeSubscribers.toLocaleString('es')} hint={`${t.mrr.toLocaleString('es')} € al mes recurrentes`} color="#22C55E" />
            <Kpi icon={Undo2} label="Devoluciones" value={t.refunds.toLocaleString('es')} hint={`${pct(t.refunds, t.purchases)} de las compras`} color="#EF4444" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
            <div className="card p-6">
              <h3 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">Embudo de venta</h3>
              <div className="space-y-3">
                {funnel.map(([label, n], i) => (
                  <div key={label}>
                    <div className="flex justify-between text-sm mb-1">
                      <span className="text-gray-700 dark:text-gray-200">{label}</span>
                      <span className="font-bold text-gray-800 dark:text-gray-100">
                        {n.toLocaleString('es')}
                        {i > 0 && <span className="ml-2 font-normal text-gray-500">{pct(n, funnel[i - 1][1])} del paso anterior</span>}
                      </span>
                    </div>
                    <div className="h-2.5 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden">
                      <div className="h-full rounded-full bg-orange-500" style={{ width: `${Math.max(n > 0 ? 2 : 0, 100 * n / maxFunnel)}%` }} />
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-4">
                No todos pasan por el test: quien compra directamente desde la landing cuenta en «Compran» sin ser lead.
              </p>
            </div>

            <div className="card p-6">
              <h3 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">Leads del test de nivel</h3>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-gray-500 dark:text-gray-400">
                    <th className="pb-2 font-medium" />
                    <th className="pb-2 font-medium text-right">Últimos {data.days} días</th>
                    <th className="pb-2 font-medium text-right">Desde el inicio</th>
                  </tr>
                </thead>
                <tbody className="text-gray-800 dark:text-gray-100">
                  {[
                    ['Hicieron el test y dejaron su email', lc.period.leads, lc.allTime.leads],
                    ['Crearon una cuenta', `${lc.period.registered} (${pct(lc.period.registered, lc.period.leads)})`, `${lc.allTime.registered} (${pct(lc.allTime.registered, lc.allTime.leads)})`],
                    ['Compraron un plan', `${lc.period.bought} (${pct(lc.period.bought, lc.period.leads)})`, `${lc.allTime.bought} (${pct(lc.allTime.bought, lc.allTime.leads)})`],
                  ].map(([label, a, b]) => (
                    <tr key={label} className="border-t border-gray-100 dark:border-gray-700">
                      <td className="py-2.5">{label}</td>
                      <td className="py-2.5 text-right font-semibold">{a}</td>
                      <td className="py-2.5 text-right font-semibold">{b}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-4">
                Correos de seguimiento: {data.sequence.enabled ? 'activos' : 'apagados'}.{' '}
                {t.leadsConsented} de {t.leads} leads del periodo aceptaron recibirlos. Bajas en total: {data.sequence.unsubscribed}.
              </p>
            </div>
          </div>

          <div className="card p-6 mb-6">
            <h3 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">Visitantes, leads y compras por día</h3>
            <ResponsiveContainer width="100%" height={280}>
              <LineChart data={data.series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={d => d.slice(5).split('-').reverse().join('/')} />
                <YAxis yAxisId="left" tick={{ fontSize: 11 }} allowDecimals={false} />
                <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11 }} allowDecimals={false} />
                <Tooltip />
                <Legend />
                <Line yAxisId="left" type="monotone" dataKey="visitors" name="Visitantes" stroke="#3B82F6" strokeWidth={2} dot={false} />
                <Line yAxisId="right" type="monotone" dataKey="leads" name="Leads" stroke="#8B5CF6" strokeWidth={2} dot={false} />
                <Line yAxisId="right" type="monotone" dataKey="purchases" name="Compras" stroke="#22C55E" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">Visitantes en el eje izquierdo; leads y compras en el derecho.</p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="card p-6">
              <h3 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">De dónde vienen</h3>
              {data.sources.length === 0 ? <p className="text-sm text-gray-500">Aún no hay visitas registradas.</p> : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-gray-500 dark:text-gray-400">
                      <th className="pb-2 font-medium">Origen</th>
                      <th className="pb-2 font-medium text-right">Visitantes</th>
                      <th className="pb-2 font-medium text-right">Leads</th>
                      <th className="pb-2 font-medium text-right">Compras</th>
                    </tr>
                  </thead>
                  <tbody className="text-gray-800 dark:text-gray-100">
                    {data.sources.map(s => (
                      <tr key={s.source} className="border-t border-gray-100 dark:border-gray-700">
                        <td className="py-2">{s.source}</td>
                        <td className="py-2 text-right">{s.visitors}</td>
                        <td className="py-2 text-right">{s.leads}</td>
                        <td className="py-2 text-right font-semibold">{s.purchases}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {data.campaigns.length > 0 && (
                <>
                  <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100 mt-5 mb-2">Por campaña</h4>
                  <table className="w-full text-sm">
                    <tbody className="text-gray-800 dark:text-gray-100">
                      {data.campaigns.map(c => (
                        <tr key={c.campaign} className="border-t border-gray-100 dark:border-gray-700">
                          <td className="py-2">{c.campaign}</td>
                          <td className="py-2 text-right">{c.visitors} visit.</td>
                          <td className="py-2 text-right">{c.leads} leads</td>
                          <td className="py-2 text-right font-semibold">{c.purchases} compras</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-4">
                El origen se toma de las etiquetas utm de tus anuncios o de la web de procedencia. «directo» es quien escribe la dirección o llega sin origen.
              </p>
            </div>

            <div className="card p-6">
              <h3 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">Planes</h3>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-gray-500 dark:text-gray-400">
                    <th className="pb-2 font-medium">Plan</th>
                    <th className="pb-2 font-medium text-right">Compras ({data.days} d)</th>
                    <th className="pb-2 font-medium text-right">Devueltas</th>
                    <th className="pb-2 font-medium text-right">Activos hoy</th>
                  </tr>
                </thead>
                <tbody className="text-gray-800 dark:text-gray-100">
                  {['entrena', 'profe', 'habla', 'anual'].map(id => {
                    const p = data.purchasesByPlan.find(x => x.plan === id)
                    const a = data.activeByPlan.find(x => x.plan === id)
                    return (
                      <tr key={id} className="border-t border-gray-100 dark:border-gray-700">
                        <td className="py-2">{planName(id)}</td>
                        <td className="py-2 text-right">{p?.n || 0}</td>
                        <td className="py-2 text-right">{p?.refunded || 0}</td>
                        <td className="py-2 text-right font-semibold">{a?.n || 0}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </section>
  )
}
