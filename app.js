// ==========================================
// CONFIGURACIÓN GLOBAL
// ==========================================
const API_URL = "https://script.google.com/macros/s/AKfycbxt_UgYWxBt8AZM8e_6r94aXJjO4ClIYLGZzioCoQt5YaarDW3pRw11qKP6JJ6IbEpm/exec";
const SERVICIOS_BASE = ['Dominical', 'Culto de Oración', 'Culto de Jóvenes'];

let pinActual = "";
let verificandoPin = false;
let procesandoCola = false;
let toastTimer = null;
let filtroHistorial = 'TODOS';
let usuariosCache = null;
let cargandoUsuarios = false;
let guardandoUsuario = false;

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

// Soporte de teclado físico para la pantalla de PIN
document.addEventListener('keydown', (e) => {
    const loginEl = document.getElementById('login-screen');
    if (!loginEl || loginEl.classList.contains('hidden')) return;

    if (/^[0-9]$/.test(e.key)) {
        agregarDigitoPin(e.key);
    } else if (e.key === 'Backspace') {
        e.preventDefault();
        borrarDigitoPin();
    } else if (e.key === 'Escape') {
        limpiarPin();
    }
});

// ==========================================
// INICIALIZACIÓN Y TEMA (MODO AUDITORIO)
// ==========================================
window.onload = function () {
    aplicarEstadoTema();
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

function aplicarEstadoTema() {
    const esOscuro = document.documentElement.classList.contains('dark');
    const icon = document.getElementById('icon-tema');
    const metaTheme = document.getElementById('meta-theme-color');

    if (icon) {
        icon.className = esOscuro
            ? 'fa-solid fa-sun text-amber-300'
            : 'fa-solid fa-moon text-indigo-100';
    }
    if (metaTheme) {
        metaTheme.setAttribute('content', esOscuro ? '#0f172a' : '#4338ca');
    }
}

function alternarTema() {
    const esOscuro = document.documentElement.classList.toggle('dark');
    localStorage.setItem('iglesia_tema', esOscuro ? 'dark' : 'light');
    aplicarEstadoTema();
    actualizarEstadisticas();
}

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
// MENÚ DE AJUSTES Y CONFIRMACIÓN ESTILIZADA
// ==========================================
function abrirModalAjustes() {
    if (state.usuarioActivo) {
        document.getElementById('ajustes-usuario-nombre').innerText = state.usuarioActivo.nombre;
        document.getElementById('ajustes-usuario-rol').innerText = `Rol: ${state.usuarioActivo.rol}`;
    }
    document.getElementById('modal-ajustes').classList.remove('hidden');
}

function cerrarModalAjustes() {
    document.getElementById('modal-ajustes').classList.add('hidden');
}

function pedirConfirmacion({ titulo = 'Confirmar acción', mensaje = '¿Deseas continuar?', textoConfirmar = 'Confirmar' }) {
    return new Promise((resolve) => {
        const modal = document.getElementById('modal-confirmar');
        const btnAceptar = document.getElementById('btn-confirm-aceptar');
        const btnCancelar = document.getElementById('btn-confirm-cancelar');

        document.getElementById('confirm-titulo').innerText = titulo;
        document.getElementById('confirm-mensaje').innerText = mensaje;
        btnAceptar.innerText = textoConfirmar;

        const cerrar = (resultado) => {
            modal.classList.add('hidden');
            btnAceptar.onclick = null;
            btnCancelar.onclick = null;
            modal.onclick = null;
            resolve(resultado);
        };

        btnAceptar.onclick = () => cerrar(true);
        btnCancelar.onclick = () => cerrar(false);
        modal.onclick = (e) => {
            if (e.target === modal) cerrar(false);
        };

        modal.classList.remove('hidden');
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
    const text = document.getElementById('text-sync-status');
    if (!badge || !icon) return;

    const pendientes = state.colaSync.length;
    if (pendientes > 0) {
        badge.innerText = pendientes;
        badge.classList.remove('hidden');
    } else {
        badge.classList.add('hidden');
    }

    if (!navigator.onLine) {
        icon.className = "fa-solid fa-triangle-exclamation text-amber-300 text-xs";
        if (text) text.innerText = "Offline";
    } else if (pendientes > 0) {
        icon.className = "fa-solid fa-cloud-arrow-up text-amber-300 text-xs";
        if (text) text.innerText = "Pendiente";
    } else {
        icon.className = "fa-solid fa-cloud text-emerald-300 text-xs";
        if (text) text.innerText = "Al día";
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
    const text = document.getElementById('text-sync-status');
    if (icon) icon.className = "fa-solid fa-rotate fa-spin text-white text-xs";
    if (text) text.innerText = "Subiendo...";

    try {
        while (state.colaSync.length > 0) {
            const item = state.colaSync[0];
            let res;
            if (item.tipo === 'guardar') {
            const { pendienteSync, guardadoEn, ...registroLimpio } = item.registro;
            res = await llamarAPI({
                accion: 'guardar',
                pin: state.usuarioActivo ? state.usuarioActivo.pin : '',
                registro: registroLimpio
            });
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
        const res = await llamarAPI({
            accion: 'listar',
            pin: state.usuarioActivo ? state.usuarioActivo.pin : ''
        });
        if (res.ok && Array.isArray(res.registros) && state.colaSync.length === 0) {
            const marcasGuardado = new Map(
                state.registros
                    .filter(r => r.guardadoEn)
                    .map(r => [String(r.id), r.guardadoEn])
            );
            state.registros = res.registros.map(r => {
                const guardadoPrevio = marcasGuardado.get(String(r.id));
                return guardadoPrevio ? { ...r, guardadoEn: guardadoPrevio } : r;
            });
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
            dot.classList.add('bg-indigo-500', 'scale-110');
        } else {
            dot.classList.add('bg-transparent');
            dot.classList.remove('bg-indigo-500', 'scale-110');
        }
    });
}

function animarErrorPin() {
    const dotsContainer = document.getElementById('pin-dots');
    if (!dotsContainer) return;
    dotsContainer.classList.remove('animate-shake');
    void dotsContainer.offsetWidth;
    dotsContainer.classList.add('animate-shake');
    if (navigator.vibrate) navigator.vibrate([40, 40, 40]);
}

function agregarDigitoPin(digito) {
    if (verificandoPin || pinActual.length >= 4) return;
    if (navigator.vibrate) navigator.vibrate(10);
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
    status.className = "text-xs text-slate-500 dark:text-slate-400 mt-1";
}

async function validarPinEnNube(pin) {
    verificandoPin = true;
    const status = document.getElementById('login-status');
    status.innerText = "Verificando PIN...";
    status.className = "text-xs text-indigo-600 dark:text-indigo-400 font-semibold mt-1";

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
            status.className = "text-xs text-rose-600 dark:text-rose-400 font-semibold mt-1";
            animarErrorPin();
            pinActual = "";
            actualizarPuntosPin();
        }
    } catch (err) {
        status.innerText = err.message.includes("API_URL")
            ? "Falta pegar la URL en app.js"
            : "Error de conexión con Google Sheets";
        status.className = "text-xs text-rose-600 dark:text-rose-400 font-semibold mt-1";
        animarErrorPin();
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
    usuariosCache = null;
    pinActual = "";
    actualizarPuntosPin();
    location.reload();
}

// ==========================================
// GESTIÓN DE USUARIOS (SOLO ADMIN)
// ==========================================
function escaparHTML(texto) {
    return String(texto ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function actualizarEstadoUsuariosSync(texto = '') {
    const estadoEl = document.getElementById('usuarios-sync-estado');
    if (estadoEl) estadoEl.innerText = texto;
}

function renderListaUsuarios(usuarios) {
    const contenedor = document.getElementById('lista-usuarios-admin');
    if (!contenedor) return;

    if (!Array.isArray(usuarios) || usuarios.length === 0) {
        contenedor.innerHTML = `<p class="text-xs text-slate-400 text-center py-4">No hay usuarios registrados</p>`;
        return;
    }

    contenedor.innerHTML = usuarios.map(u => {
        const activo = u.activo === 'SI';
        const pinSeguro = escaparHTML(u.pin);
        const nombreSeguro = escaparHTML(u.nombre);
        const rolSeguro = escaparHTML(u.rol);
        const esMismo = String(u.pin) === String(state.usuarioActivo.pin);
        const siguienteEstado = activo ? 'NO' : 'SI';

        return `
        <div class="flex items-center justify-between bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 rounded-xl px-3 py-2.5">
            <div>
                <p class="text-xs font-bold text-slate-800 dark:text-slate-100">${nombreSeguro} <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300">${rolSeguro}</span></p>
                <p class="text-[10px] text-slate-500 dark:text-slate-400">PIN: <span class="font-mono font-bold">${pinSeguro}</span> • ${activo ? 'Activo' : 'Inactivo'}</p>
            </div>
            ${esMismo ? `<span class="text-[10px] text-slate-400 font-medium">Tú</span>` : `
            <button type="button" onclick="alternarEstadoUsuario(this, '${pinSeguro}', '${siguienteEstado}')"
                class="tap-btn text-[10px] font-bold px-2.5 py-1.5 rounded-lg disabled:opacity-60 disabled:cursor-not-allowed transition ${activo ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 hover:bg-rose-100' : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100'}">
                ${activo ? 'Desactivar' : 'Activar'}
            </button>`}
        </div>`;
    }).join('');
}

async function abrirModalUsuarios() {
    if (!esAdmin()) return;
    document.getElementById('modal-usuarios').classList.remove('hidden');

    if (Array.isArray(usuariosCache)) {
        renderListaUsuarios(usuariosCache);
        await cargarListaUsuarios({ silencioso: true });
    } else {
        await cargarListaUsuarios({ silencioso: false });
    }
}

function cerrarModalUsuarios() {
    document.getElementById('modal-usuarios').classList.add('hidden');
    actualizarEstadoUsuariosSync('');
}

async function cargarListaUsuarios({ silencioso = false } = {}) {
    if (!esAdmin() || cargandoUsuarios) return;
    const contenedor = document.getElementById('lista-usuarios-admin');
    cargandoUsuarios = true;

    if (silencioso) {
        actualizarEstadoUsuariosSync('Actualizando...');
    } else if (contenedor) {
        actualizarEstadoUsuariosSync('');
        contenedor.innerHTML = `<p class="text-xs text-slate-400 text-center py-4">Cargando usuarios...</p>`;
    }

    try {
        const res = await llamarAPI({
            accion: 'listarUsuarios',
            pinAdmin: state.usuarioActivo.pin
        });
        if (!res.ok) {
            if (!silencioso && contenedor) {
                contenedor.innerHTML = `<p class="text-xs text-rose-500 text-center py-3">${escaparHTML(res.error || 'Error al cargar')}</p>`;
            } else {
                actualizarEstadoUsuariosSync('Sin actualizar');
            }
            return;
        }
        usuariosCache = Array.isArray(res.usuarios) ? res.usuarios : [];
        renderListaUsuarios(usuariosCache);
        actualizarEstadoUsuariosSync('');
    } catch (err) {
        if (!silencioso && contenedor) {
            contenedor.innerHTML = `<p class="text-xs text-rose-500 text-center py-3">Se requiere internet para gestionar usuarios</p>`;
        } else {
            actualizarEstadoUsuariosSync('Modo local');
        }
    } finally {
        cargandoUsuarios = false;
    }
}

async function crearUsuarioAdmin() {
    if (!esAdmin() || guardandoUsuario) return;
    const pinInput = document.getElementById('nuevo-usuario-pin');
    const nombreInput = document.getElementById('nuevo-usuario-nombre');
    const rolSelect = document.getElementById('nuevo-usuario-rol');
    const btnGuardar = document.getElementById('btn-guardar-usuario');

    const pin = pinInput.value.trim();
    const nombre = nombreInput.value.trim();
    const rol = rolSelect.value;

    if (!/^\d{4}$/.test(pin)) {
        mostrarToast('El PIN debe ser de 4 números');
        return;
    }
    if (!nombre) {
        mostrarToast('Escribe el nombre del usuario');
        return;
    }

    guardandoUsuario = true;
    const textoOriginal = btnGuardar ? btnGuardar.innerHTML : '';
    if (btnGuardar) {
        btnGuardar.disabled = true;
        btnGuardar.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-1"></i> Guardando...`;
    }

    try {
        const res = await llamarAPI({
            accion: 'guardarUsuario',
            pinAdmin: state.usuarioActivo.pin,
            usuario: { pin, nombre, rol }
        });
        if (res.ok) {
            pinInput.value = '';
            nombreInput.value = '';
            if (Array.isArray(res.usuarios)) {
                usuariosCache = res.usuarios;
            } else if (Array.isArray(usuariosCache)) {
                const idx = usuariosCache.findIndex(u => String(u.pin) === String(pin));
                const nuevoUsuario = { pin, nombre, rol, activo: 'SI' };
                if (idx >= 0) {
                    usuariosCache[idx] = { ...usuariosCache[idx], ...nuevoUsuario };
                } else {
                    usuariosCache.push(nuevoUsuario);
                }
            } else {
                usuariosCache = [{ pin, nombre, rol, activo: 'SI' }];
            }
            renderListaUsuarios(usuariosCache);
            mostrarToast(res.mensaje || 'Usuario guardado');
        } else {
            mostrarToast(res.error || 'No se pudo guardar');
        }
    } catch (err) {
        mostrarToast('Sin conexión a internet');
    } finally {
        guardandoUsuario = false;
        if (btnGuardar) {
            btnGuardar.disabled = false;
            btnGuardar.innerHTML = textoOriginal || '+ Guardar Usuario';
        }
    }
}

async function alternarEstadoUsuario(btn, pinObjetivo, nuevoEstado) {
    if (!esAdmin() || !/^\d{4}$/.test(String(pinObjetivo))) return;
    if (nuevoEstado !== 'SI' && nuevoEstado !== 'NO') return;

    const textoOriginal = btn ? btn.innerHTML : '';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i>`;
    }

    try {
        const res = await llamarAPI({
            accion: 'cambiarEstadoUsuario',
            pinAdmin: state.usuarioActivo.pin,
            pinObjetivo,
            activo: nuevoEstado
        });
        if (res.ok) {
            if (Array.isArray(res.usuarios)) {
                usuariosCache = res.usuarios;
            } else if (Array.isArray(usuariosCache)) {
                const target = usuariosCache.find(u => String(u.pin) === String(pinObjetivo));
                if (target) target.activo = nuevoEstado;
            }
            if (Array.isArray(usuariosCache)) {
                renderListaUsuarios(usuariosCache);
            }
            mostrarToast('Estado actualizado');
        } else {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = textoOriginal;
            }
            mostrarToast(res.error || 'Error al actualizar');
        }
    } catch (err) {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = textoOriginal;
        }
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

    renderFiltrosHistorial();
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
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.add('hidden'), 2600);
}

function cambiarTab(tabName) {
    document.querySelectorAll('.tab-content').forEach(el => el.classList.remove('active'));
    document.getElementById(`tab-${tabName}`).classList.add('active');

    ['asistencia', 'historial', 'estadisticas'].forEach(t => {
        const btn = document.getElementById(`btn-tab-${t}`);
        const pill = btn.querySelector('.tab-pill');
        const activo = t === tabName;

        btn.classList.toggle('text-indigo-600', activo);
        btn.classList.toggle('dark:text-indigo-400', activo);
        btn.classList.toggle('text-slate-400', !activo);
        btn.classList.toggle('dark:text-slate-500', !activo);

        if (pill) {
            pill.classList.toggle('bg-indigo-50', activo);
            pill.classList.toggle('dark:bg-indigo-500/15', activo);
            pill.classList.toggle('bg-transparent', !activo);
        }
    });

    if (tabName === 'historial') renderHistorial();
    if (tabName === 'estadisticas') actualizarEstadisticas();
}

function cambiarCantidad(categoria, delta) {
    const input = document.getElementById(`input-${categoria}`);
    let val = parseInt(input.value) || 0;
    const nuevoVal = Math.max(0, val + delta);
    input.value = nuevoVal;

    if (nuevoVal !== val) {
        if (navigator.vibrate) navigator.vibrate(delta > 0 ? 15 : 8);
        input.classList.remove('animate-pop');
        void input.offsetWidth;
        input.classList.add('animate-pop');
    }

    actualizarTotalRapido();
}

function actualizarTotalRapido() {
    const h = Math.max(0, parseInt(document.getElementById('input-hombres').value) || 0);
    const m = Math.max(0, parseInt(document.getElementById('input-mujeres').value) || 0);
    const n = Math.max(0, parseInt(document.getElementById('input-ninos').value) || 0);
    const a = Math.max(0, parseInt(document.getElementById('input-amigos').value) || 0);
    const total = h + m + n + a;

    document.getElementById('asistencia-total-badge').innerText = total;

    const barN = document.getElementById('bar-ninos');
    const barA = document.getElementById('bar-amigos');
    const barH = document.getElementById('bar-hombres');
    const barM = document.getElementById('bar-mujeres');
    const resumenLabel = document.getElementById('resumen-proporcion-label');

    if (barN && barA && barH && barM) {
        if (total === 0) {
            barN.style.width = '0%';
            barA.style.width = '0%';
            barH.style.width = '0%';
            barM.style.width = '0%';
            if (resumenLabel) resumenLabel.innerText = 'Toca +1 para iniciar el conteo';
        } else {
            barN.style.width = `${(n / total) * 100}%`;
            barA.style.width = `${(a / total) * 100}%`;
            barH.style.width = `${(h / total) * 100}%`;
            barM.style.width = `${(m / total) * 100}%`;
            if (resumenLabel) {
                const adultos = h + m;
                resumenLabel.innerText = `${adultos} adultos • ${n} niños • ${a} amigos`;
            }
        }
    }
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
    const ahora = Date.now();
    const index = state.registros.findIndex(r => r.fecha === fecha && r.tipo === tipo);
    if (index >= 0) {
        registroGuardar = {
            ...state.registros[index],
            hombres,
            mujeres,
            ninos,
            amigos,
            registradoPor,
            guardadoEn: ahora,
            pendienteSync: true
        };
        state.registros[index] = registroGuardar;
    } else {
        registroGuardar = {
            id: ahora.toString(),
            fecha,
            tipo,
            hombres,
            mujeres,
            ninos,
            amigos,
            registradoPor,
            guardadoEn: ahora,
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

    const confirmado = await pedirConfirmacion({
        titulo: 'Eliminar registro',
        mensaje: '¿Seguro que deseas eliminar este registro de asistencia? Se borrará también de Google Sheets.',
        textoConfirmar: 'Eliminar'
    });
    if (!confirmado) return;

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
function obtenerEstiloServicio(tipo) {
    const t = String(tipo || '').toLowerCase();
    if (t.includes('dominical')) {
        return 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300';
    }
    if (t.includes('oración') || t.includes('oracion')) {
        return 'bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300';
    }
    if (t.includes('jóvenes') || t.includes('jovenes')) {
        return 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
    }
    return 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300';
}

function renderFiltrosHistorial() {
    const container = document.getElementById('filtros-historial-chips');
    if (!container) return;

    const opciones = ['TODOS', ...state.tiposServicio];
    if (!opciones.includes(filtroHistorial)) filtroHistorial = 'TODOS';

    container.innerHTML = opciones.map(op => {
        const activo = filtroHistorial === op;
        const label = op === 'TODOS' ? 'Todos' : op;
        return `
            <button type="button" onclick="seleccionarFiltroHistorial('${op.replace(/'/g, "\\'")}')"
                class="tap-btn shrink-0 text-[11px] font-semibold px-3 py-1.5 rounded-full border transition ${
                    activo
                        ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }">
                ${label}
            </button>
        `;
    }).join('');
}

function seleccionarFiltroHistorial(tipo) {
    filtroHistorial = tipo;
    renderFiltrosHistorial();
    renderHistorial();
}

function obtenerTiempoGuardado(r) {
    if (r.guardadoEn && Number.isFinite(Number(r.guardadoEn))) {
        return Number(r.guardadoEn);
    }
    if (/^\d{13}$/.test(String(r.id || ''))) {
        return Number(r.id);
    }
    const fechaMs = Date.parse(r.fecha);
    return Number.isFinite(fechaMs) ? fechaMs : 0;
}

function renderHistorial() {
    renderFiltrosHistorial();
    const container = document.getElementById('lista-historial-container');
    const filtrados = filtroHistorial === 'TODOS'
        ? state.registros
        : state.registros.filter(r => r.tipo === filtroHistorial);

    const ordenados = filtrados
        .map((r, idx) => ({ r, idx, ts: obtenerTiempoGuardado(r) }))
        .sort((a, b) => (b.ts - a.ts) || (b.idx - a.idx))
        .map(item => item.r);
    document.getElementById('badge-total-servicios').innerText = `${ordenados.length} registros`;

    if (ordenados.length === 0) {
        container.innerHTML = `
            <div class="bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 rounded-2xl text-center py-10 px-4 text-slate-400 dark:text-slate-500 space-y-1">
                <i class="fa-solid fa-clipboard-list text-2xl opacity-50"></i>
                <p class="text-xs font-medium">No hay registros para mostrar.</p>
            </div>`;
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

        const autorTag = r.registradoPor ? `<span class="text-[10px] text-slate-400 dark:text-slate-500 ml-1">• ${r.registradoPor}</span>` : '';
        const syncTag = r.pendienteSync
            ? `<span class="text-[9px] bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 px-1.5 py-0.5 rounded-full font-semibold ml-1"><i class="fa-solid fa-clock"></i> Pendiente</span>`
            : '';
        const btnEliminar = admin
            ? `<button type="button" onclick="eliminarRegistro('${r.id}')" title="Eliminar" aria-label="Eliminar registro" class="tap-btn p-2 rounded-xl bg-slate-50 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/60 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition text-xs">
                   <i class="fa-solid fa-trash"></i>
               </button>`
            : '';

        return `
        <div class="bg-white dark:bg-slate-900 p-3.5 rounded-2xl shadow-sm border ${r.pendienteSync ? 'border-amber-300 dark:border-amber-600/60' : 'border-slate-200/70 dark:border-slate-800'} space-y-2.5">
            <div class="flex justify-between items-start gap-2">
                <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-1">
                        <span class="text-[10px] ${obtenerEstiloServicio(r.tipo)} px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider">${r.tipo}</span>${syncTag}${autorTag}
                    </div>
                    <h4 class="font-bold text-slate-800 dark:text-slate-100 text-xs mt-1.5"><i class="fa-solid fa-calendar text-slate-400 text-[10px] mr-1"></i>${fechaLimpia}${horaTexto}</h4>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <div class="text-right mr-1">
                        <span class="text-lg font-black text-indigo-600 dark:text-indigo-400 tabular-nums">${total}</span>
                        <p class="text-[9px] text-slate-400 dark:text-slate-500 uppercase leading-none">Total</p>
                    </div>
                    <button type="button" onclick="editarRegistro('${r.id}')" title="Editar" aria-label="Editar registro" class="tap-btn p-2 rounded-xl bg-slate-50 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-500/20 text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 transition text-xs">
                        <i class="fa-solid fa-pen"></i>
                    </button>
                    ${btnEliminar}
                </div>
            </div>
            <div class="grid grid-cols-4 gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-center">
                <div class="bg-amber-50/70 dark:bg-amber-500/10 p-1.5 rounded-xl">
                    <span class="text-[9px] text-amber-700 dark:text-amber-300 font-semibold block">Niños</span>
                    <span class="text-xs font-extrabold text-slate-800 dark:text-slate-100 tabular-nums">${r.ninos}</span>
                </div>
                <div class="bg-emerald-50/70 dark:bg-emerald-500/10 p-1.5 rounded-xl">
                    <span class="text-[9px] text-emerald-700 dark:text-emerald-300 font-semibold block">Amigos</span>
                    <span class="text-xs font-extrabold text-slate-800 dark:text-slate-100 tabular-nums">${r.amigos}</span>
                </div>
                <div class="bg-blue-50/70 dark:bg-blue-500/10 p-1.5 rounded-xl">
                    <span class="text-[9px] text-blue-700 dark:text-blue-300 font-semibold block">Hom.</span>
                    <span class="text-xs font-extrabold text-slate-800 dark:text-slate-100 tabular-nums">${r.hombres}</span>
                </div>
                <div class="bg-pink-50/70 dark:bg-pink-500/10 p-1.5 rounded-xl">
                    <span class="text-[9px] text-pink-700 dark:text-pink-300 font-semibold block">Muj.</span>
                    <span class="text-xs font-extrabold text-slate-800 dark:text-slate-100 tabular-nums">${r.mujeres}</span>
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
    const desgloseEl = document.getElementById('desglose-categorias-container');

    if (totalRegs === 0) {
        document.getElementById('stat-promedio').innerText = '0';
        compEl.innerText = 'Sin datos suficientes';
        compEl.className = 'text-xs font-bold text-slate-400';
        document.getElementById('grafico-tendencia-container').innerHTML = `<div class="text-center text-slate-400 text-xs py-14">Sin datos para este filtro</div>`;
        if (desgloseEl) desgloseEl.innerHTML = `<p class="text-slate-400 text-center py-2">Sin datos suficientes</p>`;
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
            compEl.innerHTML = `<i class="fa-solid fa-arrow-trend-up mr-1"></i>+${diff} (${totalUltimo} vs ${totalAnterior})`;
            compEl.className = 'text-xs font-bold text-emerald-600 dark:text-emerald-400';
        } else if (diff < 0) {
            compEl.innerHTML = `<i class="fa-solid fa-arrow-trend-down mr-1"></i>${diff} (${totalUltimo} vs ${totalAnterior})`;
            compEl.className = 'text-xs font-bold text-amber-600 dark:text-amber-400';
        } else {
            compEl.innerText = `Igual (${totalUltimo} vs ${totalAnterior})`;
            compEl.className = 'text-xs font-bold text-slate-600 dark:text-slate-300';
        }
    }

    renderGraficoSVG(filtrados);
    renderDesgloseCategorias(filtrados, sumaTotales);
}

function renderDesgloseCategorias(datos, sumaTotales) {
    const container = document.getElementById('desglose-categorias-container');
    if (!container) return;

    if (sumaTotales === 0) {
        container.innerHTML = `<p class="text-slate-400 text-center py-2">Sin asistentes registrados</p>`;
        return;
    }

    const totalNinos = datos.reduce((acc, r) => acc + (r.ninos || 0), 0);
    const totalAmigos = datos.reduce((acc, r) => acc + (r.amigos || 0), 0);
    const totalHombres = datos.reduce((acc, r) => acc + (r.hombres || 0), 0);
    const totalMujeres = datos.reduce((acc, r) => acc + (r.mujeres || 0), 0);
    const n = datos.length;

    const filas = [
        { nombre: 'Mujeres', total: totalMujeres, color: 'bg-pink-500' },
        { nombre: 'Hombres', total: totalHombres, color: 'bg-blue-500' },
        { nombre: 'Niños', total: totalNinos, color: 'bg-amber-500' },
        { nombre: 'Amigos', total: totalAmigos, color: 'bg-emerald-500' }
    ];

    container.innerHTML = filas.map(f => {
        const pct = Math.round((f.total / sumaTotales) * 100);
        const prom = Math.round(f.total / n);
        return `
            <div class="space-y-1">
                <div class="flex justify-between text-[11px]">
                    <span class="font-semibold text-slate-700 dark:text-slate-200">${f.nombre}</span>
                    <span class="text-slate-500 dark:text-slate-400 tabular-nums">Prom: <strong class="text-slate-800 dark:text-slate-100">${prom}</strong> (${pct}%)</span>
                </div>
                <div class="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div class="h-full ${f.color} rounded-full transition-all duration-300" style="width: ${pct}%"></div>
                </div>
            </div>
        `;
    }).join('');
}

function formatearFechaCorta(fechaStr) {
    if (typeof fechaStr === 'string' && fechaStr.includes('-')) {
        const parts = fechaStr.split('T')[0].split('-');
        if (parts.length === 3) return `${parts[2]}/${parts[1]}`;
    }
    const d = new Date(fechaStr);
    if (!isNaN(d.getTime())) {
        return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    }
    return '';
}

function renderGraficoSVG(datos) {
    const container = document.getElementById('grafico-tendencia-container');
    const ordenados = [...datos].sort((a, b) => new Date(a.fecha) - new Date(b.fecha)).slice(-10);
    if (ordenados.length === 0) return;

    const esOscuro = document.documentElement.classList.contains('dark');
    const strokeColor = esOscuro ? '#818cf8' : '#4f46e5';
    const gridColor = esOscuro ? '#1e293b' : '#e2e8f0';
    const labelColor = esOscuro ? '#94a3b8' : '#64748b';
    const dotBg = esOscuro ? '#0f172a' : '#ffffff';

    const maxVal = Math.max(...ordenados.map(r => r.hombres + r.mujeres + r.ninos + r.amigos), 10);
    const w = 320;
    const h = 165;
    const padX = 24;
    const padTop = 24;
    const padBottom = 26;
    const plotH = h - padTop - padBottom;
    const plotW = w - (padX * 2);

    const puntos = ordenados.map((r, i) => {
        const total = r.hombres + r.mujeres + r.ninos + r.amigos;
        const x = ordenados.length === 1
            ? w / 2
            : padX + (i * (plotW / (ordenados.length - 1)));
        const y = padTop + plotH - ((total / maxVal) * plotH);
        return { x, y, total, label: formatearFechaCorta(r.fecha) };
    });

    const polylinePoints = puntos.map(p => `${p.x},${p.y}`).join(' ');
    const baseLineY = padTop + plotH;
    const areaPoints = puntos.length > 1
        ? `${puntos[0].x},${baseLineY} ${polylinePoints} ${puntos[puntos.length - 1].x},${baseLineY}`
        : '';

    const gridYs = [padTop, padTop + plotH / 2, baseLineY];

    container.innerHTML = `
        <svg viewBox="0 0 ${w} ${h}" class="w-full h-full overflow-visible">
            <defs>
                <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="${strokeColor}" stop-opacity="0.28" />
                    <stop offset="100%" stop-color="${strokeColor}" stop-opacity="0.0" />
                </linearGradient>
            </defs>
            ${gridYs.map(gy => `
                <line x1="${padX}" y1="${gy}" x2="${w - padX}" y2="${gy}" stroke="${gridColor}" stroke-width="1" stroke-dasharray="3 3" />
            `).join('')}
            ${areaPoints ? `<polygon points="${areaPoints}" fill="url(#areaGrad)" />` : ''}
            ${puntos.length > 1 ? `<polyline fill="none" stroke="${strokeColor}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${polylinePoints}" />` : ''}
            ${puntos.map((p, idx) => {
                const mostrarFecha = ordenados.length <= 6 || idx === 0 || idx === puntos.length - 1 || idx % 2 === 0;
                return `
                    <circle cx="${p.x}" cy="${p.y}" r="4" fill="${dotBg}" stroke="${strokeColor}" stroke-width="2.5" />
                    <text x="${p.x}" y="${p.y - 9}" font-size="9" fill="${labelColor}" text-anchor="middle" font-weight="700">${p.total}</text>
                    ${mostrarFecha ? `<text x="${p.x}" y="${h - 6}" font-size="8" fill="${labelColor}" text-anchor="middle">${p.label}</text>` : ''}
                `;
            }).join('')}
        </svg>
    `;
}

// ==========================================
// EXPORTACIÓN LOCAL
// ==========================================
function exportarCSV() {
    if (!esAdmin()) {
        mostrarToast('Solo un Administrador puede exportar a Excel');
        return;
    }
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
