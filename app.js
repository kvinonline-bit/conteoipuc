// ==========================================
// CONFIGURACIÓN GLOBAL
// ==========================================
const API_URL = "https://script.google.com/macros/s/AKfycbxJr7oN2zDsUf3M7GHT9OEpJSxXuGMotOkZEARNpPJ5RuiIrL4npr_izRSqzBlefLFX/exec";
const SERVICIOS_BASE = ['Dominical', 'Culto de Oración', 'Culto de Jóvenes'];

let pinActual = "";
let verificandoPin = false;
let procesandoCola = false;

let state = {
    usuarioActivo: JSON.parse(localStorage.getItem('iglesia_usuario_activo')) || null,
    tiposServicio: JSON.parse(localStorage.getItem('iglesia_tipos_servicio')) || [...SERVICIOS_BASE],
    registros: JSON.parse(localStorage.getItem('iglesia_registros_asistencia')) || [],
    colaSync: JSON.parse(localStorage.getItem('iglesia_cola_sync')) || []
};

SERVICIOS_BASE.forEach(fijo => {
    if (!state.tiposServicio.includes(fijo)) {
        state.tiposServicio.unshift(fijo);
    }
});

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
}

window.addEventListener('online', () => {
    actualizarIndicadorSync();
    if (state.usuarioActivo) {
        sincronizarDesdeNube();
    }
});

window.addEventListener('offline', () => {
    actualizarIndicadorSync();
});

// ==========================================
// INICIALIZACIÓN
// ==========================================
window.onload = function () {
    actualizarSelectServicios();
    actualizarIndicadorSync();

    const d = new Date();
    const hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    document.getElementById('asistencia-fecha').value = hoy;

    if (state.usuarioActivo && state.usuarioActivo.nombre) {
        mostrarApp();
        sincronizarDesdeNube();
    } else {
        document.getElementById('login-screen').classList.remove('hidden');
    }

    alCambiarFecha(false);
    renderHistorial();
    actualizarEstadisticas();
};

// ==========================================
// CONTROL DE PERMISOS POR ROL
// ==========================================
function esAdmin() {
    return Boolean(
        state.usuarioActivo &&
        String(state.usuarioActivo.rol || '').trim().toLowerCase() === 'admin'
    );
}

function aplicarPermisosUI() {
    const admin = esAdmin();
    document.querySelectorAll('.solo-admin').forEach(el => {
        el.classList.toggle('hidden', !admin);
    });
}

// ==========================================
// CONEXIÓN Y COLA DE SINCRONIZACIÓN OFFLINE
// ==========================================
async function llamarAPI(payload) {
    if (!API_URL || API_URL.includes("PEGA_AQUI")) {
        throw new Error("Falta configurar API_URL en app.js");
    }
    const response = await fetch(API_URL, {
        method: 'POST',
        redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload)
    });
    return await response.json();
}

function guardarColaSync() {
    localStorage.setItem('iglesia_cola_sync', JSON.stringify(state.colaSync));
    actualizarIndicadorSync();
}

function actualizarIndicadorSync() {
    const badge = document.getElementById('badge-cola-sync');
    const icon = document.getElementById('icon-sync-status');
    if (!badge || !icon) return;

    const pendientes = state.colaSync.length;
    if (pendientes > 0) {
        badge.innerText = pendientes;
        badge.classList.remove('hidden');
    } else {
        badge.classList.add('hidden');
    }

    if (!navigator.onLine) {
        icon.className = "fa-solid fa-cloud-slash text-amber-300";
    } else if (pendientes > 0) {
        icon.className = "fa-solid fa-cloud-arrow-up text-amber-300";
    } else {
        icon.className = "fa-solid fa-cloud-check text-emerald-300";
    }
}

function encolarOperacion(operacion) {
    if (operacion.tipo === 'guardar') {
        state.colaSync = state.colaSync.filter(op =>
            !(op.tipo === 'guardar' &&
              op.registro.fecha === operacion.registro.fecha &&
              op.registro.tipo === operacion.registro.tipo)
        );
        state.colaSync.push(operacion);
    } else if (operacion.tipo === 'eliminar') {
        const idxGuardarPendiente = state.colaSync.findIndex(
            op => op.tipo === 'guardar' && String(op.registro.id) === String(operacion.id)
        );
        if (idxGuardarPendiente >= 0) {
            state.colaSync.splice(idxGuardarPendiente, 1);
        } else {
            state.colaSync = state.colaSync.filter(
                op => !(op.tipo === 'eliminar' && String(op.id) === String(operacion.id))
            );
            state.colaSync.push(operacion);
        }
    }
    guardarColaSync();
}

async function procesarColaSincronizacion() {
    if (procesandoCola || state.colaSync.length === 0 || !navigator.onLine) {
        return state.colaSync.length === 0;
    }

    procesandoCola = true;
    const icon = document.getElementById('icon-sync-status');
    if (icon) icon.className = "fa-solid fa-rotate fa-spin text-white";

    try {
        while (state.colaSync.length > 0) {
            const item = state.colaSync[0];
            let res;

            if (item.tipo === 'guardar') {
                const { pendienteSync, ...registroLimpio } = item.registro;
                res = await llamarAPI({ accion: 'guardar', registro: registroLimpio });
            } else if (item.tipo === 'eliminar') {
                res = await llamarAPI({
                    accion: 'eliminar',
                    id: item.id,
                    pinAdmin: item.pinAdmin || (state.usuarioActivo ? state.usuarioActivo.pin : '')
                });
            }

            if (res && res.ok) {
                if (item.tipo === 'guardar') {
                    const regLocal = state.registros.find(
                        r => r.fecha === item.registro.fecha && r.tipo === item.registro.tipo
                    );
                    if (regLocal) delete regLocal.pendienteSync;
                }
                state.colaSync.shift();
                guardarColaSync();
                guardarEnLocalStorage();
            } else {
                if (res && res.error && res.error.includes("Admin")) {
                    state.colaSync.shift();
                    guardarColaSync();
                    mostrarToast(res.error);
                } else {
                    break;
                }
            }
        }
        return state.colaSync.length === 0;
    } catch (err) {
        return false;
    } finally {
        procesandoCola = false;
        actualizarIndicadorSync();
    }
}

async function sincronizarDesdeNube(manual = false) {
    if (manual) mostrarToast('Sincronizando...');
    const colaVacia = await procesarColaSincronizacion();

    if (!colaVacia) {
        renderHistorial();
        if (manual) mostrarToast(`Pendientes por subir: ${state.colaSync.length}`);
        return;
    }

    try {
        const res = await llamarAPI({ accion: 'listar' });
        if (res.ok && Array.isArray(res.registros) && state.colaSync.length === 0) {
            state.registros = res.registros;
            res.registros.forEach(r => {
                if (r.tipo && !state.tiposServicio.includes(r.tipo)) {
                    state.tiposServicio.push(r.tipo);
                }
            });
            localStorage.setItem('iglesia_tipos_servicio', JSON.stringify(state.tiposServicio));
            guardarEnLocalStorage();

            actualizarSelectServicios();
            cargarRegistroExistente();
            renderHistorial();
            actualizarEstadisticas();
            if (manual) mostrarToast('¡Todo sincronizado al día!');
        }
    } catch (err) {
        console.warn("Modo sin conexión o URL no configurada:", err.message);
        if (manual) mostrarToast('Sin conexión a internet');
    }
}

// ==========================================
// AUTENTICACIÓN POR PIN DE 4 DÍGITOS
// ==========================================
function actualizarPuntosPin() {
    const dots = document.querySelectorAll('#pin-dots span');
    dots.forEach((dot, idx) => {
        if (idx < pinActual.length) {
            dot.classList.remove('bg-transparent');
            dot.classList.add('bg-indigo-600', 'scale-110');
        } else {
            dot.classList.add('bg-transparent');
            dot.classList.remove('bg-indigo-600', 'scale-110');
        }
    });
}

function agregarDigitoPin(digito) {
    if (verificandoPin || pinActual.length >= 4) return;
    pinActual += digito;
    actualizarPuntosPin();

    if (pinActual.length === 4) {
        validarPinEnNube(pinActual);
    }
}

function borrarDigitoPin() {
    if (verificandoPin || pinActual.length === 0) return;
    pinActual = pinActual.slice(0, -1);
    actualizarPuntosPin();
}

function limpiarPin() {
    if (verificandoPin) return;
    pinActual = "";
    actualizarPuntosPin();
    const status = document.getElementById('login-status');
    status.innerText = "Ingresa tu PIN de 4 dígitos";
    status.className = "text-xs text-slate-500 mt-0.5";
}

async function validarPinEnNube(pin) {
    verificandoPin = true;
    const status = document.getElementById('login-status');
    status.innerText = "Verificando PIN...";
    status.className = "text-xs text-indigo-600 font-semibold mt-0.5";

    try {
        const res = await llamarAPI({ accion: 'login', pin });
        if (res.ok) {
            state.usuarioActivo = { nombre: res.nombre, rol: res.rol, pin };
            localStorage.setItem('iglesia_usuario_activo', JSON.stringify(state.usuarioActivo));
            pinActual = "";
            actualizarPuntosPin();
            mostrarApp();
            mostrarToast(`Bienvenido, ${res.nombre}`);
            sincronizarDesdeNube();
        } else {
            status.innerText = res.error || "PIN incorrecto";
            status.className = "text-xs text-red-600 font-semibold mt-0.5";
            pinActual = "";
            actualizarPuntosPin();
        }
    } catch (err) {
        status.innerText = err.message.includes("API_URL")
            ? "Falta pegar la URL en app.js"
            : "Error de conexión con Google Sheets";
        status.className = "text-xs text-red-600 font-semibold mt-0.5";
        pinActual = "";
        actualizarPuntosPin();
    } finally {
        verificandoPin = false;
    }
}

function mostrarApp() {
    document.getElementById('login-screen').classList.add('hidden');
    document.getElementById('app-wrapper').classList.remove('hidden');
    if (state.usuarioActivo) {
        document.getElementById('usuario-activo-label').innerText =
            `${state.usuarioActivo.nombre} • ${state.usuarioActivo.rol}`;
    }
    aplicarPermisosUI();
}

function cerrarSesion() {
    localStorage.removeItem('iglesia_usuario_activo');
    state.usuarioActivo = null;
    pinActual = "";
    actualizarPuntosPin();
    location.reload();
}

// ==========================================
// GESTIÓN DE USUARIOS (SOLO ADMIN)
// ==========================================
async function abrirModalUsuarios() {
    if (!esAdmin()) return;
    document.getElementById('modal-usuarios').classList.remove('hidden');
    await cargarListaUsuarios();
}

function cerrarModalUsuarios() {
    document.getElementById('modal-usuarios').classList.add('hidden');
}

async function cargarListaUsuarios() {
    const contenedor = document.getElementById('lista-usuarios-admin');
    contenedor.innerHTML = `<p class="text-xs text-slate-400 text-center py-4">Cargando usuarios...</p>`;
    try {
        const res = await llamarAPI({
            accion: 'listarUsuarios',
            pinAdmin: state.usuarioActivo.pin
        });
        if (!res.ok) {
            contenedor.innerHTML = `<p class="text-xs text-red-500 text-center py-3">${res.error}</p>`;
            return;
        }
        contenedor.innerHTML = res.usuarios.map(u => {
            const activo = u.activo === 'SI';
            const esMismo = String(u.pin) === String(state.usuarioActivo.pin);
            return `
            <div class="flex items-center justify-between bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                <div>
                    <p class="text-xs font-bold text-slate-800">${u.nombre} <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">${u.rol}</span></p>
                    <p class="text-[10px] text-slate-500">PIN: <span class="font-mono font-bold">${u.pin}</span> • ${activo ? 'Activo' : 'Inactivo'}</p>
                </div>
                ${esMismo ? `<span class="text-[10px] text-slate-400 font-medium">Tú</span>` : `
                <button onclick="alternarEstadoUsuario('${u.pin}', '${activo ? 'NO' : 'SI'}')"
                    class="text-[10px] font-bold px-2.5 py-1 rounded-lg transition ${activo ? 'bg-red-50 text-red-600 hover:bg-red-100' : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'}">
                    ${activo ? 'Desactivar' : 'Activar'}
                </button>`}
            </div>`;
        }).join('');
    } catch (err) {
        contenedor.innerHTML = `<p class="text-xs text-red-500 text-center py-3">Se requiere internet para gestionar usuarios</p>`;
    }
}

async function crearUsuarioAdmin() {
    if (!esAdmin()) return;
    const pin = document.getElementById('nuevo-usuario-pin').value.trim();
    const nombre = document.getElementById('nuevo-usuario-nombre').value.trim();
    const rol = document.getElementById('nuevo-usuario-rol').value;

    if (!/^\d{4}$/.test(pin)) {
        mostrarToast('El PIN debe ser de 4 números');
        return;
    }
    if (!nombre) {
        mostrarToast('Escribe el nombre del usuario');
        return;
    }

    mostrarToast('Guardando usuario...');
    try {
        const res = await llamarAPI({
            accion: 'guardarUsuario',
            pinAdmin: state.usuarioActivo.pin,
            usuario: { pin, nombre, rol }
        });
        if (res.ok) {
            document.getElementById('nuevo-usuario-pin').value = '';
            document.getElementById('nuevo-usuario-nombre').value = '';
            mostrarToast(res.mensaje || 'Usuario guardado');
            await cargarListaUsuarios();
        } else {
            mostrarToast(res.error || 'No se pudo guardar');
        }
    } catch (err) {
        mostrarToast('Sin conexión a internet');
    }
}

async function alternarEstadoUsuario(pinObjetivo, nuevoEstado) {
    if (!esAdmin()) return;
    try {
        const res = await llamarAPI({
            accion: 'cambiarEstadoUsuario',
            pinAdmin: state.usuarioActivo.pin,
            pinObjetivo,
            activo: nuevoEstado
        });
        if (res.ok) {
            mostrarToast('Estado actualizado');
            await cargarListaUsuarios();
        } else {
            mostrarToast(res.error || 'Error al actualizar');
        }
    } catch (err) {
        mostrarToast('Sin conexión a internet');
    }
}

// ==========================================
// FECHAS Y TIPOS DE SERVICIO
// ==========================================
function alCambiarFecha(preguntarSiEspecial = true) {
    const fechaStr = document.getElementById('asistencia-fecha').value;
    if (!fechaStr) return;

    const [anio, mes, dia] = fechaStr.split('-').map(Number);
    const diaSemana = new Date(anio, mes - 1, dia).getDay();
    const select = document.getElementById('asistencia-tipo');

    if (diaSemana === 0) {
        select.value = 'Dominical';
    } else if (diaSemana === 4) {
        select.value = 'Culto de Oración';
    } else if (diaSemana === 6) {
        select.value = 'Culto de Jóvenes';
    } else {
        const regExistente = state.registros.find(r => r.fecha === fechaStr);
        if (regExistente) {
            if (!state.tiposServicio.includes(regExistente.tipo)) {
                state.tiposServicio.push(regExistente.tipo);
                actualizarSelectServicios();
            }
            select.value = regExistente.tipo;
        } else if (preguntarSiEspecial && state.usuarioActivo) {
            abrirModalServicio(true);
        }
    }

    cargarRegistroExistente();
}

function actualizarSelectServicios() {
    const select = document.getElementById('asistencia-tipo');
    const filtroReporte = document.getElementById('filtro-reporte-tipo');
    const valorActual = select.value;
    const filtroActual = filtroReporte ? filtroReporte.value : 'TODOS';

    select.innerHTML = state.tiposServicio.map(t => `<option value="${t}">${t}</option>`).join('');
    if (state.tiposServicio.includes(valorActual)) select.value = valorActual;

    if (filtroReporte) {
        filtroReporte.innerHTML = `<option value="TODOS">Todos los servicios</option>` +
            state.tiposServicio.map(t => `<option value="${t}">${t}</option>`).join('');
        filtroReporte.value = filtroActual;
    }
}

function abrirModalServicio(esAutomatico = false) {
    const modal = document.getElementById('modal-servicio');
    const titulo = document.getElementById('modal-servicio-titulo');
    const subtitulo = document.getElementById('modal-servicio-subtitulo');
    const input = document.getElementById('nuevo-tipo-input');

    if (esAutomatico) {
        titulo.innerText = 'Día Especial / Otro Servicio';
        subtitulo.classList.remove('hidden');
    } else {
        titulo.innerText = 'Nuevo Tipo de Servicio';
        subtitulo.classList.add('hidden');
    }

    modal.classList.remove('hidden');
    input.value = '';
    setTimeout(() => input.focus(), 100);
}

function cerrarModalServicio() {
    document.getElementById('modal-servicio').classList.add('hidden');
}

function agregarNuevoTipoServicio() {
    const nuevo = document.getElementById('nuevo-tipo-input').value.trim();
    if (!nuevo) {
        mostrarToast('Escribe un nombre válido');
        return;
    }
    if (!state.tiposServicio.includes(nuevo)) {
        state.tiposServicio.push(nuevo);
        localStorage.setItem('iglesia_tipos_servicio', JSON.stringify(state.tiposServicio));
        actualizarSelectServicios();
    }
    document.getElementById('asistencia-tipo').value = nuevo;
    cargarRegistroExistente();
    cerrarModalServicio();
    mostrarToast(`Servicio "${nuevo}" seleccionado`);
}

// ==========================================
// CONTEO Y GUARDADO CON COLA OFFLINE
// ==========================================
function guardarEnLocalStorage() {
    localStorage.setItem('iglesia_registros_asistencia', JSON.stringify(state.registros));
}

function mostrarToast(msg) {
    const toast = document.getElementById('toast');
    document.getElementById('toast-msg').innerText = msg;
    toast.classList.remove('hidden');
    setTimeout(() => toast.classList.add('hidden'), 2500);
}

function cambiarTab(tabName) {
    document.querySelectorAll('.tab-content').forEach(el => el.classList.remove('active'));
    document.getElementById(`tab-${tabName}`).classList.add('active');
    ['asistencia', 'historial', 'estadisticas'].forEach(t => {
        const btn = document.getElementById(`btn-tab-${t}`);
        btn.classList.toggle('text-indigo-600', t === tabName);
        btn.classList.toggle('text-slate-400', t !== tabName);
    });
    if (tabName === 'historial') renderHistorial();
    if (tabName === 'estadisticas') actualizarEstadisticas();
}

function cambiarCantidad(categoria, delta) {
    const input = document.getElementById(`input-${categoria}`);
    let val = parseInt(input.value) || 0;
    val = Math.max(0, val + delta);
    input.value = val;
    actualizarTotalRapido();
}

function actualizarTotalRapido() {
    const h = parseInt(document.getElementById('input-hombres').value) || 0;
    const m = parseInt(document.getElementById('input-mujeres').value) || 0;
    const n = parseInt(document.getElementById('input-ninos').value) || 0;
    const a = parseInt(document.getElementById('input-amigos').value) || 0;
    document.getElementById('asistencia-total-badge').innerText = h + m + n + a;
}

function reiniciarContadores() {
    ['hombres', 'mujeres', 'ninos', 'amigos'].forEach(cat => {
        document.getElementById(`input-${cat}`).value = 0;
    });
    actualizarTotalRapido();
    mostrarToast('Contadores reiniciados');
}

function copiarResumenWhatsApp() {
    const fecha = document.getElementById('asistencia-fecha').value;
    const tipo = document.getElementById('asistencia-tipo').value;
    const h = parseInt(document.getElementById('input-hombres').value) || 0;
    const m = parseInt(document.getElementById('input-mujeres').value) || 0;
    const n = parseInt(document.getElementById('input-ninos').value) || 0;
    const a = parseInt(document.getElementById('input-amigos').value) || 0;
    const total = h + m + n + a;

    const texto = `*REPORTE DE ASISTENCIA*\nFecha: ${fecha}\nServicio: ${tipo}\n\n• Niños: ${n}\n• Amigos/Visitas: ${a}\n• Hombres: ${h}\n• Mujeres: ${m}\n\n*TOTAL ASISTENTES: ${total}*`;

    navigator.clipboard.writeText(texto).then(() => {
        mostrarToast('¡Resumen copiado para WhatsApp!');
    }).catch(() => {
        const el = document.createElement('textarea');
        el.value = texto;
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
        mostrarToast('¡Resumen copiado para WhatsApp!');
    });
}

function cargarRegistroExistente() {
    const fecha = document.getElementById('asistencia-fecha').value;
    const tipo = document.getElementById('asistencia-tipo').value;
    const reg = state.registros.find(r => r.fecha === fecha && r.tipo === tipo);
    if (reg) {
        document.getElementById('input-hombres').value = reg.hombres;
        document.getElementById('input-mujeres').value = reg.mujeres;
        document.getElementById('input-ninos').value = reg.ninos;
        document.getElementById('input-amigos').value = reg.amigos;
    } else {
        document.getElementById('input-hombres').value = 0;
        document.getElementById('input-mujeres').value = 0;
        document.getElementById('input-ninos').value = 0;
        document.getElementById('input-amigos').value = 0;
    }
    actualizarTotalRapido();
}

async function guardarAsistenciaNumerica() {
    const fecha = document.getElementById('asistencia-fecha').value;
    const tipo = document.getElementById('asistencia-tipo').value;
    if (!fecha) {
        mostrarToast('Selecciona una fecha válida');
        return;
    }
    const hombres = parseInt(document.getElementById('input-hombres').value) || 0;
    const mujeres = parseInt(document.getElementById('input-mujeres').value) || 0;
    const ninos = parseInt(document.getElementById('input-ninos').value) || 0;
    const amigos = parseInt(document.getElementById('input-amigos').value) || 0;
    const registradoPor = state.usuarioActivo ? state.usuarioActivo.nombre : '';

    let registroGuardar;
    const index = state.registros.findIndex(r => r.fecha === fecha && r.tipo === tipo);
    if (index >= 0) {
        registroGuardar = {
            ...state.registros[index],
            hombres,
            mujeres,
            ninos,
            amigos,
            registradoPor,
            pendienteSync: true
        };
        state.registros[index] = registroGuardar;
    } else {
        registroGuardar = {
            id: Date.now().toString(),
            fecha,
            tipo,
            hombres,
            mujeres,
            ninos,
            amigos,
            registradoPor,
            pendienteSync: true
        };
        state.registros.push(registroGuardar);
    }

    guardarEnLocalStorage();
    encolarOperacion({ tipo: 'guardar', registro: registroGuardar });
    renderHistorial();
    actualizarEstadisticas();

    if (!navigator.onLine) {
        mostrarToast('Guardado offline (pendiente de subir)');
        return;
    }

    mostrarToast('Sincronizando con Google Sheets...');
    const subido = await procesarColaSincronizacion();
    if (subido) {
        mostrarToast('¡Sincronizado en la nube!');
        await sincronizarDesdeNube();
    } else {
        mostrarToast('En cola offline (se subirá al haber red)');
        renderHistorial();
    }
}

function editarRegistro(id) {
    const reg = state.registros.find(r => r.id === id);
    if (!reg) return;

    if (!state.tiposServicio.includes(reg.tipo)) {
        state.tiposServicio.push(reg.tipo);
        actualizarSelectServicios();
    }

    document.getElementById('asistencia-fecha').value = reg.fecha;
    document.getElementById('asistencia-tipo').value = reg.tipo;
    cargarRegistroExistente();
    cambiarTab('asistencia');
    mostrarToast('Editando registro seleccionado');
}

async function eliminarRegistro(id) {
    if (!esAdmin()) {
        mostrarToast('Solo un Administrador puede eliminar');
        return;
    }
    if (!confirm('¿Eliminar este registro de asistencia?')) return;

    state.registros = state.registros.filter(r => String(r.id) !== String(id));
    guardarEnLocalStorage();
    encolarOperacion({
        tipo: 'eliminar',
        id,
        pinAdmin: state.usuarioActivo ? state.usuarioActivo.pin : ''
    });
    renderHistorial();
    actualizarEstadisticas();

    if (!navigator.onLine) {
        mostrarToast('Eliminado offline (pendiente de sincronizar)');
        return;
    }

    mostrarToast('Eliminando en la nube...');
    const sincronizado = await procesarColaSincronizacion();
    if (sincronizado) {
        mostrarToast('Eliminado de Google Sheets');
    } else {
        mostrarToast('En cola offline para eliminar');
    }
}

// ==========================================
// HISTORIAL Y REPORTES
// ==========================================
function renderHistorial() {
    const container = document.getElementById('lista-historial-container');
    const ordenados = [...state.registros].sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
    document.getElementById('badge-total-servicios').innerText = `${ordenados.length} registros`;

    if (ordenados.length === 0) {
        container.innerHTML = `<div class="text-center py-8 text-slate-400 text-xs">No hay registros guardados aún.</div>`;
        return;
    }

    const admin = esAdmin();

    container.innerHTML = ordenados.map(r => {
        const total = r.hombres + r.mujeres + r.ninos + r.amigos;

        let fechaLimpia = r.fecha;
        if (typeof r.fecha === 'string' && r.fecha.includes('GMT')) {
            const d = new Date(r.fecha);
            fechaLimpia = d.toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' });
        } else if (typeof r.fecha === 'string' && r.fecha.includes('-')) {
            const [y, m, d] = r.fecha.split('T')[0].split('-');
            fechaLimpia = `${d}/${m}/${y}`;
        }

        let horaTexto = '';
        if (r.hora) {
            horaTexto = ` • <i class="fa-regular fa-clock text-slate-400 text-[10px]"></i> ${r.hora}`;
        } else if (/^\d{13}$/.test(String(r.id))) {
            const horaGuardado = new Date(Number(r.id)).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
            horaTexto = ` • <i class="fa-regular fa-clock text-slate-400 text-[10px]"></i> ${horaGuardado}`;
        }

        const autorTag = r.registradoPor ? `<span class="text-[9px] text-slate-400 ml-1.5">• por ${r.registradoPor}</span>` : '';
        const syncTag = r.pendienteSync
            ? `<span class="text-[9px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full font-semibold ml-1"><i class="fa-solid fa-clock"></i> Pendiente</span>`
            : '';
        const btnEliminar = admin
            ? `<button onclick="eliminarRegistro('${r.id}')" title="Eliminar" class="p-1.5 rounded-lg bg-slate-50 hover:bg-red-50 text-slate-500 hover:text-red-600 transition text-xs">
                   <i class="fa-solid fa-trash"></i>
               </button>`
            : '';

        return `
        <div class="bg-white p-3 rounded-2xl shadow-sm border ${r.pendienteSync ? 'border-amber-300' : 'border-slate-100'} space-y-2">
            <div class="flex justify-between items-start">
                <div>
                    <span class="text-[10px] bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-full font-semibold uppercase tracking-wider">${r.tipo}</span>${syncTag}${autorTag}
                    <h4 class="font-bold text-slate-800 text-xs mt-1"><i class="fa-solid fa-calendar text-slate-400 text-[10px]"></i> ${fechaLimpia}${horaTexto}</h4>
                </div>
                <div class="flex items-center gap-2">
                    <div class="text-right mr-1">
                        <span class="text-base font-black text-indigo-600">${total}</span>
                        <p class="text-[9px] text-slate-400 uppercase leading-none">Total</p>
                    </div>
                    <button onclick="editarRegistro('${r.id}')" title="Editar" class="p-1.5 rounded-lg bg-slate-50 hover:bg-indigo-50 text-slate-500 hover:text-indigo-600 transition text-xs">
                        <i class="fa-solid fa-pen"></i>
                    </button>
                    ${btnEliminar}
                </div>
            </div>
            <div class="grid grid-cols-4 gap-1 pt-1 border-t border-slate-50 text-center">
                <div class="bg-slate-50 p-1 rounded-lg">
                    <span class="text-[9px] text-slate-400 block">Niños</span>
                    <span class="text-xs font-bold text-slate-700">${r.ninos}</span>
                </div>
                <div class="bg-slate-50 p-1 rounded-lg">
                    <span class="text-[9px] text-slate-400 block">Amigos</span>
                    <span class="text-xs font-bold text-slate-700">${r.amigos}</span>
                </div>
                <div class="bg-slate-50 p-1 rounded-lg">
                    <span class="text-[9px] text-slate-400 block">Hom.</span>
                    <span class="text-xs font-bold text-slate-700">${r.hombres}</span>
                </div>
                <div class="bg-slate-50 p-1 rounded-lg">
                    <span class="text-[9px] text-slate-400 block">Muj.</span>
                    <span class="text-xs font-bold text-slate-700">${r.mujeres}</span>
                </div>
            </div>
        </div>`;
    }).join('');
}

function actualizarEstadisticas() {
    const filtro = document.getElementById('filtro-reporte-tipo')?.value || 'TODOS';
    const filtrados = filtro === 'TODOS'
        ? state.registros
        : state.registros.filter(r => r.tipo === filtro);

    const totalRegs = filtrados.length;
    document.getElementById('stat-servicios').innerText = totalRegs;
    const compEl = document.getElementById('stat-comparativa');

    if (totalRegs === 0) {
        document.getElementById('stat-promedio').innerText = '0';
        compEl.innerText = 'Sin datos suficientes';
        compEl.className = 'text-xs font-bold text-slate-400';
        document.getElementById('grafico-tendencia-container').innerHTML = `<div class="text-center text-slate-400 text-xs py-12">Sin datos para este filtro</div>`;
        return;
    }

    const sumaTotales = filtrados.reduce((acc, r) => acc + (r.hombres + r.mujeres + r.ninos + r.amigos), 0);
    document.getElementById('stat-promedio').innerText = Math.round(sumaTotales / totalRegs);

    const ordenados = [...filtrados].sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
    if (ordenados.length < 2) {
        compEl.innerText = 'Se requieren al menos 2 registros';
        compEl.className = 'text-xs font-medium text-slate-400';
    } else {
        const ultimo = ordenados[ordenados.length - 1];
        const anterior = ordenados[ordenados.length - 2];
        const totalUltimo = ultimo.hombres + ultimo.mujeres + ultimo.ninos + ultimo.amigos;
        const totalAnterior = anterior.hombres + anterior.mujeres + anterior.ninos + anterior.amigos;
        const diff = totalUltimo - totalAnterior;

        if (diff > 0) {
            compEl.innerText = `+${diff} (${totalUltimo} vs ${totalAnterior})`;
            compEl.className = 'text-xs font-bold text-emerald-600';
        } else if (diff < 0) {
            compEl.innerText = `${diff} (${totalUltimo} vs ${totalAnterior})`;
            compEl.className = 'text-xs font-bold text-amber-600';
        } else {
            compEl.innerText = `Igual (${totalUltimo} vs ${totalAnterior})`;
            compEl.className = 'text-xs font-bold text-slate-600';
        }
    }

    renderGraficoSVG(filtrados);
}

function renderGraficoSVG(datos) {
    const container = document.getElementById('grafico-tendencia-container');
    const ordenados = [...datos].sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
    if (ordenados.length === 0) return;

    const maxVal = Math.max(...ordenados.map(r => r.hombres + r.mujeres + r.ninos + r.amigos), 10);
    const w = 320;
    const h = 150;
    const padding = 25;

    const puntos = ordenados.map((r, i) => {
        const total = r.hombres + r.mujeres + r.ninos + r.amigos;
        const x = padding + (i * ((w - (padding * 2)) / Math.max(ordenados.length - 1, 1)));
        const y = h - padding - ((total / maxVal) * (h - (padding * 2)));
        return { x, y, total };
    });

    const polylinePoints = puntos.map(p => `${p.x},${p.y}`).join(' ');
    container.innerHTML = `
        <svg viewBox="0 0 ${w} ${h}" class="w-full h-full overflow-visible">
            <polyline fill="none" stroke="#4f46e5" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${polylinePoints}" />
            ${puntos.map(p => `
                <circle cx="${p.x}" cy="${p.y}" r="4" fill="#ffffff" stroke="#4f46e5" stroke-width="2.5" />
                <text x="${p.x}" y="${p.y - 8}" font-size="9" fill="#64748b" text-anchor="middle" font-weight="600">${p.total}</text>
            `).join('')}
        </svg>
    `;
}

// ==========================================
// EXPORTACIÓN Y RESPALDO LOCAL
// ==========================================
function exportarCSV() {
    if (state.registros.length === 0) {
        mostrarToast('No hay datos para exportar');
        return;
    }
    let csvContent = "data:text/csv;charset=utf-8,Fecha,Tipo,Ninos,Amigos,Hombres,Mujeres,Total,RegistradoPor\n";
    state.registros.forEach(r => {
        const total = r.hombres + r.mujeres + r.ninos + r.amigos;
        csvContent += `${r.fecha},${r.tipo},${r.ninos},${r.amigos},${r.hombres},${r.mujeres},${total},${r.registradoPor || ''}\n`;
    });
    const link = document.createElement("a");
    link.setAttribute("href", encodeURI(csvContent));
    link.setAttribute("download", `asistencia_iglesia_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    mostrarToast('Archivo CSV exportado');
}

function exportarBackupJSON() {
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(state));
    const dlAnchorElem = document.createElement('a');
    dlAnchorElem.setAttribute("href", dataStr);
    dlAnchorElem.setAttribute("download", `backup_asistencia_iglesia_${new Date().toISOString().split('T')[0]}.json`);
    document.body.appendChild(dlAnchorElem);
    dlAnchorElem.click();
    dlAnchorElem.remove();
    mostrarToast('Respaldo exportado');
}

function importarBackupJSON(event) {
    if (!esAdmin()) return;
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function (e) {
        try {
            const parsed = JSON.parse(e.target.result);
            if (parsed.registros && parsed.tiposServicio) {
                state.registros = parsed.registros;
                state.tiposServicio = parsed.tiposServicio;
                guardarEnLocalStorage();
                localStorage.setItem('iglesia_tipos_servicio', JSON.stringify(state.tiposServicio));
                actualizarSelectServicios();
                renderHistorial();
                actualizarEstadisticas();
                cargarRegistroExistente();
                mostrarToast('¡Datos restaurados con éxito!');
            } else {
                alert('El archivo no tiene el formato correcto.');
            }
        } catch (err) {
            alert('Error al leer el archivo JSON.');
        }
    };
    reader.readAsText(file);
}