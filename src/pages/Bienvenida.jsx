import React, { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCircle, Eye, EyeOff, Mail, Loader2 } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import Button from '../components/UI/Button'
import Logo from '../components/UI/Logo'
import { getPlan, track } from '../data/plans'

const API_URL = import.meta.env.VITE_API_URL || ''
const POLL_MS = 2500
const MAX_POLLS = 24 // un minuto

// Página de vuelta de Stripe (?session_id=…) y destino del enlace del correo
// de bienvenida (?acceso=…). La cuenta la crea el servidor cuando Stripe
// confirma el pago; aquí el alumno solo elige su contraseña.
export default function Bienvenida() {
  const [params] = useSearchParams()
  const sessionId = params.get('session_id') || ''
  const acceso = params.get('acceso') || ''
  const { user, ssoLogin, refreshUser } = useAuth()
  const navigate = useNavigate()
  const [info, setInfo] = useState(null)      // respuesta del servidor
  const [phase, setPhase] = useState('loading') // loading | slow | ready | invalid
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const polls = useRef(0)

  useEffect(() => { document.title = 'Bienvenido a Schule' }, [])

  // La compra se cuenta una sola vez por pago, aunque se recargue la página.
  useEffect(() => {
    if (!sessionId) return
    const key = 'schule_purchase_' + sessionId.slice(-16)
    try {
      if (localStorage.getItem(key)) return
      localStorage.setItem(key, '1')
    } catch { /* modo privado */ }
    const plan = getPlan(params.get('plan'))
    track('purchase', { plan: plan?.id, value: plan?.value, currency: 'EUR' })
  }, [sessionId, params])

  useEffect(() => {
    if (!sessionId && !acceso) { setPhase('invalid'); return }
    let alive = true, timer = null
    const q = acceso ? `acceso=${encodeURIComponent(acceso)}` : `session_id=${encodeURIComponent(sessionId)}`
    const check = async () => {
      try {
        const res = await fetch(`${API_URL}/api/checkout/status?${q}`)
        const data = await res.json().catch(() => ({}))
        if (!alive) return
        if (res.status === 400 || data.state === 'invalid') return setPhase('invalid')
        // Servidor anterior a este flujo: quien ya tiene sesión va a su panel.
        if (res.status === 404 && localStorage.getItem('auth_token')) {
          return navigate(`/dashboard?payment=success&plan=${params.get('plan') || ''}`, { replace: true })
        }
        if (data.state === 'ready') { setInfo(data); setPhase('ready'); refreshUser?.(); return }
      } catch { /* se reintenta */ }
      if (!alive) return
      polls.current += 1
      if (polls.current >= MAX_POLLS) return setPhase('slow')
      timer = setTimeout(check, POLL_MS)
    }
    check()
    return () => { alive = false; clearTimeout(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, acceso])

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    if (password.length < 8) return setError('La contraseña debe tener al menos 8 caracteres.')
    setSaving(true)
    try {
      const res = await fetch(`${API_URL}/api/checkout/set-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId, acceso, password }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.token) {
        setSaving(false)
        if (data.code === 'already_set') return setInfo(i => ({ ...i, needsPassword: false }))
        return setError(data.error || 'No se pudo guardar la contraseña. Inténtalo de nuevo.')
      }
      ssoLogin(data.token, data.user)
      navigate('/dashboard', { replace: true })
    } catch {
      setSaving(false)
      setError('No hay conexión con el servidor. Inténtalo de nuevo.')
    }
  }

  const plan = getPlan(info?.plan || params.get('plan'))
  const loggedInOwner = user && info && user.email?.toLowerCase() === info.email?.toLowerCase()

  return (
    <div className="min-h-screen bg-gradient-to-br from-orange-50 via-white to-amber-50 dark:from-gray-900 dark:via-gray-800 dark:to-gray-900 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="flex justify-center mb-6"><Logo /></div>
        <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-lg p-7 text-gray-900 dark:text-white">
          {phase === 'loading' && (
            <div className="text-center py-6">
              <Loader2 className="w-8 h-8 mx-auto mb-4 animate-spin text-orange-500" />
              <h1 className="text-xl font-bold mb-2">{acceso ? 'Abriendo tu acceso…' : 'Confirmando tu pago…'}</h1>
              <p className="text-sm opacity-70">Tarda unos segundos. No cierres esta página.</p>
            </div>
          )}

          {phase === 'slow' && (
            <div className="text-center py-2">
              <Mail className="w-9 h-9 mx-auto mb-4 text-orange-500" />
              <h1 className="text-xl font-bold mb-2">Tu pago está en camino</h1>
              <p className="text-sm opacity-80 mb-5">
                La confirmación está tardando más de lo normal. En cuanto llegue recibirás un correo con el enlace para
                crear tu contraseña y entrar. Revisa también la carpeta de spam.
              </p>
              <Button onClick={() => window.location.reload()} className="w-full">Volver a comprobar</Button>
            </div>
          )}

          {phase === 'invalid' && (
            <div className="text-center py-2">
              <h1 className="text-xl font-bold mb-2">Este enlace no es válido</h1>
              <p className="text-sm opacity-80 mb-5">
                Si ya creaste tu contraseña, inicia sesión con tu email. Si no, en la pantalla de inicio de sesión puedes
                pedir un enlace de acceso a tu correo.
              </p>
              <Link to="/login"><Button className="w-full">Iniciar sesión</Button></Link>
            </div>
          )}

          {phase === 'ready' && info && (
            <>
              <div className="text-center mb-5">
                <CheckCircle className="w-10 h-10 mx-auto mb-3 text-green-500" />
                <h1 className="text-xl font-bold mb-1">{sessionId ? 'Pago recibido' : 'Bienvenido a Schule'}</h1>
                <p className="text-sm opacity-80">
                  {plan ? <>Tu plan <strong>{plan.name}</strong> ya está activo.</> : 'Tu plan ya está activo.'}
                </p>
              </div>

              {info.needsPassword ? (
                <form onSubmit={submit}>
                  <p className="text-sm mb-4">
                    Hemos creado tu cuenta con el email <strong className="break-all">{info.email}</strong>. Elige una
                    contraseña para entrar.
                  </p>
                  <label className="block text-sm font-semibold mb-1" htmlFor="pw">Contraseña</label>
                  <div className="relative mb-2">
                    <input
                      id="pw" type={show ? 'text' : 'password'} value={password} autoFocus autoComplete="new-password"
                      onChange={e => setPassword(e.target.value)} placeholder="Mínimo 8 caracteres"
                      className="w-full rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-4 py-3 pr-11 text-gray-900 dark:text-white"
                    />
                    <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 opacity-60">
                      {show ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                    </button>
                  </div>
                  {error && <p className="text-sm text-red-500 mb-2">{error}</p>}
                  <Button type="submit" disabled={saving} className="w-full mt-2">
                    {saving ? 'Guardando…' : 'Crear contraseña y entrar'}
                  </Button>
                  <p className="text-xs opacity-60 mt-4">
                    También te hemos enviado un correo con tus datos de acceso y los primeros pasos.
                  </p>
                </form>
              ) : loggedInOwner ? (
                <Button onClick={() => navigate('/dashboard', { replace: true })} className="w-full">Ir a mi panel</Button>
              ) : (
                <>
                  <p className="text-sm mb-4">
                    {info.expired
                      ? <>Este enlace ha caducado. Pide un enlace de acceso a tu email <strong className="break-all">{info.email}</strong> desde la pantalla de inicio de sesión.</>
                      : <>Tu cuenta <strong className="break-all">{info.email}</strong> ya tiene contraseña. Inicia sesión para entrar.</>}
                  </p>
                  <Link to="/login"><Button className="w-full">Iniciar sesión</Button></Link>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
