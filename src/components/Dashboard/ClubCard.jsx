import React, { useCallback, useEffect, useState } from 'react'
import { Users, ExternalLink, Check, Loader2, Video, CalendarDays } from 'lucide-react'

const API_URL = import.meta.env.VITE_API_URL || ''
const authHeaders = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('auth_token')}` })

// Fecha en la zona horaria del alumno: «sábado 19 de diciembre, 16:00».
function formatSession(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const day = d.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' })
  const time = d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })
  return `${day}, ${time}`
}

// Club de conversación dentro de Schule (plan con Club): el alumno se apunta
// a cada sábado y entra a la clase desde aquí. Si la plataforma de la academia
// aún no ofrece esos datos, queda el enlace a su plataforma.
export default function ClubCard() {
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/club`, { headers: authHeaders() })
      if (!res.ok) throw new Error()
      setData(await res.json())
    } catch {
      setData({ available: false, sessions: [], platformUrl: 'https://b2c.aprender-aleman.de' })
    }
  }, [])
  useEffect(() => { load() }, [load])

  const enroll = async (s, action) => {
    setBusy(s.id)
    setMessage(null)
    try {
      const res = await fetch(`${API_URL}/api/club/enroll`, { method: 'POST', headers: authHeaders(), body: JSON.stringify({ sesionId: s.id, action }) })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || 'No se pudo guardar el cambio.')
      setMessage({ ok: true, text: action === 'join' ? '¡Apuntado! Te esperamos el sábado.' : 'Hemos quitado tu asistencia.' })
      await load()
    } catch (err) {
      setMessage({ ok: false, text: err.message })
    } finally {
      setBusy('')
    }
  }

  const enter = async s => {
    // La pestaña se abre ya, dentro del clic, para que el navegador no la bloquee.
    const tab = window.open('', '_blank')
    setBusy(s.id)
    try {
      const res = await fetch(`${API_URL}/api/club/enter`, { method: 'POST', headers: authHeaders(), body: JSON.stringify({ sesionId: s.id }) })
      const body = await res.json().catch(() => ({}))
      const url = body.url || data?.platformUrl
      if (tab) tab.location.href = url
      else window.location.href = url
    } catch {
      if (tab) tab.location.href = data?.platformUrl
    } finally {
      setBusy('')
    }
  }

  if (!data) return null
  const sessions = data.sessions || []

  return (
    <section className="mt-8 rounded-3xl bg-gray-900 text-white p-6 md:p-8 border border-orange-500/40">
      <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5">
        <div className="w-16 h-16 rounded-2xl bg-orange-500 flex items-center justify-center shrink-0"><Users size={30} /></div>
        <div className="flex-1 text-center sm:text-left">
          <p className="text-xs font-bold uppercase tracking-widest text-orange-400 mb-1">Incluido en tu plan</p>
          <h2 className="text-xl md:text-2xl font-extrabold">Club de conversación</h2>
          <p className="text-sm text-gray-300 mt-1.5 leading-relaxed">
            Clase en vivo con profesor nativo, cada sábado a las 16:00 (hora de Berlín).
            {data.available
              ? ' Apúntate a los sábados que quieras y entra a la clase desde aquí.'
              : ' Entra en la plataforma de Aprender-Aleman.de con el acceso que te enviamos por correo y pulsa «Me apunto» en el sábado que quieras.'}
          </p>
        </div>
        {!data.available && (
          <a href={data.platformUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 bg-orange-500 text-white font-bold px-5 py-3 rounded-xl whitespace-nowrap">
            Ir al Club <ExternalLink size={16} />
          </a>
        )}
      </div>

      {data.available && (
        <div className="mt-6 space-y-3">
          {sessions.length === 0 && <p className="text-sm text-gray-400">Todavía no hay sábados publicados. Vuelve a mirar en unos días.</p>}
          {sessions.map(s => (
            <div key={s.id} className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-2xl bg-white/5 border border-white/10 p-4">
              <div className="flex-1 min-w-0">
                <p className="font-bold first-letter:uppercase flex items-center gap-2"><CalendarDays size={16} className="text-orange-400 shrink-0" />{formatSession(s.startsAt)}</p>
                <p className="text-xs text-gray-400 mt-0.5">
                  {s.durationMinutes} minutos · en tu hora local
                  {!s.hasTeacher && ' · profe por confirmar'}
                  {s.enrolled && <span className="ml-2 inline-flex items-center gap-1 text-green-400 font-semibold"><Check size={12} /> Estás apuntado</span>}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 sm:justify-end">
                {s.enrolled && s.joinableNow && (
                  <button onClick={() => enter(s)} disabled={busy === s.id} className="inline-flex items-center gap-2 bg-green-500 hover:bg-green-600 text-white font-bold px-4 py-2.5 rounded-xl disabled:opacity-60">
                    {busy === s.id ? <Loader2 size={16} className="animate-spin" /> : <Video size={16} />} Entrar a la clase
                  </button>
                )}
                {!s.enrolled && s.canJoin && (
                  <button onClick={() => enroll(s, 'join')} disabled={busy === s.id} className="inline-flex items-center gap-2 bg-orange-500 hover:bg-orange-600 text-white font-bold px-4 py-2.5 rounded-xl disabled:opacity-60">
                    {busy === s.id && <Loader2 size={16} className="animate-spin" />} Me apunto
                  </button>
                )}
                {s.enrolled && s.canLeave && !s.joinableNow && (
                  <button onClick={() => enroll(s, 'leave')} disabled={busy === s.id} className="inline-flex items-center gap-2 border border-white/20 hover:bg-white/10 text-gray-200 font-semibold px-4 py-2.5 rounded-xl disabled:opacity-60">
                    {busy === s.id && <Loader2 size={16} className="animate-spin" />} Ya no puedo ir
                  </button>
                )}
                {!s.enrolled && !s.canJoin && <span className="text-xs text-gray-400 self-center">{s.hasTeacher ? 'Inscripción cerrada' : 'Aún no se puede reservar'}</span>}
              </div>
            </div>
          ))}
          {message && <p role="status" className={`text-sm font-semibold ${message.ok ? 'text-green-400' : 'text-red-400'}`}>{message.text}</p>}
          <p className="text-xs text-gray-500">Puedes cancelar tu asistencia hasta el viernes a las 18:00 (hora de Berlín).</p>
        </div>
      )}
    </section>
  )
}
