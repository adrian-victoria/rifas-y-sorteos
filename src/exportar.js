import { supabase } from './supabase'

const PESO = '"$"#,##0'
const ESTADO = { libre: 'Libre', reservada: 'Reservada', con_abono: 'Con abono', cancelada: 'Cancelada', anulada: 'Anulada' }
const pad = (n) => String(n).padStart(3, '0')
const hoy = () => new Date().toISOString().slice(0, 10)
const limpio = (t) => String(t).replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 60)
const metodo = (m) => (m === 'efectivo' ? 'Efectivo' : 'Transferencia')

// Supabase entrega máximo 1000 filas por consulta: se pide por páginas
async function paginar(armar) {
  const todas = []
  for (let i = 0; ; i += 1000) {
    const { data, error } = await armar().range(i, i + 999)
    if (error) throw error
    todas.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return todas
}

function hoja(XLSX, filas, anchos, columnasPeso, filtro = true) {
  const ws = XLSX.utils.aoa_to_sheet(filas)
  ws['!cols'] = anchos.map((wch) => ({ wch }))
  const rango = XLSX.utils.decode_range(ws['!ref'])
  for (let r = 1; r <= rango.e.r; r++) {
    for (const c of columnasPeso) {
      const celda = ws[XLSX.utils.encode_cell({ r, c })]
      if (celda && typeof celda.v === 'number') celda.z = PESO
    }
  }
  if (filtro) ws['!autofilter'] = { ref: ws['!ref'] }
  return ws
}

export async function exportarRifa(rifaId) {
  const XLSX = await import('xlsx')
  const { data: rifa, error } = await supabase.from('rifas').select('*').eq('id', rifaId).single()
  if (error) throw error
  const boletas = await paginar(() => supabase.from('boletas').select('*').eq('rifa_id', rifaId).order('numero'))
  const pagos = await paginar(() =>
    supabase.from('pagos').select('id,boleta_id,numero_pago,valor,metodo,boletas!inner(rifa_id)')
      .eq('boletas.rifa_id', rifaId).eq('anulado', false).order('id'))

  const porBoleta = {}
  for (const p of pagos) (porBoleta[p.boleta_id] ||= {})[p.numero_pago] = p

  let vendidas = 0, canceladas = 0, valorVendido = 0, recaudado = 0, efectivo = 0, transferencia = 0
  const filas = [['N.º', 'Nombre', 'Apellido', 'Cédula', 'Celular', 'Valor boleta', 'Pago 1', 'Método pago 1', 'Pago 2', 'Método pago 2', 'Pago 3', 'Método pago 3', 'Total pagado', 'Falta', 'Cancelado', 'Estado']]
  for (const b of boletas) {
    const p1 = porBoleta[b.id]?.[1], p2 = porBoleta[b.id]?.[2], p3 = porBoleta[b.id]?.[3]
    const pagado = (p1 ? Number(p1.valor) : 0) + (p2 ? Number(p2.valor) : 0) + (p3 ? Number(p3.valor) : 0)
    const activa = b.estado !== 'libre' && b.estado !== 'anulada'
    if (activa) { vendidas++; valorVendido += Number(b.precio) }
    if (b.estado === 'cancelada') canceladas++
    if (b.estado !== 'anulada') {
      recaudado += pagado
      for (const p of [p1, p2, p3]) if (p) { if (p.metodo === 'efectivo') efectivo += Number(p.valor); else transferencia += Number(p.valor) }
    }
    filas.push([
      pad(b.numero), b.nombre || '', b.apellido || '', b.cedula || '', b.celular || '', Number(b.precio),
      p1 ? Number(p1.valor) : '', p1 ? metodo(p1.metodo) : '', p2 ? Number(p2.valor) : '', p2 ? metodo(p2.metodo) : '', p3 ? Number(p3.valor) : '', p3 ? metodo(p3.metodo) : '',
      pagado, activa ? Number(b.precio) - pagado : '', b.estado === 'cancelada' ? 'Sí' : 'No', ESTADO[b.estado],
    ])
  }

  const resumen = [
    ['Rifa', rifa.nombre], ['Premio', rifa.premio || ''], ['Lotería', rifa.loteria || ''], ['Fecha del sorteo', rifa.fecha_sorteo || ''],
    ['Valor de la boleta', Number(rifa.precio_boleta)], ['Cantidad de boletas', rifa.total_boletas],
    ['Boletas vendidas', vendidas], ['Boletas canceladas (pagadas completas)', canceladas],
    ['Total recaudado', recaudado], ['En efectivo', efectivo], ['Por transferencia', transferencia],
    ['Por cobrar', valorVendido - recaudado], ['Generado el', new Date().toLocaleString('es-CO')],
  ]
  const wr = XLSX.utils.aoa_to_sheet(resumen)
  wr['!cols'] = [{ wch: 38 }, { wch: 28 }]
  for (const r of [4, 8, 9, 10, 11]) wr[XLSX.utils.encode_cell({ r, c: 1 })].z = PESO

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, wr, 'Resumen')
  XLSX.utils.book_append_sheet(wb, hoja(XLSX, filas, [7, 16, 16, 14, 14, 14, 12, 15, 12, 15, 12, 15, 14, 12, 11, 12], [5, 6, 8, 10, 12, 13]), 'Boletas')
  XLSX.writeFile(wb, `Rifa ${limpio(rifa.nombre)} ${hoy()}.xlsx`)
}

export async function exportarCaja() {
  const XLSX = await import('xlsx')
  const { data: cajas, error } = await supabase.from('caja_rifas').select('*').order('nombre')
  if (error) throw error
  const { data: perf } = await supabase.from('perfiles').select('id,nombre,email')
  const nombres = Object.fromEntries((perf || []).map((p) => [p.id, p.nombre || p.email]))
  const pagos = await paginar(() =>
    supabase.from('pagos').select('id,fecha,numero_pago,valor,metodo,anulado,registrado_por,boletas(numero,nombre,apellido,rifas(nombre))').order('fecha').order('id'))

  const suma = (k) => cajas.reduce((s, f) => s + Number(f[k] || 0), 0)
  const resumen = [['Rifa', 'Boletas vendidas', 'Boletas canceladas', 'Valor vendido', 'Recaudado', 'Efectivo', 'Transferencia', 'Por cobrar']]
  for (const f of cajas) resumen.push([f.nombre, Number(f.vendidas), Number(f.canceladas), Number(f.valor_vendido), Number(f.recaudado), Number(f.efectivo), Number(f.transferencia), Number(f.por_cobrar)])
  resumen.push(['TOTAL', suma('vendidas'), suma('canceladas'), suma('valor_vendido'), suma('recaudado'), suma('efectivo'), suma('transferencia'), suma('por_cobrar')])

  const lista = [['Fecha', 'Rifa', 'N.º boleta', 'Comprador', 'Pago', 'Valor', 'Método', 'Registrado por', 'Anulado']]
  for (const p of pagos) {
    lista.push([
      new Date(p.fecha).toLocaleString('es-CO'), p.boletas?.rifas?.nombre || '', pad(p.boletas?.numero ?? 0),
      [p.boletas?.nombre, p.boletas?.apellido].filter(Boolean).join(' '), `Pago ${p.numero_pago}`,
      Number(p.valor), metodo(p.metodo), nombres[p.registrado_por] || '', p.anulado ? 'Sí' : 'No',
    ])
  }
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, hoja(XLSX, resumen, [30, 16, 18, 16, 16, 16, 16, 16], [3, 4, 5, 6, 7], false), 'Resumen por rifa')
  XLSX.utils.book_append_sheet(wb, hoja(XLSX, lista, [20, 28, 11, 26, 10, 14, 15, 24, 9], [5]), 'Pagos')
  XLSX.writeFile(wb, `Caja JF Sorteos ${hoy()}.xlsx`)
}
