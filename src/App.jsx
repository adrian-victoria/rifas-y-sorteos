import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { supabase } from './supabase'
import { exportarRifa, exportarCaja } from './exportar'

// Imágenes de marca servidas desde public/brand/ (respeta la base de Vite si la app vive en una subcarpeta)
const BRAND = import.meta.env.BASE_URL + 'brand/'

const fmt = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
const money = (n) => '$' + fmt(n)
// Pluralización: plural(2, 'boleta', 'boletas') -> "2 boletas"
const palabra = (n, uno, varios) => (Number(n) === 1 ? uno : varios)
const plural = (n, uno, varios) => `${fmt(n)} ${palabra(n, uno, varios)}`
const NOMBRE_PENDIENTE = 'Nombre pendiente'
// "Restablecer verificación" borra el factor TOTP (app del celular), no confirma el correo
const AYUDA_VERIFICACION = 'El usuario deberá configurar otra vez el código de verificación en su celular.'
const iniciales = (p) => {
  const partes = p.nombre ? p.nombre.trim().split(/\s+/) : [String(p.email || '?').split('@')[0]]
  return (partes.length > 1 ? partes[0][0] + partes[1][0] : partes[0].slice(0, 2)).toUpperCase()
}
// Mensajes de error: qué pasó + cómo arreglarlo
function mensajeError(error, que = 'No se pudo completar la acción.') {
  const t = String(error?.message || error || '')
  if (/failed to fetch|networkerror|load failed/i.test(t)) return 'No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.'
  if (/already (been )?registered|already exists|ya (existe|está registrado)/i.test(t) && /mail|user|usuario|correo/i.test(t)) return 'Ese correo ya está registrado. Usa otro o restablece la contraseña.'
  if (/duplicate key/i.test(t)) return 'Ese dato ya existe. Revisa que no esté repetido e inténtalo de nuevo.'
  if (/row-level security|permission denied|not allowed|forbidden/i.test(t)) return 'No tienes permiso para hacer esto. Pídele a un administrador que lo haga.'
  if (/password/i.test(t) && /least|short|characters|caracteres/i.test(t)) return 'La contraseña es muy corta. Usa al menos 8 caracteres.'
  if (/invalid/i.test(t) && /mail/i.test(t)) return 'El correo no es válido. Revisa que esté bien escrito, por ejemplo nombre@correo.com.'
  if (/jwt|session/i.test(t) && /expired|invalid|missing/i.test(t)) return 'Tu sesión expiró. Vuelve a entrar con tu correo y contraseña.'
  // Mensajes que ya vienen en español desde el servidor: se conservan como detalle
  if (/[áéíóúñ¿¡]|\b(no se|debe|solo|boletas?|rifa|usuario)\b/i.test(t)) return `${que} ${t.replace(/\.?$/, '.')}`
  return `${que} Inténtalo de nuevo; si sigue fallando, avisa al administrador.`
}

const ICONOS = {
  monedas: <><circle cx="12" cy="12" r="8.5" /><path d="M14.8 9.2c-.5-.9-1.5-1.4-2.8-1.4-1.6 0-2.8.8-2.8 2s1.1 1.7 2.8 2.1c1.7.4 2.9.9 2.9 2.2 0 1.2-1.2 2.1-2.9 2.1-1.4 0-2.5-.6-3-1.6M12 6.5v1.3M12 16.2v1.3" /></>,
  billete: <><rect x="2.5" y="6" width="19" height="12" rx="2" /><circle cx="12" cy="12" r="2.8" /><path d="M6 9.5v.01M18 14.5v.01" /></>,
  transferencia: <><path d="M4 8h14M14 4l4 4-4 4" /><path d="M20 16H6M10 12l-4 4 4 4" /></>,
  reloj: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  boleto: <><path d="M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4z" /><path d="M14 7v10" strokeDasharray="2 2" /></>,
}
function Icono({ tipo, tam = 24 }) {
  return (
    <svg viewBox="0 0 24 24" width={tam} height={tam} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONOS[tipo]}
    </svg>
  )
}
function Dato({ tipo, valor, etiqueta }) {
  return (
    <div className="tarjeta-d">
      <span className="ico"><Icono tipo={tipo} /></span>
      <span className="tx"><b className={valor === money(0) ? 'cero' : undefined}>{valor}</b><span>{etiqueta}</span></span>
    </div>
  )
}

// Diálogo de confirmación accesible con <dialog> nativo:
// atrapa el foco, Esc cancela, el foco inicial va en "Cancelar" y al cerrar vuelve al botón que lo abrió.
function Confirmar({ titulo, texto, boton, peligro, onAceptar, onCancelar }) {
  const ref = useRef(null)
  const cancelarRef = useRef(null)
  const idT = useId(), idD = useId()
  const previoRef = useRef(undefined)
  if (previoRef.current === undefined) previoRef.current = document.activeElement
  useEffect(() => {
    const d = ref.current
    const previo = previoRef.current
    if (!d.open) d.showModal()
    cancelarRef.current?.focus()
    // Al desmontar, el <dialog> ya no está en el DOM y el navegador no restaura el foco: se hace a mano
    return () => {
      if (d.open) d.close()
      if (previo?.isConnected) previo.focus()
    }
  }, [])
  return (
    <dialog ref={ref} className="confirmar" aria-labelledby={idT} aria-describedby={idD}
      onCancel={(e) => { e.preventDefault(); onCancelar() }}
      onClick={(e) => { if (e.target === ref.current) onCancelar() }}>
      <div className="confirmar-c">
        <h2 id={idT}>{titulo}</h2>
        {texto && <p id={idD}>{texto}</p>}
        <div className="acciones">
          <button type="button" ref={cancelarRef} className="btn sec" onClick={onCancelar}>Cancelar</button>
          <button type="button" className={peligro ? 'btn peligro lleno' : 'btn'} onClick={onAceptar}>{boton}</button>
        </div>
      </div>
    </dialog>
  )
}
// const [dialogo, confirmar] = useConfirmar(); if (!(await confirmar({ ... }))) return
function useConfirmar() {
  const [c, setC] = useState(null)
  const confirmar = (opciones) => new Promise((resolver) => setC({ ...opciones, resolver }))
  const cerrar = (ok) => { c.resolver(ok); setC(null) }
  const dialogo = c && <Confirmar {...c} onAceptar={() => cerrar(true)} onCancelar={() => cerrar(false)} />
  return [dialogo, confirmar]
}
// Aviso flotante: los de éxito se anuncian con role="status" y se ocultan solos; los errores con role="alert" y se cierran a mano
function Aviso({ aviso, cerrar }) {
  useEffect(() => {
    if (aviso?.tipo !== 'ok') return
    const t = setTimeout(cerrar, 5000)
    return () => clearTimeout(t)
  }, [aviso])
  return (
    <div className="toast-zona">
      <div role="status" aria-live="polite">{aviso?.tipo === 'ok' && <div className="toast">{aviso.texto}</div>}</div>
      <div role="alert">
        {aviso?.tipo === 'error' && (
          <div className="toast error">
            <span>{aviso.texto}</span>
            <button type="button" className="toast-x" onClick={cerrar} aria-label="Cerrar aviso">×</button>
          </div>
        )}
      </div>
    </div>
  )
}

// Modal (.velo > .hoja): Esc cierra, el foco entra al primer campo al abrir
// y vuelve al botón que lo abrió al cerrar. Si hay un <dialog> de confirmación abierto encima, Esc es suyo.
function useModal(cerrar) {
  const idTitulo = useId()
  const cerrarRef = useRef(cerrar)
  cerrarRef.current = cerrar
  // Se captura en el primer render: el ref de callback enfoca el campo antes de que corran los efectos
  const previoRef = useRef(undefined)
  if (previoRef.current === undefined) previoRef.current = document.activeElement
  useEffect(() => {
    const previo = previoRef.current
    const tecla = (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) cerrarRef.current() }
    document.addEventListener('keydown', tecla)
    return () => {
      document.removeEventListener('keydown', tecla)
      if (previo?.isConnected) previo.focus()
    }
  }, [])
  // ref de callback: enfoca el primer campo cuando el panel aparece (aunque se monte después, como en Boleta)
  const panel = useCallback((el) => {
    if (!el) return
    const primero = el.querySelector('input:not([disabled]), select:not([disabled]), textarea:not([disabled])') || el.querySelector('button:not([disabled])')
    primero?.focus()
  }, [])
  return [panel, idTitulo]
}

// Valores en miles de pesos: 75 = $75.000; en pagos también 37,5 = $37.500
const pesosCO = new Intl.NumberFormat('es-CO')
const MSG_MILES = 'Escribe el valor en miles, solo números. Ejemplo: 75 para $75.000.'
const MSG_PAGO = 'Escribe el valor en miles, solo números. Ejemplo: 12 para $12.000 o 37,5 para $37.500.'
const deMiles = (v) => Math.round(Number(String(v).replace(',', '.')) * 1000)
const aMiles = (pesos) => String(pesos / 1000).replace('.', ',')
const milesValidos = (v, decimales = false) => (decimales ? /^\d+(,\d{1,3})?$/ : /^\d+$/).test(v) && deMiles(v) > 0
function CampoMiles({ id, value, onChange, idAyuda, etiqueta, ayuda, vista, mensaje = MSG_MILES, ejemplo = '75', decimales = false }) {
  const [tocado, setTocado] = useState(false)
  const ref = useRef(null)
  const idVista = useId(), idError = useId()
  const valido = milesValidos(value, decimales)
  const error = value !== '' && !valido
  // El mensaje propio también aparece en la validación nativa del formulario
  useEffect(() => { ref.current?.setCustomValidity(error ? mensaje : '') }, [error, mensaje])
  return (
    <>
      <div className={'miles' + (error && tocado ? ' invalido' : '')}>
        <span className="miles-pre" aria-hidden="true">$</span>
        <input ref={ref} id={id} className="miles-in" inputMode={decimales ? 'decimal' : 'numeric'} pattern={decimales ? '[0-9]+(,[0-9]{1,3})?' : '[0-9]*'}
          autoComplete="off" placeholder={ejemplo} aria-label={etiqueta} aria-invalid={error && tocado}
          aria-describedby={[idAyuda, idVista, error && tocado ? idError : ''].filter(Boolean).join(' ')}
          value={value} onChange={(e) => onChange(e.target.value.trim())} onBlur={() => setTocado(true)} required />
        <span className="miles-suf" aria-hidden="true">.000</span>
      </div>
      <p id={idAyuda} className="ayuda">{ayuda}</p>
      {error && tocado && <p id={idError} className="error campo-error" role="alert">{mensaje}</p>}
      <p id={idVista} className="vista-previa" role="status">{valido ? `${vista}: $${pesosCO.format(deMiles(value))}` : ''}</p>
    </>
  )
}

const pad = (n) => String(n).padStart(3, '0')
const norm = (x) => String(x ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
// Texto visible de cada estado (el valor guardado no cambia: 'cancelada' se muestra como "Pagada")
const ESTADO = { libre: 'Libre', reservada: 'Reservada', con_abono: 'Con abono', cancelada: 'Pagada', anulada: 'Anulada' }

function Marca({ claro }) {
  // Pantallas de entrada: logo grande. Encabezado: insignia pequeña junto al nombre.
  if (!claro) return <img src={`${BRAND}logo.webp`} srcSet={`${BRAND}logo.webp 1x, ${BRAND}logo@2x.webp 2x`} width="170" height="170" alt="JF Sorteos" decoding="async" className="logo-g" />
  return (
    <div className="marca-h">
      <img src={`${BRAND}logo-mark.png`} width="40" height="40" alt="" aria-hidden="true" decoding="async" className="logo-h" />
      <div className="marca claro"><span className="marca-n">JF Sorteos</span></div>
    </div>
  )
}

function Login() {
  const [email, setEmail] = useState('')
  const [pass, setPass] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [ver, setVer] = useState(false)

  async function entrar(e) {
    e.preventDefault()
    setBusy(true); setErr('')
    const { data, error } = await supabase.auth.signInWithPassword({ email, password: pass })
    if (error) { setErr(/failed to fetch|network/i.test(error.message) ? mensajeError(error) : 'El correo o la contraseña no coinciden. Revísalos e inténtalo de nuevo.'); setBusy(false); return }
    const { data: p } = await supabase.from('perfiles').select('activo').eq('id', data.user.id).single()
    if (!p?.activo) {
      await supabase.auth.signOut({ scope: 'local' })
      setErr('Tu usuario aún no está activado. Pídele al administrador que lo active.')
      setBusy(false); return
    }
    setBusy(false)
  }

  return (
    <div className="login">
      <form className="login-card" onSubmit={entrar}>
        <Marca />
        <h1>Te damos la bienvenida</h1>
        <label>Correo<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" /></label>
        <label>Contraseña
          <span className="clave">
            <input type={ver ? 'text' : 'password'} value={pass} onChange={(e) => setPass(e.target.value)} required autoComplete="current-password" />
            <button type="button" onClick={() => setVer(!ver)} aria-pressed={ver}>{ver ? 'Ocultar' : 'Mostrar'}</button>
          </span>
        </label>
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
      </form>
    </div>
  )
}

function NuevaRifa({ cerrar, listo }) {
  const idValor = useId(), idCant = useId(), idPrecio = useId()
  const [panel, idTitulo] = useModal(cerrar)
  const [f, setF] = useState({ nombre: '', premio: '', loteria: '', fecha_sorteo: '', precio_boleta: '', total_boletas: '1000' })
  const [err, setErr] = useState('')
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  async function crear(e) {
    e.preventDefault()
    if (!milesValidos(f.precio_boleta)) { setErr(MSG_MILES); document.getElementById(idPrecio)?.focus(); return }
    const { error } = await supabase.from('rifas').insert({
      nombre: f.nombre, premio: f.premio || null, loteria: f.loteria || null,
      fecha_sorteo: f.fecha_sorteo || null, precio_boleta: Number(f.precio_boleta) * 1000, total_boletas: Number(f.total_boletas),
    })
    if (error) setErr(mensajeError(error, 'No se pudo crear la rifa.')); else listo()
  }
  return (
    <div className="velo" onClick={cerrar}>
      <form className="hoja" ref={panel} role="dialog" aria-modal="true" aria-labelledby={idTitulo} onClick={(e) => e.stopPropagation()} onSubmit={crear}>
        <h2 id={idTitulo}>Nueva rifa</h2>
        <p className="nota">Al crearla se generan automáticamente las boletas, desde la 001 hasta la cantidad que indiques.</p>
        <label>Nombre de la rifa<input value={f.nombre} onChange={set('nombre')} placeholder="Ej.: Gran rifa de diciembre" required /></label>
        <label>Premio<input value={f.premio} onChange={set('premio')} placeholder="Ej.: Moto Yamaha NMAX" /></label>
        <label>Lotería con la que se juega<input value={f.loteria} onChange={set('loteria')} placeholder="Ej.: Lotería de Medellín" /></label>
        <div className="dos">
          <label>Fecha del sorteo<input type="date" value={f.fecha_sorteo} onChange={set('fecha_sorteo')} /></label>
          <div className="campo">
            <label htmlFor={idPrecio}>Valor de la boleta</label>
            <CampoMiles id={idPrecio} idAyuda={idValor} value={f.precio_boleta} onChange={(v) => setF({ ...f, precio_boleta: v })}
              etiqueta="Valor de la boleta en miles de pesos" ayuda="En miles de pesos. Ejemplo: 75 = $75.000" vista="Cada boleta" />
          </div>
        </div>
        <div className="campo">
          <label>Cantidad de boletas<input type="number" min="1" max="10000" value={f.total_boletas} onChange={set('total_boletas')} required aria-describedby={idCant} /></label>
          <p id={idCant} className="ayuda">De 1 a 10.000.</p>
        </div>
        {err && <p className="error" role="alert">{err}</p>}
        <div className="acciones"><button type="button" className="btn sec" onClick={cerrar}>Cancelar</button><button className="btn">Crear rifa</button></div>
      </form>
    </div>
  )
}

// Cuenta las boletas con abono por rifa (solo lectura, por páginas de 1000)
async function contarAbonos() {
  const c = {}
  for (let i = 0; ; i += 1000) {
    const { data, error } = await supabase.from('boletas').select('rifa_id').eq('estado', 'con_abono').range(i, i + 999)
    if (error || !data) break
    for (const b of data) c[b.rifa_id] = (c[b.rifa_id] || 0) + 1
    if (data.length < 1000) break
  }
  return c
}
const porcentaje = (parte, total) => {
  if (!total || !parte) return '0 %'
  const p = (parte / total) * 100
  return p < 1 ? '<1 %' : Math.round(p) + ' %'
}

function Rifas({ perfil, abrir }) {
  const [lista, setLista] = useState(null)
  const [abonos, setAbonos] = useState({})
  const [nueva, setNueva] = useState(false)
  const cargar = () => {
    supabase.from('resumen_rifas').select('*').then(({ data }) => setLista(data || []))
    contarAbonos().then(setAbonos)
  }
  useEffect(() => { cargar() }, [])
  return (
    <main className="pagina">
      <div className="titulo">
        <h1>Rifas</h1>
        {perfil.rol === 'admin' && <button className="btn" onClick={() => setNueva(true)}>Nueva rifa</button>}
      </div>
      {lista === null && <p className="nota">Cargando…</p>}
      {lista && lista.length === 0 && <p className="vacio">Todavía no hay rifas. {perfil.rol === 'admin' ? 'Crea la primera con el botón de arriba.' : 'El administrador debe crear la primera.'}</p>}
      <div className="rifas">
        {lista?.map((r) => (
          <button key={r.rifa_id} className="rifa" onClick={() => abrir(r.rifa_id)}>
            <span className="rifa-n">{r.nombre}</span>
            <span className="barra">{r.vendidas > 0 && <i style={{ width: (r.vendidas / r.total_boletas) * 100 + '%' }} />}</span>
            <span className="rifa-d rifa-v">{fmt(r.vendidas)} de {fmt(r.total_boletas)} {palabra(r.vendidas, 'vendida', 'vendidas')} · <b className="pct">{porcentaje(r.vendidas, r.total_boletas)}</b></span>
            <span className="rifa-d">{plural(r.canceladas, 'pagada', 'pagadas')} · {fmt(r.con_abono ?? abonos[r.rifa_id] ?? 0)} con abono · {plural(r.libres, 'libre', 'libres')}</span>
          </button>
        ))}
      </div>
      {nueva && <NuevaRifa cerrar={() => setNueva(false)} listo={() => { setNueva(false); cargar() }} />}
    </main>
  )
}

function Boleta({ id, r, perfil, cerrar, recargar }) {
  const idValor = useId(), idPago = useId()
  const [dialogo, confirmar] = useConfirmar()
  const [panel, idTitulo] = useModal(cerrar)
  const [b, setB] = useState(null)
  const [pagos, setPagos] = useState([])
  const [f, setF] = useState({ nombre: '', apellido: '', cedula: '', celular: '' })
  const [valor, setValor] = useState('')
  const [metodo, setMetodo] = useState('efectivo')
  const [err, setErr] = useState('')

  const refrescar = async () => {
    const { data } = await supabase.from('boletas').select('*').eq('id', id).single()
    setB(data)
    setF({ nombre: data.nombre || '', apellido: data.apellido || '', cedula: data.cedula || '', celular: data.celular || '' })
    const p = await supabase.from('pagos').select('*').eq('boleta_id', id).order('numero_pago')
    setPagos(p.data || [])
  }
  useEffect(() => { refrescar() }, [id])
  if (!b) return null

  const activos = pagos.filter((p) => !p.anulado)
  const pagado = activos.reduce((s, p) => s + Number(p.valor), 0)
  const pendiente = Number(b.precio) - pagado
 const siguiente = [1, 2, 3].find((n) => !activos.some((p) => p.numero_pago === n))
  const sugerido = siguiente === 1 ? Math.ceil(b.precio / 2) : pendiente
  const anulada = b.estado === 'anulada'
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })

  async function guardar(e) {
    e.preventDefault(); setErr('')
    const { error } = await supabase.from('boletas').update(f).eq('id', id)
    if (error) setErr(mensajeError(error, 'No se pudieron guardar los datos del comprador.')); else { await refrescar(); recargar() }
  }
  async function pagar(e) {
    e.preventDefault(); setErr('')
    if (!valor) { setErr('Falta el valor del pago. Escríbelo para poder registrarlo.'); return }
    if (!milesValidos(valor, true)) { setErr(MSG_PAGO); document.getElementById(idPago)?.focus(); return }
    const v = deMiles(valor)
    if (v > pendiente) { setErr(`El pago supera lo que falta por pagar. Escribe un valor de máximo ${money(pendiente)}.`); return }
    const { error } = await supabase.from('pagos').insert({
      boleta_id: id, numero_pago: siguiente, valor: v, metodo,
    })
    if (error) setErr(mensajeError(error, 'No se pudo registrar el pago.')); else { setValor(''); await refrescar(); recargar() }
  }
  async function anular() {
    if (!(await confirmar({ titulo: `¿Anular la boleta ${pad(b.numero)}?`, texto: 'Quedará fuera de la rifa y se registrará quién lo hizo.', boton: 'Anular boleta', peligro: true }))) return
    const { error } = await supabase.from('boletas').update({ estado: 'anulada' }).eq('id', id)
    if (error) setErr(mensajeError(error, 'No se pudo anular la boleta.')); else { await refrescar(); recargar() }
  }

  return (
    <div className="velo" onClick={cerrar}>
      <div className="hoja" ref={panel} role="dialog" aria-modal="true" aria-labelledby={idTitulo} onClick={(e) => e.stopPropagation()}>
        <div className="hoja-cab">
          <h2 id={idTitulo}>Boleta <span className="num">{pad(b.numero)}</span></h2>
          <span className={'sello ' + b.estado}>{ESTADO[b.estado]}</span>
        </div>
        <form onSubmit={guardar}>
          <div className="dos">
            <label>Nombre<input value={f.nombre} onChange={set('nombre')} required disabled={anulada} /></label>
            <label>Apellido<input value={f.apellido} onChange={set('apellido')} required disabled={anulada} /></label>
          </div>
          <div className="dos">
            <label>Cédula<input inputMode="numeric" value={f.cedula} onChange={set('cedula')} required disabled={anulada} /></label>
            <label>Celular<input inputMode="tel" value={f.celular} onChange={set('celular')} required disabled={anulada} /></label>
          </div>
          {!anulada && <button className="btn sec">Guardar datos del comprador</button>}
        </form>

        <div className="pagos">
          <h3>Pagos</h3>
          <p className="nota">Valor de la boleta {money(b.precio)} · Pagado {money(pagado)} · Falta {money(pendiente)}</p>
          {activos.map((p) => (
            <div className="pago" key={p.id}>
              <span>Pago {p.numero_pago}</span>
              <span>{money(p.valor)}</span>
              <span>{p.metodo === 'efectivo' ? 'Efectivo' : 'Transferencia'}</span>
              <span className="nota">{new Date(p.fecha).toLocaleDateString('es-CO')}</span>
            </div>
          ))}
          {!anulada && b.nombre && pendiente > 0 && activos.length < 3 && (
            <form onSubmit={pagar} className="nuevo-pago">
              <div className="campo">
                <label htmlFor={idPago}>Valor del pago {siguiente}</label>
                <CampoMiles id={idPago} idAyuda={idValor} value={valor} onChange={setValor} decimales ejemplo={aMiles(sugerido)}
                  etiqueta={`Valor del pago ${siguiente} en miles de pesos`} ayuda="En miles de pesos. Ejemplo: 12 = $12.000; 37,5 = $37.500"
                  vista="Este pago" mensaje={MSG_PAGO} />
              </div>
              <div className="acciones atajos">
                {siguiente === 1 && Math.ceil(b.precio / 2) < pendiente && <button type="button" className="btn sec peq2" onClick={() => setValor(aMiles(Math.ceil(b.precio / 2)))}>Mitad ({money(Math.ceil(b.precio / 2))})</button>}
                <button type="button" className="btn sec peq2" onClick={() => setValor(aMiles(pendiente))}>Saldo completo ({money(pendiente)})</button>
              </div>
              <label>Forma de pago
                <select value={metodo} onChange={(e) => setMetodo(e.target.value)}>
                  <option value="efectivo">Efectivo</option>
                  <option value="transferencia">Transferencia</option>
                </select>
              </label>
              <button className="btn">Registrar pago {siguiente}</button>
            </form>
          )}
          {!anulada && !b.nombre && <p className="nota">Guarda primero los datos del comprador para poder registrar pagos.</p>}
        </div>

        {err && <p className="error" role="alert">{err}</p>}
        <div className="acciones">
          {perfil.rol === 'admin' && !anulada && <button className="btn peligro" onClick={anular}>Anular boleta</button>}
          <button className="btn sec" onClick={cerrar}>Cerrar</button>
        </div>
        {dialogo}
      </div>
    </div>
  )
}

function Notas({ rifaId, perfil }) {
  const [dialogo, confirmar] = useConfirmar()
  const [lista, setLista] = useState([])
  const [texto, setTexto] = useState('')
  const [err, setErr] = useState('')
  const cargar = () => supabase.from('notas_rifa').select('*').eq('rifa_id', rifaId).order('creado_en', { ascending: false }).then(({ data }) => setLista(data || []))
  useEffect(() => { cargar() }, [rifaId])
  async function agregar(e) {
    e.preventDefault(); setErr('')
    const { error } = await supabase.from('notas_rifa').insert({ rifa_id: rifaId, texto })
    if (error) setErr(mensajeError(error, 'No se pudo guardar la nota.')); else { setTexto(''); cargar() }
  }
  async function borrar(id) {
    if (!(await confirmar({ titulo: '¿Eliminar esta nota?', texto: 'Esto no se puede deshacer.', boton: 'Eliminar', peligro: true }))) return
    const { error } = await supabase.from('notas_rifa').delete().eq('id', id)
    if (error) setErr(mensajeError(error, 'No se pudo eliminar la nota.')); else cargar()
  }
  return (
    <details className="notas">
      <summary>Notas de la rifa ({lista.length})</summary>
      <form onSubmit={agregar}>
        <label className="ancho">Nueva nota<textarea rows={3} maxLength={1000} placeholder="Ej.: Ana paga el saldo el viernes" value={texto} onChange={(e) => setTexto(e.target.value)} required /></label>
        <button className="btn sec peq2" disabled={!texto.trim()}>Agregar nota</button>
      </form>
      {err && <p className="error" role="alert">{err}</p>}
      {lista.map((n) => (
        <div className="nota-item" key={n.id}>
          <p>{n.texto}</p>
          <span className="nota">{n.autor || 'Usuario'}, {cuando(n.creado_en)}</span>
          {perfil.rol === 'admin' && <button className="enlace" onClick={() => borrar(n.id)}>Eliminar</button>}
        </div>
      ))}
      {dialogo}
    </details>
  )
}

function Cantidad({ r, cerrar, listo }) {
  const [panel, idTitulo] = useModal(cerrar)
  const [n, setN] = useState(String(r.total_boletas))
  const [err, setErr] = useState('')
  async function guardar(e) {
    e.preventDefault(); setErr('')
    const { error } = await supabase.rpc('cambiar_cantidad_boletas', { p_rifa: r.rifa_id, p_total: Number(n) })
    if (error) setErr(mensajeError(error, 'No se pudo cambiar la cantidad de boletas.')); else listo()
  }
  return (
    <div className="velo" onClick={cerrar}>
      <form className="hoja" ref={panel} role="dialog" aria-modal="true" aria-labelledby={idTitulo} onClick={(e) => e.stopPropagation()} onSubmit={guardar}>
        <h2 id={idTitulo}>Cantidad de boletas</h2>
        <p className="nota">Hoy la rifa tiene {plural(r.total_boletas, 'boleta', 'boletas')} (de la 001 a la {pad(r.total_boletas)}). Si aumentas, se agregan boletas nuevas al final. Si reduces, se quitan las últimas, y solo si todavía están libres.</p>
        <label>Nueva cantidad<input type="number" min="1" max="10000" value={n} onChange={(e) => setN(e.target.value)} required autoFocus /></label>
        {err && <p className="error" role="alert">{err}</p>}
        <div className="acciones"><button type="button" className="btn sec" onClick={cerrar}>Cancelar</button><button className="btn">Guardar</button></div>
      </form>
    </div>
  )
}

function EliminarRifa({ r, cerrar, listo }) {
  const [panel, idTitulo] = useModal(cerrar)
  const [txt, setTxt] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  async function eliminar(e) {
    e.preventDefault(); setBusy(true); setErr('')
    const { error } = await supabase.rpc('eliminar_rifa', { p_rifa: r.rifa_id })
    if (error) { setErr(mensajeError(error, 'No se pudo eliminar la rifa.')); setBusy(false) } else listo()
  }
  return (
    <div className="velo" onClick={cerrar}>
      <form className="hoja" ref={panel} role="dialog" aria-modal="true" aria-labelledby={idTitulo} onClick={(e) => e.stopPropagation()} onSubmit={eliminar}>
        <h2 id={idTitulo}>Eliminar rifa</h2>
        <p>Vas a eliminar <b>{r.nombre}</b> con todas sus boletas, pagos y notas. Esto no se puede deshacer.</p>
        {r.vendidas > 0 && <p className="error" role="alert">Esta rifa tiene {plural(r.vendidas, 'boleta vendida', 'boletas vendidas')} y {money(r.recaudado)} recaudados.</p>}
        <p className="nota">Queda un resumen en el Historial de cambios con quién la eliminó, cuándo y los datos de las boletas vendidas.</p>
        <label>Para confirmar, escribe el nombre exacto de la rifa<input value={txt} onChange={(e) => setTxt(e.target.value)} autoComplete="off" autoFocus /></label>
        {err && <p className="error" role="alert">{err}</p>}
        <div className="acciones">
          <button type="button" className="btn sec" onClick={cerrar}>Cancelar</button>
          <button className="btn peligro lleno" disabled={busy || txt.trim() !== r.nombre.trim()}>{busy ? 'Eliminando…' : 'Eliminar para siempre'}</button>
        </div>
      </form>
    </div>
  )
}

function Rifa({ id, perfil, volver }) {
  const [r, setR] = useState(null)
  const [bol, setBol] = useState([])
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(null)
  const [cant, setCant] = useState(false)
  const [elim, setElim] = useState(false)
  const [exportando, setExportando] = useState(false)
  const [errExp, setErrExp] = useState('')
  async function exportar() {
    setExportando(true); setErrExp('')
    try { await exportarRifa(id) } catch (e) { setErrExp(mensajeError(e, 'No se pudo exportar el archivo de Excel.')) }
    setExportando(false)
  }
  const cargar = async () => {
    const a = await supabase.from('resumen_rifas').select('*').eq('rifa_id', id).single()
    let caja = {}
    if (perfil.rol === 'admin') {
      const c = await supabase.from('caja_rifas').select('*').eq('rifa_id', id).maybeSingle()
      caja = c.data || {}
    }
    setR({ ...a.data, ...caja })
    const todas = []
    for (let i = 0; ; i += 1000) {
      const { data } = await supabase.from('boletas').select('id,numero,estado,nombre,apellido,cedula').eq('rifa_id', id).order('numero').range(i, i + 999)
      if (!data) break
      todas.push(...data)
      if (data.length < 1000) break
    }
    setBol(todas)
  }
  useEffect(() => { cargar() }, [id])
  if (!r) return <main className="pagina"><p className="nota">Cargando…</p></main>

  // Busca por varias palabras a la vez (nombre y apellido juntos), sin importar tildes ni mayúsculas
  const palabras = norm(q).split(/\s+/).filter(Boolean)
  const vis = palabras.length
    ? bol.filter((b) => {
        const texto = norm([pad(b.numero), b.numero, b.nombre, b.apellido, b.cedula].join(' '))
        return palabras.every((w) => texto.includes(w))
      })
    : bol
  return (
    <main className="pagina">
      <button className="volver" onClick={volver}>‹ Volver a rifas</button>
      <div className="titulo cab-rifa">
        <div><h1>{r.nombre}</h1><span className="nota">{plural(r.total_boletas, 'boleta', 'boletas')}, cada una de {money(r.precio_boleta)}</span></div>
        {perfil.rol === 'admin' && (
          <div className="acciones">
            <button className="btn sec peq2" onClick={exportar} disabled={exportando}>{exportando ? 'Preparando…' : 'Exportar a Excel'}</button>
            <button className="btn sec peq2" onClick={() => setCant(true)}>Cambiar cantidad</button>
            <button className="btn peligro peq2" onClick={() => setElim(true)}>Eliminar rifa</button>
          </div>
        )}
      </div>
      {errExp && <p className="error" role="alert">{errExp}</p>}
      <div className="caja">
        <div><b>{fmt(r.vendidas)}</b><span>{palabra(r.vendidas, 'Vendida', 'Vendidas')}</span></div>
        <div><b>{fmt(r.libres)}</b><span>{palabra(r.libres, 'Libre', 'Libres')}</span></div>
        <div><b>{fmt(r.canceladas)}</b><span>{palabra(r.canceladas, 'Pagada', 'Pagadas')}</span></div>
      </div>
      {perfil.rol === 'admin' && (
        <div className="caja">
          <Dato tipo="monedas" valor={money(r.recaudado)} etiqueta="Recaudado" />
          <Dato tipo="billete" valor={money(r.efectivo)} etiqueta="En efectivo" />
          <Dato tipo="transferencia" valor={money(r.transferencia)} etiqueta="Por transferencia" />
          <Dato tipo="reloj" valor={money(r.por_cobrar)} etiqueta="Por cobrar" />
        </div>
      )}
      <Notas rifaId={id} perfil={perfil} />
      <section className="panel">
        <label>Buscar por número, nombre o cédula<input className="buscar" type="search" placeholder="Ej.: 015, Ana o 1020304050" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <div className="leyenda">
          {['libre', 'reservada', 'con_abono', 'cancelada', 'anulada'].map((e) => <span key={e}><i className={'t ' + e} aria-hidden="true" />{ESTADO[e]}</span>)}
        </div>
        <div className="grilla">
          {vis.map((b) => {
            const info = [`Boleta ${pad(b.numero)}`, ESTADO[b.estado], [b.nombre, b.apellido].filter(Boolean).join(' ')].filter(Boolean).join(' · ')
            return <button key={b.id} className={'t ' + b.estado} title={info} aria-label={info} onClick={() => setSel(b.id)}>{pad(b.numero)}</button>
          })}
        </div>
        {vis.length === 0 && <p className="vacio">No hay boletas que coincidan con la búsqueda.</p>}
      </section>
      {elim && <EliminarRifa r={r} cerrar={() => setElim(false)} listo={volver} />}
      {cant && <Cantidad r={r} cerrar={() => setCant(false)} listo={() => { setCant(false); cargar() }} />}
      {sel && <Boleta id={sel} r={r} perfil={perfil} cerrar={() => setSel(null)} recargar={cargar} />}
    </main>
  )
}

const cuando = (f) => new Date(f).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' })
const disp = (ua = '') => {
  const so = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'Otro'
  const nav = /Edg\//.test(ua) ? 'Edge' : /Firefox/.test(ua) ? 'Firefox' : /Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : ''
  return nav ? `${so}, ${nav}` : so
}
async function llamar(accion, datos) {
  const { data, error } = await supabase.functions.invoke('admin-usuarios', { body: { accion, ...datos } })
  if (error) {
    if (error.context?.status === 401) {
      await supabase.auth.signOut({ scope: 'local' })
      throw new Error('Tu sesión expiró. Vuelve a entrar con tu correo y contraseña.')
    }
    let m = ''
    try { const j = await error.context.json(); m = j.error || '' } catch { /* sin detalle */ }
    throw new Error(mensajeError(m || error))
  }
  return data
}
const describir = (a) => {
  const d = a.despues || {}, p = a.antes || {}
  if (a.operacion === 'CAMBIO_CLAVE') return `Cambió la contraseña de ${d.email}`
  if (a.operacion === 'RESTABLECER_VERIFICACION') return `Pidió verificación de nuevo a ${d.email}`
  if (a.operacion === 'ELIMINAR_USUARIO') return `Eliminó al usuario ${p.nombre || p.email} (${p.email})`
  if (a.operacion === 'ELIMINAR_RIFA') return `Eliminó la rifa ${p.nombre} (${plural(d.boletas_vendidas, 'boleta vendida', 'boletas vendidas')}, ${money(d.recaudado)} recaudados)`
  if (a.tabla === 'pagos') return a.operacion === 'INSERT' ? `Registró el pago ${d.numero_pago} por ${money(d.valor)} (${d.metodo})` : d.anulado && !p.anulado ? 'Anuló un pago' : 'Modificó un pago'
  if (a.tabla === 'boletas') return d.estado !== p.estado ? `Boleta ${pad(d.numero)}: pasó de ${ESTADO[p.estado]} a ${ESTADO[d.estado]}` : `Actualizó los datos de la boleta ${pad(d.numero)}`
  if (a.tabla === 'rifas') return a.operacion === 'INSERT' ? `Creó la rifa ${d.nombre}` : `Modificó la rifa ${d.nombre}`
  if (a.tabla === 'perfiles') {
    if (a.operacion === 'INSERT') return `Se creó el usuario ${d.email}`
    if (d.activo !== p.activo) return `${d.activo ? 'Activó' : 'Desactivó'} al usuario ${d.email}`
    if (d.rol !== p.rol) return `Cambió el rol de ${d.email} a ${d.rol === 'admin' ? 'administrador' : 'vendedor'}`
    return `Actualizó al usuario ${d.email}`
  }
  if (a.tabla === 'notas_rifa') return a.operacion === 'INSERT' ? 'Agregó una nota a una rifa' : 'Eliminó una nota de una rifa'
  if (a.tabla === 'configuracion') return 'Cambió el correo de avisos'
  return a.operacion + ' en ' + a.tabla
}

function ClaveUsuario({ u, cerrar, listo }) {
  const idAyuda = useId()
  const [panel, idTitulo] = useModal(cerrar)
  const [clave, setClave] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const generar = () => {
    const L = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
    const r = new Uint32Array(10)
    crypto.getRandomValues(r)
    setClave(Array.from(r, (n) => L[n % L.length]).join(''))
  }
  async function guardar(e) {
    e.preventDefault(); setBusy(true); setErr('')
    try { await llamar('cambiar_password', { userId: u.id, password: clave }); listo() } catch (x) { setErr(x.message); setBusy(false) }
  }
  return (
    <div className="velo" onClick={cerrar}>
      <form className="hoja" ref={panel} role="dialog" aria-modal="true" aria-labelledby={idTitulo} onClick={(e) => e.stopPropagation()} onSubmit={guardar}>
        <h2 id={idTitulo}>Nueva contraseña</h2>
        <p className="nota">Para <b>{u.nombre || u.email}</b>. Si está dentro del sistema, su sesión se cierra y tendrá que entrar con la contraseña nueva. Díselo en persona o por un medio seguro. Después podrá cambiarla en «Mi cuenta».</p>
        <div className="campo">
          <label>Contraseña nueva<input type="text" minLength={8} value={clave} onChange={(e) => setClave(e.target.value)} required autoComplete="off" autoFocus aria-describedby={idAyuda} /></label>
          <p id={idAyuda} className="ayuda">Mínimo 8 caracteres.</p>
        </div>
        <button type="button" className="btn sec peq2" onClick={generar}>Generar una contraseña</button>
        {err && <p className="error" role="alert">{err}</p>}
        <div className="acciones"><button type="button" className="btn sec" onClick={cerrar}>Cancelar</button><button className="btn" disabled={busy}>{busy ? 'Guardando…' : 'Guardar contraseña'}</button></div>
      </form>
    </div>
  )
}

const ROL = { vendedor: 'Vendedor', admin: 'Administrador' }
const EFECTO_ROL = {
  admin: 'Podrá ver la caja, administrar usuarios y eliminar rifas.',
  vendedor: 'Ya no podrá ver la caja ni administrar usuarios.',
}

function Usuarios({ yo }) {
  const idClave = useId()
  const vacio = { nombre: '', email: '', password: '', rol: 'vendedor' }
  const [lista, setLista] = useState(null)
  const [f, setF] = useState(vacio)
  const [aviso, setAviso] = useState(null)
  const [busy, setBusy] = useState(false)
  const [claveDe, setClaveDe] = useState(null)
  const [dialogo, confirmar] = useConfirmar()
  const cargar = () => supabase.from('perfiles').select('*').order('creado_en').then(({ data }) => setLista(data || []))
  useEffect(() => { cargar() }, [])
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const nombre = (u) => u.nombre || u.email
  // Ejecuta la acción, recarga la lista y deja un aviso de éxito o de error
  async function accion(fn, exito, que) {
    setAviso(null)
    try { await fn(); await cargar(); setAviso({ tipo: 'ok', texto: exito }); return true } catch (e) { setAviso({ tipo: 'error', texto: mensajeError(e, que) }); return false }
  }
  const actualizar = (u, cambio) => async () => {
    const { error } = await supabase.from('perfiles').update(cambio).eq('id', u.id)
    if (error) throw error
  }

  async function cambiarRol(u, rol) {
    if (rol === u.rol) return
    // Si se cancela, el select vuelve solo al valor guardado (es un campo controlado por u.rol)
    if (!(await confirmar({ titulo: `¿Cambiar el rol de ${nombre(u)} a ${ROL[rol]}?`, texto: EFECTO_ROL[rol], boton: 'Cambiar rol' }))) return
    accion(actualizar(u, { rol }), 'Rol actualizado', 'No se pudo cambiar el rol.')
  }
  async function alternarActivo(u) {
    if (u.activo && !(await confirmar({ titulo: `¿Desactivar a ${nombre(u)}?`, texto: 'No podrá iniciar sesión hasta que lo reactives.', boton: 'Desactivar' }))) return
    accion(actualizar(u, { activo: !u.activo }), u.activo ? 'Usuario desactivado' : 'Usuario activado', u.activo ? 'No se pudo desactivar al usuario.' : 'No se pudo activar al usuario.')
  }
  async function restablecer(u) {
    if (!(await confirmar({ titulo: `¿Pedir verificación de nuevo a ${nombre(u)}?`, texto: AYUDA_VERIFICACION, boton: 'Pedir verificación' }))) return
    accion(() => llamar('restablecer_verificacion', { userId: u.id }), 'Verificación pedida de nuevo', 'No se pudo pedir la verificación de nuevo.')
  }
  async function eliminar(u) {
    if (!(await confirmar({ titulo: `¿Eliminar a ${nombre(u)}?`, texto: 'Perderá el acceso y esto no se puede deshacer.', boton: 'Eliminar', peligro: true }))) return
    accion(() => llamar('eliminar', { userId: u.id }), 'Usuario eliminado', 'No se pudo eliminar al usuario.')
  }
  async function crear(e) {
    e.preventDefault(); setBusy(true)
    const ok = await accion(() => llamar('crear', f), 'Usuario creado. Ya puede entrar y configurar su código de verificación.', 'No se pudo crear el usuario.')
    if (ok) setF(vacio)
    setBusy(false)
  }

  return (
    <div className="bloque">
      {lista === null && <p className="nota">Cargando…</p>}
      {lista?.map((u) => {
        const propia = u.id === yo.id
        const idPropia = `ayuda-propia-${u.id}`
        const idVerif = `ayuda-verif-${u.id}`
        return (
          <div className={'usuario' + (propia ? ' propia' : '')} key={u.id}>
            <div><b>{u.nombre || NOMBRE_PENDIENTE}{propia && <span className="nota"> (tú)</span>}</b><span className="nota">{u.email}</span></div>
            <select value={u.rol} disabled={propia} aria-label={`Rol de ${nombre(u)}`} aria-describedby={propia ? idPropia : undefined} onChange={(e) => cambiarRol(u, e.target.value)}>
              <option value="vendedor">{ROL.vendedor}</option><option value="admin">{ROL.admin}</option>
            </select>
            <span className={'sello ' + (u.activo ? 'activo' : 'inactivo')}>{u.activo ? 'Activo' : 'Inactivo'}</span>
            <div className="acciones">
              <button className="btn sec peq2" disabled={propia} aria-describedby={propia ? idPropia : undefined} onClick={() => alternarActivo(u)}>{u.activo ? 'Desactivar' : 'Activar'}</button>
              <button className="btn sec peq2" onClick={() => restablecer(u)} title={AYUDA_VERIFICACION} aria-describedby={idVerif}>Pedir verificación de nuevo</button>
              <span id={idVerif} className="sr-only">{AYUDA_VERIFICACION}</span>
              <button className="btn sec peq2" onClick={() => setClaveDe(u)}>Cambiar contraseña</button>
              <button className="btn peligro peq2" disabled={propia} aria-describedby={propia ? idPropia : undefined} onClick={() => eliminar(u)}>Eliminar usuario</button>
            </div>
            {propia && <p id={idPropia} className="ayuda">No puedes modificar tu propia cuenta desde aquí.</p>}
          </div>
        )
      })}
      <form className="hoja plana" onSubmit={crear}>
        <h3>Crear usuario</h3>
        <div className="dos">
          <label>Nombre<input value={f.nombre} onChange={set('nombre')} required /></label>
          <label>Correo<input type="email" value={f.email} onChange={set('email')} required /></label>
        </div>
        <div className="dos">
          <div className="campo">
            <label>Contraseña<input type="text" minLength={8} value={f.password} onChange={set('password')} required autoComplete="off" aria-describedby={idClave} /></label>
            <p id={idClave} className="ayuda">Mínimo 8 caracteres.</p>
          </div>
          <label>Rol<select value={f.rol} onChange={set('rol')}><option value="vendedor">{ROL.vendedor}</option><option value="admin">{ROL.admin}</option></select></label>
        </div>
        <button className="btn" disabled={busy}>{busy ? 'Creando…' : 'Crear usuario'}</button>
      </form>
      {claveDe && <ClaveUsuario u={claveDe} cerrar={() => setClaveDe(null)} listo={() => { setAviso({ tipo: 'ok', texto: `Contraseña de ${nombre(claveDe)} actualizada` }); setClaveDe(null) }} />}
      {dialogo}
      <Aviso aviso={aviso} cerrar={() => setAviso(null)} />
    </div>
  )
}

function Ingresos() {
  const [filas, setFilas] = useState(null)
  const [correo, setCorreo] = useState('')
  const [msg, setMsg] = useState('')
  const [aviso, setAviso] = useState(null)
  const [probando, setProbando] = useState(false)
  async function probar() {
    setProbando(true); setAviso(null)
    const { data, error } = await supabase.functions.invoke('avisar-ingreso', { body: { prueba: true } })
    setProbando(false)
    if (error) setAviso({ ok: false, t: 'No se pudo enviar el correo de prueba. Revisa que el correo esté bien escrito e inténtalo de nuevo.' })
    else if (data?.enviado) setAviso({ ok: true, t: `Correo de prueba enviado a ${data.a}. Revisa la bandeja de entrada y también el spam.` })
    else setAviso({ ok: false, t: 'No se pudo enviar el correo de prueba' + (data?.motivo ? ` (${data.motivo})` : '') + '. Revisa el correo de avisos e inténtalo de nuevo.' })
  }
  useEffect(() => {
    supabase.from('bitacora_ingresos').select('*').order('fecha', { ascending: false }).limit(100).then(({ data }) => setFilas(data || []))
    supabase.from('configuracion').select('valor').eq('clave', 'correo_avisos').single().then(({ data }) => setCorreo(data?.valor || ''))
  }, [])
  async function guardar(e) {
    e.preventDefault()
    const { error } = await supabase.from('configuracion').update({ valor: correo.trim() }).eq('clave', 'correo_avisos')
    setMsg(error ? '' : 'Correo de avisos actualizado.'); setAviso(error ? { ok: false, t: mensajeError(error, 'No se pudo guardar el correo de avisos.') } : null)
  }
  return (
    <div className="bloque">
      <form className="hoja plana" onSubmit={guardar}>
        <h3>Correo que recibe los avisos de ingreso</h3>
        <label>Correo<input type="email" value={correo} onChange={(e) => setCorreo(e.target.value)} required /></label>
        {msg && <p className="ok" role="status">{msg}</p>}
        <div className="acciones atajos">
          <button className="btn sec">Guardar correo</button>
          <button type="button" className="btn sec" onClick={probar} disabled={probando}>{probando ? 'Enviando…' : 'Enviar correo de prueba'}</button>
        </div>
        {aviso && <p className={aviso.ok ? 'ok' : 'error'} role={aviso.ok ? 'status' : 'alert'}>{aviso.t}</p>}
      </form>
      <h3>Últimos ingresos</h3>
      {filas === null && <p className="nota">Cargando…</p>}
      {filas?.length === 0 && <p className="vacio">Aún no hay ingresos registrados.</p>}
      {filas?.map((r) => (
        <div className="fila" key={r.id}>
          <span>{cuando(r.fecha)}</span><b>{r.email}</b><span className="nota">{disp(r.dispositivo)}</span>
          <span className="nota">{r.notificado ? 'Aviso enviado' : 'Sin aviso'}</span>
        </div>
      ))}
    </div>
  )
}

function Cambios() {
  const [filas, setFilas] = useState(null)
  const [nombres, setNombres] = useState({})
  const [eliminados, setEliminados] = useState({})
  useEffect(() => {
    supabase.from('perfiles').select('id,nombre,email').then(({ data }) => setNombres(Object.fromEntries((data || []).map((p) => [p.id, p.nombre || p.email]))))
    supabase.from('auditoria').select('registro_id,antes').eq('operacion', 'ELIMINAR_USUARIO').limit(200).then(({ data }) =>
      setEliminados(Object.fromEntries((data || []).map((r) => [r.registro_id, (r.antes?.nombre || r.antes?.email || 'Usuario') + ' (eliminado)']))))
    supabase.from('auditoria').select('*').order('fecha', { ascending: false }).limit(100).then(({ data }) => setFilas(data || []))
  }, [])
  return (
    <div className="bloque">
      <p className="nota">Cada cambio queda guardado con quién lo hizo y cuándo. Aquí se ven los últimos 100.</p>
      {filas === null && <p className="nota">Cargando…</p>}
      {filas?.length === 0 && <p className="vacio">Aún no hay cambios registrados.</p>}
      {filas?.map((a) => (
        <div className="fila" key={a.id}>
          <span>{cuando(a.fecha)}</span><b>{nombres[a.usuario_id] || eliminados[a.usuario_id] || (a.usuario_id ? 'Usuario eliminado' : 'Sistema')}</b><span className="ancha">{describir(a)}</span>
        </div>
      ))}
    </div>
  )
}

function Admin({ perfil }) {
  const [tab, setTab] = useState('usuarios')
  const tabs = [['usuarios', 'Usuarios'], ['ingresos', 'Ingresos'], ['cambios', 'Historial de cambios']]
  return (
    <main className="pagina">
      <h1>Administración</h1>
      <div className="tabs">{tabs.map(([k, n]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{n}</button>)}</div>
      {tab === 'usuarios' && <Usuarios yo={perfil} />}
      {tab === 'ingresos' && <Ingresos />}
      {tab === 'cambios' && <Cambios />}
    </main>
  )
}

function Caja() {
  const [filas, setFilas] = useState(null)
  const [pagos, setPagos] = useState(null)
  const [nombres, setNombres] = useState({})
  const [exportando, setExportando] = useState(false)
  useEffect(() => {
    supabase.from('caja_rifas').select('*').order('nombre').then(({ data }) => setFilas(data || []))
    supabase.from('perfiles').select('id,nombre,email').then(({ data }) => setNombres(Object.fromEntries((data || []).map((p) => [p.id, p.nombre || p.email]))))
    supabase.from('pagos').select('id,fecha,numero_pago,valor,metodo,anulado,registrado_por,boletas(numero,nombre,apellido,rifas(nombre))')
      .order('fecha', { ascending: false }).limit(50).then(({ data }) => setPagos(data || []))
  }, [])
  const [errExp, setErrExp] = useState('')
  const suma = (k) => (filas || []).reduce((s, f) => s + Number(f[k] || 0), 0)
  async function exportar() {
    setExportando(true); setErrExp('')
    try { await exportarCaja() } catch (e) { setErrExp(mensajeError(e, 'No se pudo exportar el archivo de Excel.')) }
    setExportando(false)
  }
  return (
    <main className="pagina">
      <div className="titulo">
        <h1>Caja</h1>
        <button className="btn sec" onClick={exportar} disabled={exportando || !filas}>{exportando ? 'Preparando…' : 'Exportar caja a Excel'}</button>
      </div>
      {errExp && <p className="error" role="alert">{errExp}</p>}
      {filas === null && <p className="nota">Cargando…</p>}
      {filas && (
        <>
          <h3 className="con-ico"><Icono tipo="monedas" tam={22} /> Total de todas las rifas</h3>
          <div className="caja">
            <Dato tipo="monedas" valor={money(suma('recaudado'))} etiqueta="Recaudado" />
            <Dato tipo="billete" valor={money(suma('efectivo'))} etiqueta="En efectivo" />
            <Dato tipo="transferencia" valor={money(suma('transferencia'))} etiqueta="Por transferencia" />
            <Dato tipo="reloj" valor={money(suma('por_cobrar'))} etiqueta="Por cobrar" />
          </div>
          {filas.length === 0 && <p className="vacio">Aún no hay rifas.</p>}
          {filas.map((f) => (
            <section className="bloque-rifa" key={f.rifa_id}>
              <h3 className="con-ico"><Icono tipo="boleto" tam={22} /> {f.nombre}</h3>
              <span className="nota">{fmt(f.vendidas)} de {fmt(f.total_boletas)} {palabra(f.vendidas, 'boleta vendida', 'boletas vendidas')} · {plural(f.canceladas, 'pagada', 'pagadas')}</span>
              <div className="caja">
                <Dato tipo="monedas" valor={money(f.recaudado)} etiqueta="Recaudado" />
                <Dato tipo="billete" valor={money(f.efectivo)} etiqueta="En efectivo" />
                <Dato tipo="transferencia" valor={money(f.transferencia)} etiqueta="Por transferencia" />
                <Dato tipo="reloj" valor={money(f.por_cobrar)} etiqueta="Por cobrar" />
              </div>
            </section>
          ))}
        </>
      )}
      <h3 className="sep">Últimos pagos</h3>
      {pagos === null && <p className="nota">Cargando…</p>}
      {pagos?.length === 0 && <p className="vacio">Aún no hay pagos registrados.</p>}
      <div className="bloque">
        {pagos?.map((p) => (
          <div className="fila pago" key={p.id}>
            <span>{cuando(p.fecha)}</span>
            <b>{p.boletas?.rifas?.nombre}, boleta {pad(p.boletas?.numero ?? 0)}</b>
            <span>{[p.boletas?.nombre, p.boletas?.apellido].filter(Boolean).join(' ')}</span>
            <span className="metodo"><Icono tipo={p.metodo === 'efectivo' ? 'billete' : 'transferencia'} tam={17} />{money(p.valor)}, {p.metodo === 'efectivo' ? 'efectivo' : 'transferencia'}{p.anulado ? ' (anulado)' : ''}</span>
            <span className="nota">Registró {nombres[p.registrado_por] || 'sin dato'}</span>
          </div>
        ))}
      </div>
    </main>
  )
}

function MiCuenta({ perfil }) {
  const idAyuda = useId()
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [ver, setVer] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  async function guardar(e) {
    e.preventDefault(); setErr(''); setMsg('')
    if (a.length < 8) { setErr('La contraseña es muy corta. Usa al menos 8 caracteres.'); return }
    if (a !== b) { setErr('Las contraseñas no coinciden. Escribe la misma en los dos campos.'); return }
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password: a })
    setBusy(false)
    if (error) {
      setErr(/same|different/i.test(error.message) ? 'La contraseña nueva es igual a la actual. Elige una distinta.'
        : /reauth|recent/i.test(error.message) ? 'Por seguridad necesitas entrar de nuevo. Pulsa Salir, vuelve a entrar e inténtalo otra vez.'
        : mensajeError(error, 'No se pudo cambiar la contraseña.'))
      return
    }
    setA(''); setB(''); setMsg('Contraseña actualizada. La usarás la próxima vez que entres.')
  }
  return (
    <main className="pagina">
      <h1>Mi cuenta</h1>
      <p className="nota">{perfil.nombre || NOMBRE_PENDIENTE}, {perfil.email}. Rol: {perfil.rol === 'admin' ? 'administrador' : 'vendedor'}.</p>
      <form className="hoja plana angosta" onSubmit={guardar}>
        <h3>Cambiar mi contraseña</h3>
        <div className="campo">
          <label>Contraseña nueva<input type={ver ? 'text' : 'password'} value={a} onChange={(e) => setA(e.target.value)} required minLength={8} autoComplete="new-password" aria-describedby={idAyuda} /></label>
          <p id={idAyuda} className="ayuda">Mínimo 8 caracteres.</p>
        </div>
        <label>Repite la contraseña nueva<input type={ver ? 'text' : 'password'} value={b} onChange={(e) => setB(e.target.value)} required autoComplete="new-password" /></label>
        <button type="button" className="enlace dorado" onClick={() => setVer(!ver)} aria-pressed={ver}>{ver ? 'Ocultar contraseñas' : 'Mostrar contraseñas'}</button>
        {err && <p className="error" role="alert">{err}</p>}
        {msg && <p className="ok" role="status">{msg}</p>}
        <button className="btn" disabled={busy}>{busy ? 'Guardando…' : 'Guardar contraseña'}</button>
      </form>
    </main>
  )
}

function Mfa({ modo, onListo }) {
  const [factor, setFactor] = useState(null)
  const [qr, setQr] = useState('')
  const [secreto, setSecreto] = useState('')
  const [codigo, setCodigo] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    ;(async () => {
      const { data: l } = await supabase.auth.mfa.listFactors()
      if (modo === 'verificar') { setFactor(l?.totp?.[0]?.id); return }
      for (const f of l?.all || []) if (f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id })
      const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Celular ' + Date.now() })
      if (error) { setErr(mensajeError(error, 'No se pudo preparar la verificación. Recarga la página e inténtalo de nuevo.')); return }
      setFactor(data.id); setQr(data.totp.qr_code); setSecreto(data.totp.secret)
    })()
  }, [modo])

  async function confirmar(e) {
    e.preventDefault(); setBusy(true); setErr('')
    const { data: ch, error: e1 } = await supabase.auth.mfa.challenge({ factorId: factor })
    const { error: e2 } = e1 ? { error: e1 } : await supabase.auth.mfa.verify({ factorId: factor, challengeId: ch.id, code: codigo.trim() })
    if (e2) { setErr('El código no es correcto. Usa el que muestra la app en este momento.'); setBusy(false); return }
    await supabase.rpc('registrar_ingreso', { p_dispositivo: navigator.userAgent })
    supabase.functions.invoke('avisar-ingreso').catch(() => {})
    setBusy(false); onListo()
  }

  return (
    <div className="login">
      <form className="login-card" onSubmit={confirmar}>
        <Marca />
        <h1>{modo === 'activar' ? 'Protege tu cuenta' : 'Verifica que eres tú'}</h1>
        {modo === 'activar' ? (
          <>
            <p className="nota">1. Instala <b>Google Authenticator</b> o <b>Microsoft Authenticator</b> en tu celular.<br />2. Escanea este código desde la app. Si estás viendo esta pantalla en ese mismo celular, no puedes escanearlo: usa la clave de abajo (en la app elige «Ingresar clave de configuración»).<br />3. Escribe aquí el número de 6 dígitos que te muestre.</p>
            {qr && <img src={qr} alt="Código QR para la app de verificación" className="qr" />}
            {secreto && <p className="nota" style={{ wordBreak: 'break-all' }}>¿No puedes escanear? Escribe esta clave en la app: <b>{secreto}</b></p>}
          </>
        ) : (
          <p className="nota">Abre la app de verificación en tu celular y escribe el número de 6 dígitos de este sistema.</p>
        )}
        <label>Código de 6 dígitos<input inputMode="numeric" maxLength={6} pattern="[0-9]{6}" value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))} required autoFocus autoComplete="one-time-code" /></label>
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn" disabled={busy || !factor}>{busy ? 'Verificando…' : 'Confirmar'}</button>
        <button type="button" className="btn sec" onClick={() => supabase.auth.signOut({ scope: 'local' })}>Salir</button>
      </form>
    </div>
  )
}

function BotonTema({ tema, alternar, flotante }) {
  const etiqueta = tema === 'oscuro' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'
  return (
    <button type="button" className={'btn-tema' + (flotante ? ' flotante' : '')} onClick={alternar} aria-label={etiqueta} title={etiqueta}>
      <span className="ico-tema" aria-hidden="true">{tema === 'oscuro' ? '\u2600\uFE0E' : '\u263E\uFE0E'}</span>
    </button>
  )
}

export default function App() {
  const [tema, setTema] = useState(() => {
    try { return localStorage.getItem('tema') === 'oscuro' ? 'oscuro' : 'claro' } catch { return 'claro' }
  })
  useEffect(() => {
    document.documentElement.dataset.tema = tema
    try { localStorage.setItem('tema', tema) } catch { /* sin almacenamiento */ }
  }, [tema])
  const alternar = () => setTema(tema === 'oscuro' ? 'claro' : 'oscuro')
  const botonFlotante = <BotonTema tema={tema} alternar={alternar} flotante />
  const [session, setSession] = useState(undefined)
  const [perfil, setPerfil] = useState(null)
  const [rifa, setRifa] = useState(null)
  const [vista, setVista] = useState('rifas')
  const [nivel, setNivel] = useState(null)
  const revisarNivel = async () => {
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
    setNivel(data.currentLevel === 'aal2' ? 'ok' : data.nextLevel === 'aal2' ? 'verificar' : 'activar')
  }
  useEffect(() => { if (session) revisarNivel(); else setNivel(null) }, [session?.user?.id])

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])
  useEffect(() => {
    if (!session) { setPerfil(null); return }
    supabase.from('perfiles').select('*').eq('id', session.user.id).single().then(({ data }) => setPerfil(data))
  }, [session])

  if (session === undefined) return null
  if (!session) return <><Login />{botonFlotante}</>
  if (!perfil) return null
  if (!perfil.activo) return <><div className="login"><div className="login-card"><Marca /><p className="error" role="alert">Tu usuario aún no está activado. Pídele al administrador que lo active.</p><button className="btn" onClick={() => supabase.auth.signOut({ scope: 'local' })}>Salir</button></div></div>{botonFlotante}</>

  if (!nivel) return null
  if (nivel !== 'ok') return <><Mfa modo={nivel} onListo={revisarNivel} />{botonFlotante}</>

  return (
    <>
      <div className="marca-agua" aria-hidden="true" style={{ backgroundImage: `url(${BRAND}marca-agua.webp)` }} />
      <header className="cab">
        <Marca claro />
        <nav className="menu" aria-label="Principal">
          <button className={vista === 'rifas' ? 'on' : ''} aria-current={vista === 'rifas' ? 'page' : undefined} onClick={() => { setVista('rifas'); setRifa(null) }}>Rifas</button>
          {perfil.rol === 'admin' && <button className={vista === 'caja' ? 'on' : ''} aria-current={vista === 'caja' ? 'page' : undefined} onClick={() => setVista('caja')}>Caja</button>}
          {perfil.rol === 'admin' && <button className={vista === 'admin' ? 'on' : ''} aria-current={vista === 'admin' ? 'page' : undefined} onClick={() => setVista('admin')}>Administración</button>}
          <button className={vista === 'cuenta' ? 'on' : ''} aria-current={vista === 'cuenta' ? 'page' : undefined} onClick={() => setVista('cuenta')}>Mi cuenta</button>
        </nav>
        <div className="cab-u">
          <span className="cab-quien" title={perfil.email}>
            <span className="avatar" aria-hidden="true">{iniciales(perfil)}</span>
            {perfil.nombre && <span className="cab-nombre">{perfil.nombre}</span>}
            <span className="sr-only">Sesión de {perfil.nombre || perfil.email}</span>
          </span><BotonTema tema={tema} alternar={alternar} /><button className="btn sec peq" onClick={() => supabase.auth.signOut({ scope: 'local' })}>Salir</button></div>
      </header>
      {vista === 'cuenta' ? <MiCuenta perfil={perfil} /> : vista === 'admin' ? <Admin perfil={perfil} /> : vista === 'caja' ? <Caja /> : rifa ? <Rifa id={rifa} perfil={perfil} volver={() => setRifa(null)} /> : <Rifas perfil={perfil} abrir={setRifa} />}
    </>
  )
}
