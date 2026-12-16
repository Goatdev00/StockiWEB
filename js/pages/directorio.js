// Archivo: /js/pages/directorio.js
// Controlador del directorio (CRM) del admin: lista de contactos con filtros,
// ficha con bitácora y seguimiento, formulario de alta/edición, categorías y
// exportación a Excel. Los datos pasan por js/api/directorio.js y RLS decide.
import { initLayout, requireAuth } from '../ui/layout.js';
import { supabase } from '../supabaseClient.js';
import { showToast as showToastNow } from '../ui/toast.js';
import { openModal, confirmModal } from '../ui/modal.js';
import { qs, qsa, escapeHtml, setLoading, renderEmptyState } from '../utils/dom.js';
import { formatDate } from '../utils/format.js';
import {
  CONTACT_KINDS,
  CONTACT_STATUSES,
  PRIORITIES,
  ACTIVITY_KINDS,
  IN_PROGRESS_STATUSES,
  CLOSED_STATUSES,
  KIND_LABELS,
  STATUS_LABELS,
  PRIORITY_LABELS,
  ACTIVITY_LABELS,
  MIN_DATE,
  MAX_DATE,
  splitPhoneList,
  newUuid,
  normalizeText,
  slugify,
  parseList,
  normalizePhone,
  formatPhone,
  whatsappUrl,
  telUrl,
  websiteUrl,
  normalizeSocial,
  socialUrl,
  socialLabel,
  mailtoUrl,
  normalizeEmail,
  mapsUrl,
  todayIso,
  formatLocalDate,
  followUpState,
  isFollowUpDue,
  isValidFollowUpDate,
  relativeDays,
  toCsv,
} from '../utils/crm.js';
import {
  isMissingTableError,
  isGoneError,
  isUncertainError,
  fetchCrmCategories,
  createCrmCategory,
  updateCrmCategory,
  deleteCrmCategory,
  fetchContacts,
  fetchContact,
  createContact,
  updateContact,
  setContactCategories,
  updateContactStatus,
  deleteContact,
  fetchActivities,
  addActivity,
  deleteActivity,
} from '../api/directorio.js';

// Pestañas por tipo, sincronizadas con el hash (#proveedores…)
const KIND_TABS = [
  { kind: 'todos', hash: 'todos' },
  { kind: 'cliente', hash: 'clientes' },
  { kind: 'proveedor', hash: 'proveedores' },
  { kind: 'comprador', hash: 'compradores' },
];

const FOLLOW_UP_LABELS = { vencido: 'Vencido', hoy: 'Hoy', pronto: 'Pronto' };

const DATE_HINT = 'Revisa la fecha de seguimiento: escríbela completa, con el año de 4 cifras (entre 2000 y 2099).';

// Teclas que, con el select cerrado, cambian el valor sin abrir la lista
const STEP_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

const WHATSAPP_ICON = `
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="currentColor" d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.64.08-.3-.15-1.26-.47-2.39-1.48-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.61-.92-2.2-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.21 3.07.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.7.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2-1.41.25-.7.25-1.29.18-1.41-.08-.13-.27-.2-.57-.35m-5.42 7.4h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.88 9.89-9.88 2.64 0 5.12 1.03 6.99 2.9a9.82 9.82 0 0 1 2.89 6.99c0 5.45-4.44 9.89-9.88 9.89m8.41-18.3A11.81 11.81 0 0 0 12.05 0C5.5 0 .16 5.34.16 11.89c0 2.1.55 4.14 1.59 5.95L.06 24l6.3-1.65a11.88 11.88 0 0 0 5.68 1.45h.01c6.55 0 11.89-5.34 11.89-11.89a11.82 11.82 0 0 0-3.48-8.41Z"/>
  </svg>`;

const PHONE_ICON = `
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M6.6 3.5 9 3l1.6 4-2 1.3a11 11 0 0 0 5.1 5.1l1.3-2 4 1.6-.5 2.4a2 2 0 0 1-2 1.6A15 15 0 0 1 5 5.5a2 2 0 0 1 1.6-2Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
  </svg>`;

const PIN_ICON = `
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <circle cx="12" cy="10" r="2.3" stroke="currentColor" stroke-width="1.7"/>
  </svg>`;

const state = {
  loaded: false, // hasta cargar (o si falla) no se pinta la lista: se vería "vacío"
  contacts: [],
  categories: [],
  kind: 'todos',
  search: '',
  status: '', // '' | un estado | 'en_proceso' | 'seguimiento'
  category: '', // '' | id de categoría | 'sin_categoria'
  sort: 'seguimiento',
};

// Cambios de estado que se están guardando: id -> { confirmed, wanted }.
// confirmed es el último estado que la base aceptó y wanted el último que se
// eligió: si se elige otro mientras se guarda el anterior, se guarda después
// (gana el último) y nunca se descarta en silencio.
const statusSaves = new Map();

// Escrituras de un mismo contacto, una detrás de otra: el estado, el
// seguimiento, el formulario y el borrado nunca se cruzan camino a la base
const writeQueues = new Map();

function queueWrite(contactId, task) {
  const previous = writeQueues.get(contactId) ?? Promise.resolve();
  // Si la página se vació mientras esperaba su turno, ya no se envía nada
  const result = previous.then(() => (pageWiped ? undefined : task()));
  const tail = result.then(() => {}, () => {});
  writeQueues.set(contactId, tail);
  tail.then(() => {
    if (writeQueues.get(contactId) === tail) writeQueues.delete(contactId);
  });
  return result;
}

// Contactos eliminados en esta pestaña: una respuesta que llegue tarde (un
// cambio de estado, una relectura) no los vuelve a poner en la lista
const deletedIds = new Set();

// Contactos nuevos cuyo guardado quedó en duda y se siguen revisando (id -> nombre):
// «Nuevo contacto» avisa, para no crearlos dos veces
const pendingCreates = new Map();

// Cambios locales por contacto: una relectura pedida antes de un cambio no lo pisa
const revisions = new Map();

function markLocalChange(contactId) {
  revisions.set(contactId, (revisions.get(contactId) ?? 0) + 1);
}

// Relecturas en orden: si dos se cruzan, gana la que se pidió después aunque
// llegue primero (id -> número de la última relectura aplicada)
let readCounter = 0;
const appliedReads = new Map();

function nextRead() {
  readCounter += 1;
  return readCounter;
}

// Aplica una fila leída de la base, salvo que ya se haya aplicado una lectura más nueva
function applyRead(row, read) {
  if (read < (appliedReads.get(row.id) ?? 0)) return false;
  appliedReads.set(row.id, read);
  applyServerContact(row);
  return true;
}

// Qué guardado pidió por última vez cada campo de cada contacto (las categorías
// cuentan como el campo 'category_ids'). Si después se pide guardar el mismo
// campo (desde la tarjeta, la ficha o el formulario), la revisión de fondo de
// un guardado anterior ya no lo juzga: el valor de la base es el del nuevo.
const intents = new Map();

// saving: el guardado todavía no termina (si falla, devuelve sus campos).
// released: falló o no llegó a enviarse: ya no es dueño de nada.
function setIntent(contactId, fields) {
  // Se recuerda quién tenía cada campo: si este guardado falla, se lo devuelve
  const token = { previous: new Map(), saving: true, released: false };
  fields.forEach((field) => {
    const key = `${contactId}:${field}`;
    token.previous.set(key, intents.get(key));
    intents.set(key, token);
  });
  return token;
}

// El guardado terminó (quedó, o no se sabe y lo sigue su propia revisión): se
// queda con sus campos
function settleIntent(token) {
  if (token) token.saving = false;
}

// Un guardado que la base rechazó (o que no llegó a enviarse) no cambió nada:
// cada campo vuelve a quien lo tenía antes. Si era una revisión de fondo, ella
// lo sigue juzgando.
function releaseIntent(token) {
  if (!token) return;
  token.saving = false;
  token.released = true;
  token.previous.forEach((before, key) => {
    if (intents.get(key) !== token) return;
    // Los anteriores que también se devolvieron ya no cuentan
    let holder = before;
    while (holder?.released) holder = holder.previous.get(key);
    if (holder) intents.set(key, holder);
    else intents.delete(key);
  });
}

// Qué le toca a una revisión de fondo de los campos que envió su guardado:
// { stop } si ya no le toca nada (otros guardados, ya terminados, se quedaron
// con todo, o el contacto se eliminó); { wait } si alguno lo tiene un guardado
// que todavía no termina (si falla, se lo devuelve: hay que esperarlo);
// si no, { own }: los campos que siguen siendo suyos.
function watchTurn(contactId, fields, token) {
  if (deletedIds.has(contactId)) return { stop: true };
  const holders = fields.map((field) => intents.get(`${contactId}:${field}`));
  if (holders.some((holder) => holder && holder !== token && holder.saving)) return { wait: true };
  const own = fields.filter((field, index) => holders[index] === token);
  return own.length === 0 ? { stop: true } : { own };
}

// Contactos cuyo estado en pantalla es uno elegido que no se sabe si quedó (se
// perdió la respuesta): el siguiente que se elija se guarda siempre
const unconfirmedStatus = new Set();

// Contactos que se pidió eliminar sin saber si se eliminaron (id -> { name }):
// si otro camino descubre que ya no existen, fue este borrado. Si se vuelve a
// pedir, el objeto es otro: la revisión del intento anterior se calla.
const pendingDeletes = new Map();

// Formularios «Editar datos» abiertos (id del contacto -> { settled, gone }):
// una revisión de fondo les cuenta qué quedó en la base, o que el contacto ya no existe
const openForms = new Map();

// Guardados en camino que no pasan por la cola de cada contacto (categorías,
// borrar una entrada de la bitácora): cuentan al salir de la página aunque su
// ventana ya se haya cerrado
let savesInFlight = 0;

function pickFields(values, fields) {
  return Object.fromEntries(fields.map((field) => [field, values[field]]));
}

// La página se vació (se cerró la sesión o se fue a otra): lo que llegue
// después, como una respuesta que venía en camino, ya no se muestra
let pageWiped = false;
// Al vaciarla se cortan las peticiones que van en camino, y las que se pidan
// después ni salen: si entró otra cuenta, los pasos que le faltaban a un
// guardado (las categorías después del contacto, por ejemplo) no se mandan
// con su sesión
const wipeController = new AbortController();

// Avisos que llegan con la pestaña oculta (una revisión de fondo, una
// respuesta tardía): se muestran al volver a ella, para que no se pierdan
const hiddenToasts = [];

// Un aviso largo se queda más tiempo en pantalla: alcanza a leerse
function toastDuration(message) {
  return Math.min(12000, Math.max(3500, message.length * 55));
}

// Cuándo se pidió por última vez cada aviso a la vista, para no repetirlo en ráfaga
const toastLastAsked = new WeakMap();
const TOAST_BURST_MS = 1000;

function showToast(message, type = 'info') {
  if (pageWiped) return;
  if (document.visibilityState === 'hidden') {
    hiddenToasts.push([message, type]);
    return;
  }
  // Uno igual al último que sigue a la vista no se repite mientras llegue en
  // ráfaga (Escape sostenido, varios clics seguidos). Si pasó un rato desde el
  // anterior, es que volvió a pasar (un reintento que también falló): se cambia
  // por uno nuevo, que dura completo y se anuncia otra vez. Si después salió
  // otro distinto, sí se muestra: el último aviso dice lo más nuevo
  // (Contactado → Interesado → Contactado termina en «Contactado»).
  const now = performance.now();
  const last = document.getElementById('toast-container')?.lastElementChild;
  if (last && last.textContent.trim() === message) {
    const previous = toastLastAsked.get(last) ?? 0;
    toastLastAsked.set(last, now);
    if (now - previous < TOAST_BURST_MS) return;
    last.remove();
  }
  showToastNow(message, type, { duration: toastDuration(message) });
  const shown = document.getElementById('toast-container')?.lastElementChild;
  if (shown) toastLastAsked.set(shown, now);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  hiddenToasts.splice(0).forEach(([message, type]) => showToast(message, type));
});

// Entradas de la bitácora que quedaron en duda (se perdió la respuesta), una
// por contacto: { id, contactId, kind, body, unknown }. Viven fuera de la
// ficha: si se cierra y se vuelve a abrir, un reintento con el mismo texto usa
// el mismo id y la entrada no queda dos veces.
const pendingActivities = new Map();

// Fichas abiertas (id del contacto -> { sync, activitySettled }): se ponen al
// día cuando cambia lo que se sabe del contacto
const openSheets = new Map();

// Mientras se repinta la lista, las tarjetas se reemplazan: el select que tenía
// el foco «sale del campo» sin que el usuario lo haya dejado
let repaintingList = false;

// Una ficha o un formulario no se cierran mientras guardan
const WAIT_SAVING = 'Espera un momento: todavía se está guardando.';

// Tiempo mínimo entre el clic que pide confirmar un borrado y el que lo
// confirma: los dos clics de un doble clic no deben borrar sin preguntar
const CONFIRM_DELAY_MS = 500;

// Un guardado que no responde se corta a los 20 s (el formulario no se puede
// cerrar mientras guarda y no debe quedar trabado). Cortarlo no deshace lo que
// ya hubiera llegado a la base: por eso después se le pregunta si quedó.
const SAVE_TIMEOUT_MS = 20000;
// Lo mismo para releer la base (después de un error o para refrescar la vista)
const RELOAD_TIMEOUT_MS = 10000;

// Señal que se cancela sola a los ms indicados (AbortSignal.timeout falta en
// Safari viejos), o antes si la página se vacía
function timeoutSignal(ms) {
  const controller = new AbortController();
  const wiped = wipeController.signal;
  if (wiped.aborted) {
    controller.abort();
    return controller.signal;
  }
  const onWipe = () => controller.abort();
  wiped.addEventListener('abort', onWipe, { once: true });
  setTimeout(() => {
    wiped.removeEventListener('abort', onWipe);
    controller.abort();
  }, ms);
  return controller.signal;
}

// Largo máximo de Instagram, Facebook y TikTok (igual al CHECK de la base)
const SOCIAL_MAX_LENGTH = 300;
const SOCIAL_FIELDS = [['instagram', 'Instagram'], ['facebook', 'Facebook'], ['tiktok', 'TikTok']];

const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true });

// ---------------------------------------------------------------------------
// Utilidades de presentación
// ---------------------------------------------------------------------------

function findContact(id) {
  return state.contacts.find((contact) => contact.id === id);
}

// Por nombre. Dos nombres que el orden da por iguales («Talla 1» y «Talla 01»)
// van por su slug, que es único: el orden no depende de cómo llegó la lista.
function sortCategories(list) {
  const bySlug = (a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
  return [...list].sort((a, b) => collator.compare(a.name, b.name) || bySlug(a, b));
}

// Las categorías cambian por varios caminos (relecturas, crear, renombrar,
// eliminar): cada cambio sube la versión. Una relectura que empezó antes de un
// cambio ya hecho trae algo más viejo que él y no se aplica.
// Una categoría que sale de la lista (se eliminó, aquí o en otra pestaña o
// dispositivo) deja de figurar en sus contactos: la base ya borró esos vínculos.
// Y no vuelve: una respuesta tardía (la de su creación) no la repone.
let categoriesVersion = 0;
const removedCategories = new Set();
// Categorías que esta pestaña intentó eliminar sin saber si quedó: si después
// salen de la lista, fue ese borrado (no otra pestaña) y se confirma
const deletesInDoubt = new Set();
// Categorías eliminadas desde esta pestaña: de esas no se dice que se
// eliminaron en otra pestaña o dispositivo
const deletedCategories = new Set();
function setCategories(list) {
  const kept = new Set(list.map((category) => category.id));
  const leaving = state.categories.filter((category) => !kept.has(category.id));
  const gone = new Set(leaving.map((category) => category.id));
  state.categories = sortCategories(list);
  categoriesVersion += 1;
  if (gone.size === 0) return;
  gone.forEach((id) => removedCategories.add(id));
  state.contacts = state.contacts.map((contact) => (contact.category_ids.some((id) => gone.has(id))
    ? { ...contact, category_ids: contact.category_ids.filter((id) => !gone.has(id)) }
    : contact));
  leaving.filter((category) => deletesInDoubt.has(category.id)).forEach((category) => {
    deletesInDoubt.delete(category.id);
    deletedCategories.add(category.id);
    showToast(`Sí se eliminó la categoría «${category.name}» (los contactos se conservan).`, 'success');
  });
}

// ¿Dos listas de categorías dicen lo mismo? (sin importar el orden)
function sameCategories(a, b) {
  const byId = (x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0);
  const key = (list) => JSON.stringify(list.map(({ id, name, slug }) => [id, name, slug]).sort(byId));
  return key(a) === key(b);
}

// Relee las categorías de la base y las pasa a la página si cambió algo, salvo
// que mientras se leía haya terminado otro cambio (ese es más nuevo que lo
// leído). Devuelve lo leído: quien la pidió decide con eso si su cambio quedó.
// Lanza el error si no se pudo leer. repaint: opciones para la ventana
// «Categorías» abierta (ver openCategoriesModal).
async function readCategories({ signal, repaint = {} }) {
  const version = categoriesVersion;
  const categories = await fetchCrmCategories({ signal });
  if (!pageWiped && version === categoriesVersion && !sameCategories(state.categories, categories)) {
    setCategories(categories);
    repaintCategories(repaint);
  }
  return categories;
}

// Lo mismo, con límite de tiempo y sin lanzar errores: null si no se pudo leer
async function reloadCategories(repaint = {}) {
  try {
    return await readCategories({ signal: timeoutSignal(RELOAD_TIMEOUT_MS), repaint });
  } catch (error) {
    if (!pageWiped) console.error(error);
    return null;
  }
}

function cardElement(contactId) {
  return qsa('#crm-results [data-contact]').find((card) => card.dataset.contact === contactId) ?? null;
}

// Botón «Ver ficha» de la tarjeta: a donde vuelve el foco al cerrar la ficha
function cardOpenButton(contactId) {
  const card = cardElement(contactId);
  return card ? qs('.btn[data-open-contact]', card) : null;
}

// Al eliminar un contacto su tarjeta desaparece: el foco va a la siguiente (o
// a la anterior, o al buscador si no queda ninguna)
function neighborOpenButton(contactId) {
  const cards = qsa('#crm-results [data-contact]');
  const index = cards.findIndex((card) => card.dataset.contact === contactId);
  const neighbor = index === -1 ? null : cards[index + 1] ?? cards[index - 1] ?? null;
  return (neighbor && qs('.btn[data-open-contact]', neighbor)) ?? qs('#crm-search');
}

function categoryNames(contact) {
  return state.categories
    .filter((category) => contact.category_ids.includes(category.id))
    .map((category) => category.name);
}

function statusOptionsHtml(selected) {
  return CONTACT_STATUSES
    .map((status) => `<option value="${status.value}"${status.value === selected ? ' selected' : ''}>${status.label}</option>`)
    .join('');
}

function optionsHtml(list, selected) {
  return list
    .map((item) => `<option value="${item.value}"${item.value === selected ? ' selected' : ''}>${escapeHtml(item.label)}</option>`)
    .join('');
}

function kindBadgeHtml(kind) {
  return `<span class="crm-badge crm-badge--${escapeHtml(kind)}">${escapeHtml(KIND_LABELS[kind] ?? kind)}</span>`;
}

function chipsHtml(items, modifier = '') {
  if (items.length === 0) return '';
  return `<ul class="crm-chips">${items
    .map((item) => `<li class="crm-chip${modifier ? ` crm-chip--${modifier}` : ''}">${escapeHtml(item)}</li>`)
    .join('')}</ul>`;
}

// "Cra. 00 # 00-00 · C.C. Ejemplo · Local 000 · Centro"
function locationText(contact) {
  return [contact.address, contact.mall, contact.unit, contact.sector]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join(' · ');
}

function followUpHtml(contact) {
  if (!contact.next_step && !contact.follow_up_on) return '';
  const followState = CLOSED_STATUSES.includes(contact.status) ? '' : followUpState(contact.follow_up_on);
  const badge = FOLLOW_UP_LABELS[followState]
    ? ` <span class="crm-due crm-due--${followState}">${FOLLOW_UP_LABELS[followState]}</span>`
    : '';
  const date = contact.follow_up_on ? `<span class="crm-follow__date">${escapeHtml(formatLocalDate(contact.follow_up_on))}</span>` : '';
  const step = contact.next_step ? `<span class="crm-follow__step">${escapeHtml(contact.next_step)}</span>` : '';
  return `
    <p class="crm-follow">
      <span class="crm-follow__label">Próximo paso:</span>
      ${step}${step && date ? ' · ' : ''}${date}${badge}
    </p>`;
}

// Enlaces de un teléfono: el número llama; si es celular, botón de WhatsApp
function phoneLinksHtml(phone, { compact = false } = {}) {
  const tel = telUrl(phone);
  const whatsapp = whatsappUrl(phone);
  const shown = escapeHtml(formatPhone(phone));
  const number = tel
    ? `<a class="crm-phone__number" href="${escapeHtml(tel)}" aria-label="Llamar al ${shown}">${PHONE_ICON}<span>${shown}</span></a>`
    : `<span class="crm-phone__number">${PHONE_ICON}<span>${shown}</span></span>`;
  const whatsappLink = whatsapp
    ? `<a class="crm-whatsapp" href="${escapeHtml(whatsapp)}" target="_blank" rel="noopener noreferrer"
          aria-label="Escribir por WhatsApp al ${shown}">${WHATSAPP_ICON}<span${compact ? ' class="visually-hidden"' : ''}>WhatsApp</span></a>`
    : '';
  return `<li class="crm-phone">${number}${whatsappLink}</li>`;
}

// Mientras se guarda, el botón no se deshabilita (perdería el foco): se marca
// como ocupado y el formulario ignora los envíos repetidos
function setBusy(form, button, busy) {
  form.dataset.busy = String(busy);
  button.setAttribute('aria-disabled', String(busy));
}

function isBusy(element) {
  return element.dataset.busy === 'true';
}

// ---------------------------------------------------------------------------
// Foco: el repintado reemplaza tarjetas y botones del resumen. Se recuerda
// cuál tenía el foco para devolvérselo a su equivalente (o al buscador si ya
// no está, por ejemplo porque un filtro lo ocultó).
// ---------------------------------------------------------------------------

function focusablesIn(container) {
  return qsa('a[href], button, select', container);
}

// Lo que identifica a un control de la tarjeta aunque cambie de posición
function controlRole(control) {
  if (control.matches('[data-status-contact]')) return 'status';
  if (control.matches('.crm-card__open')) return 'name';
  if (control.matches('[data-open-contact]')) return 'open';
  if (control.matches('a[href]')) return `link:${control.getAttribute('href')}`;
  return null;
}

// Los enlaces con este destino, en orden (dos WhatsApp al mismo número, con y
// sin extensión, comparten destino: se distinguen por cuál era)
function sameHrefLinks(container, href) {
  return href === null ? [] : qsa('a[href]', container).filter((link) => link.getAttribute('href') === href);
}

// El foco pasa a otro control porque el que lo tenía ya no está: se lleva a
// la vista, para que quien usa el teclado sepa dónde quedó
function moveFocus(target) {
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'nearest' });
}

function focusSnapshot() {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return null;
  const stat = active.closest('#crm-summary [data-status-filter]');
  if (stat) return { stat: stat.dataset.statusFilter };
  const card = active.closest('#crm-results [data-contact]');
  if (!card) return null;
  const controls = focusablesIn(card);
  const role = controlRole(active);
  const snapshot = {
    contactId: card.dataset.contact,
    // Qué control era: la tarjeta nueva puede traer más o menos enlaces antes que
    // él. occurrence: cuál de los que tienen ese mismo papel (el primero, el segundo…)
    role,
    occurrence: role ? controls.filter((control) => controlRole(control) === role).indexOf(active) : -1,
    index: controls.indexOf(active),
  };
  // Un estado elegido con las flechas que todavía no se guarda (ver
  // statusSelectKeydown): el select nuevo lo conserva, igual de pendiente
  if (active.matches('[data-status-contact]') && active.dataset.pending === 'true') snapshot.pendingStatus = active.value;
  return snapshot;
}

function restoreFocus(snapshot) {
  if (!snapshot) return;
  const active = document.activeElement;
  if (active && active !== document.body) return; // el foco sigue en un elemento vivo
  let target = null;
  if (snapshot.stat !== undefined) {
    target = qsa('#crm-summary [data-status-filter]').find((button) => button.dataset.statusFilter === snapshot.stat);
  } else {
    const card = cardElement(snapshot.contactId);
    if (card) {
      const controls = focusablesIn(card);
      const sameRole = snapshot.role ? controls.filter((control) => controlRole(control) === snapshot.role) : [];
      target = sameRole[snapshot.occurrence] ?? sameRole[0]
        ?? controls[snapshot.index]
        ?? qs('[data-open-contact]', card);
    }
    if (snapshot.pendingStatus !== undefined && target?.matches('[data-status-contact]')) {
      target.value = snapshot.pendingStatus;
      target.dataset.pending = 'true';
    }
  }
  // Sin mover la página: quien siguió bajando por la lista no vuelve arriba de golpe
  (target ?? qs('#crm-search')).focus({ preventScroll: true });
}

// ---------------------------------------------------------------------------
// Filtros
// ---------------------------------------------------------------------------

function searchText(contact) {
  return normalizeText([
    contact.business_name, contact.legal_name, contact.contact_name, contact.contact_role,
    contact.description, contact.email, contact.website, contact.instagram, contact.facebook,
    contact.tiktok, contact.address, contact.mall, contact.unit, contact.sector, contact.city,
    contact.source, contact.next_step, contact.notes,
    ...contact.tags, ...categoryNames(contact), ...contact.phones.map(formatPhone),
  ].join(' '));
}

function matchesSearch(contact) {
  const query = normalizeText(state.search);
  if (!query) return true;
  const haystack = searchText(contact);
  // Todas las palabras deben aparecer, en cualquier orden
  if (query.split(/\s+/).every((word) => haystack.includes(word))) return true;
  // Si se buscó un número ("3000000000", "300 000" o "300-000"), se comparan
  // solo los dígitos. Con letras no: "Calle 3102" no debe encontrar teléfonos con "3102".
  if (!/^[\d\s()+.-]+$/.test(state.search.trim())) return false;
  const digits = state.search.replace(/\D/g, '');
  return digits.length >= 3 && contact.phones.some((phone) => phone.replace(/\D/g, '').includes(digits));
}

function matchesStatus(contact, statusFilter) {
  if (!statusFilter) return true;
  if (statusFilter === 'en_proceso') return IN_PROGRESS_STATUSES.includes(contact.status);
  if (statusFilter === 'seguimiento') return isFollowUpDue(contact);
  return contact.status === statusFilter;
}

function matchesCategory(contact) {
  if (!state.category) return true;
  if (state.category === 'sin_categoria') return contact.category_ids.length === 0;
  return contact.category_ids.includes(state.category);
}

function inCurrentKind(contact) {
  return state.kind === 'todos' || contact.kind === state.kind;
}

function filteredContacts() {
  const list = state.contacts.filter(
    (contact) => inCurrentKind(contact) && matchesStatus(contact, state.status)
      && matchesCategory(contact) && matchesSearch(contact)
  );
  const byName = (a, b) => collator.compare(a.business_name, b.business_name);
  if (state.sort === 'nombre') return list.sort(byName);
  if (state.sort === 'recientes') {
    return list.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at) || byName(a, b));
  }
  // Próximo seguimiento: fechas más cercanas (o vencidas) arriba, sin fecha
  // después y los descartados al final
  return list.sort((a, b) => {
    const closedA = CLOSED_STATUSES.includes(a.status);
    const closedB = CLOSED_STATUSES.includes(b.status);
    if (closedA !== closedB) return closedA ? 1 : -1;
    const dateA = a.follow_up_on || '9999-12-31';
    const dateB = b.follow_up_on || '9999-12-31';
    return dateA.localeCompare(dateB) || byName(a, b);
  });
}

function hasActiveFilters() {
  return Boolean(state.search.trim() || state.status || state.category);
}

// ---------------------------------------------------------------------------
// Render de la página
// ---------------------------------------------------------------------------

function renderSummary() {
  const pool = state.contacts.filter(inCurrentKind);
  const count = (statusFilter) => pool.filter((contact) => matchesStatus(contact, statusFilter)).length;
  const due = count('seguimiento');
  const items = [
    { filter: '', label: 'Contactos', value: pool.length },
    { filter: 'por_contactar', label: 'Por contactar', value: count('por_contactar') },
    { filter: 'en_proceso', label: 'En conversación', value: count('en_proceso') },
    { filter: 'activo', label: 'Activos', value: count('activo') },
    { filter: 'seguimiento', label: 'Seguimientos pendientes', value: due, alert: due > 0 },
  ];
  qs('#crm-summary').innerHTML = items
    .map((item) => {
      const active = state.status === item.filter;
      return `
        <button class="card crm-stat${active ? ' crm-stat--active' : ''}${item.alert ? ' crm-stat--alert' : ''}"
                type="button" data-status-filter="${item.filter}" aria-pressed="${active}">
          <span class="crm-stat__value">${item.value}</span>
          <span class="crm-stat__label">${item.label}</span>
        </button>`;
    })
    .join('');
}

function renderTabs() {
  KIND_TABS.forEach(({ kind }) => {
    const tab = qs(`[data-kind="${kind}"]`);
    if (!tab) return;
    const total = kind === 'todos'
      ? state.contacts.length
      : state.contacts.filter((contact) => contact.kind === kind).length;
    const label = kind === 'todos' ? 'Todos' : CONTACT_KINDS.find((item) => item.value === kind).plural;
    tab.innerHTML = `${label} <span class="crm-tab-count">${total}</span>`;
    const active = kind === state.kind;
    tab.classList.toggle('tabs__tab--active', active);
    tab.setAttribute('aria-selected', String(active));
    if (active) qs('#crm-results').setAttribute('aria-labelledby', tab.id);
  });
}

function renderFilterOptions() {
  const statusSelect = qs('#crm-status-filter');
  statusSelect.innerHTML = `
    <option value="">Todos los estados</option>
    <option value="en_proceso">En conversación (contactado, interesado o negociando)</option>
    <option value="seguimiento">Seguimiento para hoy o vencido</option>
    <optgroup label="Estado exacto">${statusOptionsHtml('')}</optgroup>`;
  statusSelect.value = state.status;

  const pool = state.contacts.filter(inCurrentKind);
  const categorySelect = qs('#crm-category-filter');
  // Si la categoría filtrada se borró, el filtro vuelve a "todas"
  if (state.category && state.category !== 'sin_categoria'
      && !state.categories.some((category) => category.id === state.category)) {
    state.category = '';
  }
  const uncategorized = pool.filter((contact) => contact.category_ids.length === 0).length;
  categorySelect.innerHTML = `
    <option value="">Todas las categorías</option>
    ${state.categories
      .map((category) => {
        const total = pool.filter((contact) => contact.category_ids.includes(category.id)).length;
        return `<option value="${escapeHtml(category.id)}">${escapeHtml(category.name)} (${total})</option>`;
      })
      .join('')}
    <option value="sin_categoria">Sin categoría (${uncategorized})</option>`;
  categorySelect.value = state.category;
}

function contactCardHtml(contact) {
  const name = escapeHtml(contact.business_name);
  const person = [contact.contact_name, contact.contact_role].filter(Boolean).join(' · ');
  const location = locationText(contact);
  const phones = contact.phones.slice(0, 3).map((phone) => phoneLinksHtml(phone, { compact: true })).join('');
  const morePhones = contact.phones.length > 3
    ? `<li class="crm-phone crm-phone--more">+${contact.phones.length - 3} más en la ficha</li>`
    : '';
  const lastContact = contact.last_contact_at
    ? `<p class="crm-card__meta">Último contacto: ${escapeHtml(relativeDays(contact.last_contact_at))}</p>`
    : '';
  return `
    <article class="card crm-card crm-card--${escapeHtml(contact.status)}" data-contact="${escapeHtml(contact.id)}">
      <div class="crm-card__head">
        <h2 class="crm-card__name">
          <button class="crm-card__open" type="button" data-open-contact="${escapeHtml(contact.id)}">${name}</button>
        </h2>
        <div class="crm-card__badges">
          ${kindBadgeHtml(contact.kind)}
          ${contact.priority === 'alta' ? '<span class="crm-badge crm-badge--alta">Prioridad alta</span>' : ''}
        </div>
      </div>
      ${person ? `<p class="crm-card__person">${escapeHtml(person)}</p>` : ''}
      ${contact.description ? `<p class="crm-card__description">${escapeHtml(contact.description)}</p>` : ''}
      ${chipsHtml(categoryNames(contact))}
      ${phones || morePhones ? `<ul class="crm-phones">${phones}${morePhones}</ul>` : ''}
      ${location ? `<p class="crm-card__location">${PIN_ICON}<span>${escapeHtml(location)}</span></p>` : ''}
      ${followUpHtml(contact)}
      ${lastContact}
      <div class="crm-card__footer">
        <label class="visually-hidden" for="status-${escapeHtml(contact.id)}">Estado de ${name}</label>
        <select class="form-field__select crm-status-select crm-status-select--${escapeHtml(contact.status)}"
                id="status-${escapeHtml(contact.id)}" data-status-contact="${escapeHtml(contact.id)}">
          ${statusOptionsHtml(contact.status)}
        </select>
        <button class="btn btn--secondary btn--small" type="button" data-open-contact="${escapeHtml(contact.id)}">Ver ficha</button>
      </div>
    </article>`;
}

// Mientras se reemplazan las tarjetas, el select que tenía el foco lo pierde
// sin que el usuario haya salido de él: eso no guarda el estado pendiente
function paintList() {
  repaintingList = true;
  try {
    paintCards();
  } finally {
    repaintingList = false;
  }
}

// Con qué HTML se pintó cada tarjeta (para saber si cambió)
const cardMarkup = new WeakMap();

function paintCards() {
  const container = qs('#crm-results');
  const contacts = filteredContacts();
  const pool = state.contacts.filter(inCurrentKind).length;
  const noun = pool === 1 ? 'contacto' : 'contactos';
  qs('#crm-count').textContent = contacts.length === pool
    ? `${pool} ${noun}`
    : `Mostrando ${contacts.length} de ${pool} ${noun}`;
  qs('#clear-filters-button').hidden = !hasActiveFilters();

  if (state.contacts.length === 0) {
    renderEmptyState(container, {
      title: 'Tu directorio está vacío',
      text: 'Agrega tu primer cliente, proveedor o comprador con el botón «Nuevo contacto».',
    });
    return;
  }
  if (contacts.length === 0) {
    if (pool === 0 && state.kind !== 'todos') {
      const plural = CONTACT_KINDS.find((item) => item.value === state.kind).plural.toLowerCase();
      renderEmptyState(container, {
        title: `Aún no tienes ${plural}`,
        text: 'Agrégalos con el botón «Nuevo contacto».',
      });
      return;
    }
    renderEmptyState(container, {
      title: 'Ningún contacto coincide',
      text: 'Prueba con otra búsqueda o quita los filtros.',
    });
    return;
  }
  let grid = qs(':scope > .crm-grid', container);
  if (!grid) {
    container.innerHTML = '<div class="crm-grid"></div>';
    grid = container.firstElementChild;
  }
  // Solo se reemplazan las tarjetas que cambiaron: las demás se quedan como
  // están (no pierden el foco ni cierran la lista de estados que esté abierta)
  const wanted = new Set(contacts.map((contact) => contact.id));
  [...grid.children].forEach((card) => {
    if (!wanted.has(card.dataset.contact)) card.remove();
  });
  const painted = new Map([...grid.children].map((card) => [card.dataset.contact, card]));
  const cards = contacts.map((contact) => {
    const markup = contactCardHtml(contact);
    const card = painted.get(contact.id);
    if (card && cardMarkup.get(card) === markup) return card;
    const holder = document.createElement('div');
    holder.innerHTML = markup;
    const fresh = holder.firstElementChild;
    cardMarkup.set(fresh, markup);
    card?.replaceWith(fresh);
    return fresh;
  });
  // Se ordenan alrededor de la tarjeta que tiene el foco, sin moverla: moverla
  // le quitaría el foco (y cerraría su lista de estados si está abierta)
  const active = document.activeElement;
  let anchor = cards.findIndex((card) => card.contains(active));
  if (anchor === -1) anchor = cards.findIndex((card) => card.isConnected);
  if (anchor === -1) {
    grid.append(...cards);
    return;
  }
  for (let index = anchor - 1; index >= 0; index -= 1) {
    if (cards[index].nextElementSibling !== cards[index + 1]) grid.insertBefore(cards[index], cards[index + 1]);
  }
  for (let index = anchor + 1; index < cards.length; index += 1) {
    if (cards[index - 1].nextElementSibling !== cards[index]) cards[index - 1].after(cards[index]);
  }
}


function renderList() {
  if (!state.loaded) return;
  const focus = focusSnapshot();
  paintList();
  restoreFocus(focus);
}

function renderAll() {
  if (!state.loaded) return;
  const focus = focusSnapshot();
  renderSummary();
  renderTabs();
  renderFilterOptions();
  paintList();
  restoreFocus(focus);
  openSheets.forEach((sheet) => sheet.sync());
}

// ¿La lista muestra este contacto con los filtros actuales?
function isListed(contactId) {
  return filteredContacts().some((contact) => contact.id === contactId);
}

// ---------------------------------------------------------------------------
// Guardar y releer
// ---------------------------------------------------------------------------

function replaceContact(updated) {
  if (pageWiped || deletedIds.has(updated.id)) return;
  const index = state.contacts.findIndex((contact) => contact.id === updated.id);
  if (index === -1) state.contacts.push(updated);
  else state.contacts[index] = updated;
}

// Lo que llega de la base, sin perder un cambio de estado que aún se guarda
function applyServerContact(row) {
  const pending = statusSaves.get(row.id);
  // Sin un cambio de estado en camino, la lista muestra el estado de la base
  if (!pending) unconfirmedStatus.delete(row.id);
  replaceContact(pending ? { ...row, status: pending.wanted } : row);
}

function forgetContact(contactId) {
  deletedIds.add(contactId);
  statusSaves.delete(contactId);
  unconfirmedStatus.delete(contactId);
  pendingDeletes.delete(contactId);
  state.contacts = state.contacts.filter((contact) => contact.id !== contactId);
  // Su ficha y su «Editar datos», si están abiertos, se cierran (con las
  // preguntas que tengan encima): ya no hay nada que hacer en ellos
  openSheets.get(contactId)?.gone();
  openForms.get(contactId)?.gone();
}

// El contacto ya no está en la base: lo eliminó un borrado de esta pestaña que
// había quedado en duda, o se eliminó en otra pestaña o dispositivo. Se avisa
// una sola vez: si otro camino ya lo descubrió (una revisión de fondo, un
// cambio que venía en camino), no se repite.
function contactVanished(contactId) {
  if (deletedIds.has(contactId)) return;
  const pending = pendingDeletes.get(contactId);
  const name = findContact(contactId)?.business_name ?? pending?.name;
  forgetContact(contactId);
  renderAll();
  if (pending) {
    // Con el borrado todavía en camino, es lo mismo que su respuesta diría
    showToast(pending.inFlight ? 'Contacto eliminado' : `«${name}» sí quedó eliminado.`, 'success');
    return;
  }
  showToast(name
    ? `«${name}» ya no existe: se eliminó en otra pestaña o dispositivo.`
    : 'Ese contacto ya no existe: se eliminó en otra pestaña o dispositivo.', 'warning');
}

// Relee un contacto después de guardarlo. Si la relectura falla, lo guardado
// sigue guardado: solo se avisa que la vista puede estar desactualizada (salvo
// con quiet, cuando no se guardó nada y no hay nada que avisar).
async function refreshContact(contactId, { quiet = false } = {}) {
  const revision = revisions.get(contactId) ?? 0;
  const read = nextRead();
  try {
    const fresh = await fetchContact(contactId, { signal: timeoutSignal(RELOAD_TIMEOUT_MS) });
    // Si mientras tanto hubo otro cambio local, esta respuesta ya es vieja:
    // ese cambio pide su propia relectura
    if ((revisions.get(contactId) ?? 0) === revision) applyRead(fresh, read);
    return true;
  } catch (error) {
    if (deletedIds.has(contactId)) return false;
    if (isGoneError(error)) {
      contactVanished(contactId);
      return false;
    }
    console.error(error);
    if (!quiet) showToast('Se guardó, pero no se pudo actualizar la vista. Recarga la página para ver los cambios.', 'warning');
    return false;
  } finally {
    renderAll();
  }
}

// ¿Están en la fila leída de la base los valores que se enviaron?
function storedMatches(fresh, changes) {
  return Object.entries(changes)
    .every(([key, value]) => JSON.stringify(fresh[key] ?? null) === JSON.stringify(value ?? null));
}

// Sin respuesta de la base (se cortó por tiempo o falló la red): se le pregunta
// si el cambio alcanzó a quedar. 'saved' | 'failed' | 'gone' | 'unknown'.
// Corre en la fila de escrituras del contacto: lo leído es lo más nuevo y una
// relectura pedida antes ya no lo pisa.
async function checkSaved(contactId, matches) {
  const read = nextRead();
  try {
    const fresh = await fetchContact(contactId, { signal: timeoutSignal(RELOAD_TIMEOUT_MS) });
    markLocalChange(contactId);
    applyRead(fresh, read);
    renderAll();
    return { outcome: matches(fresh) ? 'saved' : 'failed', fresh };
  } catch (error) {
    if (isGoneError(error)) return { outcome: 'gone' };
    console.error(error);
    return { outcome: 'unknown' };
  }
}

// Guarda unos campos del contacto con límite de tiempo (el seguimiento de la ficha)
async function writeFields(contactId, changes) {
  try {
    await updateContact(contactId, changes, { signal: timeoutSignal(SAVE_TIMEOUT_MS) });
    return { outcome: 'saved' };
  } catch (error) {
    if (isGoneError(error)) return { outcome: 'gone' };
    console.error(error);
    if (!isUncertainError(error)) return { outcome: 'failed' };
    return checkSaved(contactId, (fresh) => storedMatches(fresh, changes));
  }
}

// Una vez guardado, lo que se escribió en otro campo mientras tanto no se toca
function focusIfIdle(target, ...owners) {
  const active = document.activeElement;
  if (!active || active === document.body || owners.some((owner) => owner?.contains(active))) target.focus();
}

// ---------------------------------------------------------------------------
// Revisión en segundo plano: un guardado se quedó sin respuesta y no se pudo
// confirmar si llegó. Se le sigue preguntando a la base hasta saberlo, y se
// avisa en cuanto se sepa (quedó o no quedó).
// ---------------------------------------------------------------------------

// La primera vez a los 2 s y después cada 10 s. Desde el sexto intento ya no
// puede llegar nada que viniera en camino: lo que se lea decide. Sin conexión
// se sigue intentando cada 30 s, el tiempo que haga falta.
const WATCH_DELAYS_MS = [2000, 10000, 10000, 10000, 10000, 10000];
const WATCH_RETRY_MS = 30000;

// Revisiones de fondo que todavía no terminan (salir de la página las
// cortaría). moot() dice si a una ya no le queda nada por decidir (un guardado
// posterior se quedó con todo, el contacto ya se eliminó…): esa ya no cuenta,
// aunque se cierre recién en su siguiente vuelta.
const runningWatchers = new Set();

// ¿Alguna revisión de fondo todavía tiene algo por decidir?
function watchersPending() {
  return [...runningWatchers].some((watcher) => {
    try {
      return !watcher.moot();
    } catch {
      return true;
    }
  });
}

// read() lee de la base. settle(lectura, final) y onError(error, final)
// devuelven true cuando ya no hay que seguir revisando.
function watchInBackground({ read, settle, onError, moot = () => false }) {
  let attempt = 0;
  const watcher = { moot };
  runningWatchers.add(watcher);
  const schedule = () => setTimeout(check, WATCH_DELAYS_MS[attempt] ?? WATCH_RETRY_MS);
  // done() dice si terminó; si lanza un error, también se da por terminada
  const continueUnless = (done) => {
    let finished = true;
    try {
      finished = done();
    } finally {
      if (finished) runningWatchers.delete(watcher);
      else schedule();
    }
  };
  async function check() {
    if (pageWiped) return;
    const final = attempt >= WATCH_DELAYS_MS.length - 1;
    attempt += 1;
    let result;
    try {
      result = await read();
    } catch (error) {
      if (pageWiped) return;
      continueUnless(() => {
        const done = onError(error, final);
        if (!done && !isGoneError(error)) console.error(error);
        return done;
      });
      return;
    }
    if (pageWiped) return;
    continueUnless(() => settle(result, final));
  }
  schedule();
}

// Lee el contacto para una revisión. Lo leído se muestra después con showWatched.
async function readWatched(contactId) {
  const revision = revisions.get(contactId) ?? 0;
  const read = nextRead();
  const fresh = await fetchContact(contactId, { signal: timeoutSignal(RELOAD_TIMEOUT_MS) });
  return { fresh, read, revision };
}

// Lo leído pasa a la lista, salvo que mientras tanto haya un cambio local más
// nuevo (ese cambio trae su propia relectura)
function showWatched({ fresh, read, revision }) {
  if ((revisions.get(fresh.id) ?? 0) !== revision) return;
  if (applyRead(fresh, read)) renderAll();
}

// Al leer, ¿el contacto ya no existe? Si se estaba revisando otra cosa de él, se avisa
function vanishedWhileWatching(contactId, error) {
  if (!isGoneError(error)) return false;
  if (!deletedIds.has(contactId)) contactVanished(contactId);
  return true;
}

// Un formulario se cerró sin saber si su último guardado quedó. Si era un
// contacto nuevo, «Nuevo contacto» avisa mientras tanto (para no crearlo dos veces).
function watchFormSave(contactId, { isNew, sent, intent }) {
  const name = sent.changes.business_name ?? findContact(contactId)?.business_name ?? '';
  if (isNew) pendingCreates.set(contactId, name);
  const done = () => {
    pendingCreates.delete(contactId);
    return true;
  };
  // Lo enviado que ningún guardado posterior volvió a cambiar: solo eso se juzga
  const fields = [...Object.keys(sent.changes), ...(sent.categoriesChanged ? ['category_ids'] : [])];
  watchInBackground({
    read: () => readWatched(contactId),
    moot: () => watchTurn(contactId, fields, intent).stop === true,
    settle: (result, final) => {
      const turn = watchTurn(contactId, fields, intent);
      if (turn.stop) return done();
      if (turn.wait) return false;
      const { fresh } = result;
      // Si ya existe, se muestra aunque falte algo: así es como está en la base
      showWatched(result);
      const fieldsLanded = storedMatches(fresh, pickFields(sent.changes, turn.own.filter((field) => field !== 'category_ids')));
      // Una categoría que se eliminó después (en «Categorías») ya no puede estar
      const wantedCategories = sent.categoryIds.filter((id) => state.categories.some((category) => category.id === id));
      const categoriesLanded = !turn.own.includes('category_ids') || sameIds(fresh.category_ids, wantedCategories);
      if (fieldsLanded && categoriesLanded) {
        if (!isNew) {
          showToast(`Los cambios de «${fresh.business_name}» sí quedaron guardados.`, 'success');
        } else {
          const hidden = isListed(contactId) ? '' : ' (los filtros actuales lo ocultan de la lista)';
          showToast(`«${fresh.business_name}» sí quedó guardado en el directorio${hidden}.`, 'success');
        }
        return done();
      }
      if (!final) return false;
      if (!isNew) {
        // Si se enviaron datos y categorías y quedó solo una de las dos cosas, se dice cuál
        const sentFields = turn.own.some((field) => field !== 'category_ids');
        const sentCategories = turn.own.includes('category_ids');
        if (sentFields && sentCategories && fieldsLanded) {
          // (pudieron ser categorías marcadas o quitadas: se pide revisarlas, no marcarlas)
          showToast(`Los datos de «${fresh.business_name}» sí quedaron guardados, pero sus categorías no quedaron como las dejaste: revísalas con «Editar datos».`, 'warning');
        } else if (sentFields && sentCategories && categoriesLanded) {
          showToast(`Las categorías de «${fresh.business_name}» sí quedaron guardadas, pero sus demás cambios no: vuelve a hacerlos con «Editar datos».`, 'warning');
        } else {
          showToast(`Los cambios de «${fresh.business_name}» no alcanzaron a guardarse: vuelve a hacerlos con «Editar datos».`, 'warning');
        }
      } else {
        let missing = 'sus categorías';
        if (!fieldsLanded) missing = categoriesLanded ? 'tus últimos cambios' : 'tus últimos cambios ni sus categorías';
        showToast(`«${fresh.business_name}» quedó creado, pero sin ${missing}: ábrelo para revisarlo.`, 'warning');
      }
      return done();
    },
    onError: (error, final) => {
      const turn = watchTurn(contactId, fields, intent);
      if (turn.stop) return done();
      if (turn.wait || !isGoneError(error)) return false;
      if (!isNew) {
        vanishedWhileWatching(contactId, error);
        return done();
      }
      // Un contacto nuevo que todavía no aparece: puede venir en camino
      if (!final) return false;
      showToast(`«${name}» no alcanzó a crearse. Puedes crearlo otra vez.`, 'warning');
      return done();
    },
  });
}

// Un cambio de estado sin respuesta: la lista sigue mostrando el elegido hasta saberlo
function watchStatus(contactId, status, intent) {
  watchInBackground({
    read: () => readWatched(contactId),
    moot: () => watchTurn(contactId, ['status'], intent).stop === true,
    settle: (result, final) => {
      const turn = watchTurn(contactId, ['status'], intent);
      if (turn.stop) return true;
      if (turn.wait) return false;
      const { fresh } = result;
      const landed = fresh.status === status;
      if (!landed && !final) return false;
      showWatched(result);
      // Un «Editar datos» abierto se compara desde ahora con lo que hay en la base
      openForms.get(contactId)?.settled(fresh, ['status']);
      if (landed) showToast(`El estado de ${fresh.business_name} sí quedó en «${STATUS_LABELS[status]}».`, 'success');
      else showToast(`El estado de ${fresh.business_name} no cambió: sigue en «${STATUS_LABELS[fresh.status] ?? fresh.status}».`, 'warning');
      return true;
    },
    onError: (error) => {
      const turn = watchTurn(contactId, ['status'], intent);
      if (turn.stop) return true;
      return !turn.wait && vanishedWhileWatching(contactId, error);
    },
  });
}

// El seguimiento de la ficha sin respuesta: se muestra lo enviado hasta saberlo.
// Mientras tanto intent.followUpInDoubt marca esos campos como en duda, también
// para una ficha que se cierre y se vuelva a abrir: esa muestra lo enviado
// (intent.followUpSent) y un reintento lo reenvía.
function watchFollowUp(contactId, changes, intent) {
  const fields = Object.keys(changes);
  const finish = () => {
    intent.followUpInDoubt = false;
    return true;
  };
  watchInBackground({
    read: () => readWatched(contactId),
    moot: () => watchTurn(contactId, fields, intent).stop === true,
    settle: (result, final) => {
      const turn = watchTurn(contactId, fields, intent);
      if (turn.stop) return finish();
      if (turn.wait) return false;
      const { fresh } = result;
      // Lo enviado que ningún guardado posterior volvió a cambiar: solo eso se juzga
      const own = pickFields(changes, turn.own);
      const landed = storedMatches(fresh, own);
      if (!landed && !final) return false;
      finish();
      showWatched(result);
      // Un «Editar datos» abierto se compara desde ahora con lo que hay en la
      // base, y la ficha abierta deja de tener esos campos en duda (si no
      // quedaron, lo que siga escrito en ella queda como algo por guardar)
      openForms.get(contactId)?.settled(fresh, Object.keys(own));
      const kept = openSheets.get(contactId)?.followUpSettled(Object.keys(own), landed, fresh) ?? false;
      if (landed) showToast(`El seguimiento de ${fresh.business_name} sí quedó guardado.`, 'success');
      else if (kept) showToast(`El seguimiento de ${fresh.business_name} no alcanzó a guardarse. Lo que escribiste sigue en su ficha: pulsa «Guardar seguimiento».`, 'warning');
      else showToast(`El seguimiento de ${fresh.business_name} no alcanzó a guardarse: vuelve a escribirlo en su ficha.`, 'warning');
      return true;
    },
    onError: (error) => {
      const turn = watchTurn(contactId, fields, intent);
      if (turn.stop) return finish();
      return !turn.wait && vanishedWhileWatching(contactId, error) && finish();
    },
  });
}

// Un contacto que se pidió eliminar sin respuesta: sigue en la lista hasta saberlo.
// Si otro camino descubre antes que ya no existe, ese avisa que sí se eliminó.
function watchDelete(contactId, name) {
  const mine = { name };
  pendingDeletes.set(contactId, mine);
  // Ya no le toca decidir si se supo que se eliminó, o si un intento posterior
  // (que ya terminó) se quedó con el registro
  const moot = () => {
    if (deletedIds.has(contactId)) return true;
    const current = pendingDeletes.get(contactId);
    return current !== mine && !current?.inFlight;
  };
  watchInBackground({
    read: () => readWatched(contactId),
    moot,
    settle: (result, final) => {
      if (deletedIds.has(contactId)) return true;
      // Se volvió a pedir eliminarlo: mientras ese intento va en camino, se
      // espera (si falla, este registro vuelve y esta revisión sigue). Si ese
      // intento también quedó en duda, o supo que el contacto sigue ahí, decide él.
      const current = pendingDeletes.get(contactId);
      if (current !== mine) return !current?.inFlight;
      if (!final) return false;
      pendingDeletes.delete(contactId);
      showWatched(result);
      showToast(`«${name}» no se eliminó: sigue en el directorio.`, 'warning');
      return true;
    },
    onError: (error) => {
      if (deletedIds.has(contactId)) return true;
      if (!isGoneError(error)) return false;
      // contactVanished ve que el borrado era de esta pestaña y avisa que sí se eliminó
      contactVanished(contactId);
      return true;
    },
  });
}

// Una entrada de la bitácora sin respuesta. Si mientras tanto se vuelve a
// pulsar «Registrar», ese intento decide y esta revisión se calla.
function watchActivity(record) {
  const { contactId } = record;
  const superseded = () => deletedIds.has(contactId) || pendingActivities.get(contactId) !== record;
  const name = () => findContact(contactId)?.business_name ?? '';
  watchInBackground({
    read: () => fetchActivities(contactId, { signal: timeoutSignal(RELOAD_TIMEOUT_MS) }),
    moot: superseded,
    settle: (activities, final) => {
      if (superseded()) return true;
      const found = activities.some((activity) => activity.id === record.id);
      if (!found && !final) return false;
      pendingActivities.delete(contactId);
      openSheets.get(contactId)?.activitySettled(record, found);
      if (found) {
        // Una llamada, visita… cambia el "último contacto"
        markLocalChange(contactId);
        refreshContact(contactId, { quiet: true });
        showToast(`La entrada de la bitácora de ${name()} sí quedó registrada.`, 'success');
      } else {
        showToast(`La entrada de la bitácora de ${name()} no alcanzó a registrarse.`, 'warning');
      }
      return true;
    },
    onError: () => superseded(),
  });
}

// ---------------------------------------------------------------------------
// Cambios rápidos de estado (tarjeta y ficha)
// ---------------------------------------------------------------------------

// Devuelve (una promesa con) true si ESTE estado quedó guardado en la base.
// false si no se pudo, o si mientras esperaba se eligió otro (ese se guarda).
function changeStatus(contactId, newStatus) {
  const contact = findContact(contactId);
  if (!contact || contact.status === newStatus) return Promise.resolve(false);
  // Si el estado que se ve no está confirmado, no se sabe cuál tiene la base.
  // fallback: el que se vuelve a mostrar si la base rechaza este sin que se
  // sepa cuál tiene (el que estaba en duda: puede ser el de la base; el
  // rechazado, seguro que no)
  const entry = statusSaves.get(contactId)
    ?? { confirmed: unconfirmedStatus.has(contactId) ? undefined : contact.status, wanted: contact.status, fallback: contact.status };
  entry.wanted = newStatus;
  statusSaves.set(contactId, entry);
  // El estado nuevo cuenta desde ya: una ficha o un «Editar datos» abiertos
  // mientras se guarda lo muestran a él y no al anterior
  replaceContact({ ...contact, status: newStatus });
  markLocalChange(contactId);
  const intent = setIntent(contactId, ['status']);
  return queueWrite(contactId, () => saveStatus(contactId, newStatus, entry, intent))
    .finally(() => settleIntent(intent));
}

// entry.confirmed queda en undefined si un guardado se quedó sin respuesta: no
// se sabe qué estado tiene la base y el siguiente que se elija se guarda siempre
async function saveStatus(contactId, newStatus, entry, intent) {
  if (pageWiped || deletedIds.has(contactId)) return false;
  // Mientras esperaba su turno se eligió otro estado: ese es el que se guarda
  // (este no se envía: no es dueño de nada)
  if (entry.wanted !== newStatus) {
    releaseIntent(intent);
    return false;
  }
  if (newStatus === entry.confirmed) {
    statusSaves.delete(contactId);
    return true;
  }
  const name = findContact(contactId)?.business_name ?? '';
  let outcome = 'saved';
  // El estado que tiene la base, si una relectura alcanzó a decirlo
  let known;
  try {
    await updateContactStatus(contactId, newStatus, { signal: timeoutSignal(SAVE_TIMEOUT_MS) });
  } catch (error) {
    if (isGoneError(error)) {
      contactVanished(contactId);
      return false;
    }
    console.error(error);
    outcome = 'failed';
    if (isUncertainError(error)) {
      const check = await checkSaved(contactId, (fresh) => fresh.status === newStatus);
      if (check.outcome === 'gone') {
        contactVanished(contactId);
        return false;
      }
      outcome = check.outcome;
      known = check.fresh?.status;
    }
  }
  if (pageWiped || deletedIds.has(contactId)) return false;
  const current = findContact(contactId);
  if (outcome === 'unknown') {
    // No se sabe si quedó: se sigue mostrando el elegido y se revisa aparte
    entry.confirmed = undefined;
    // Si después se elige otro y la base lo rechaza, se vuelve a este
    entry.fallback = newStatus;
    if (entry.wanted === newStatus) {
      statusSaves.delete(contactId);
      unconfirmedStatus.add(contactId);
    }
    renderAll();
    showToast(`No se pudo confirmar si cambió el estado de ${name}: se revisará cuando vuelva la conexión.`, 'warning');
    watchStatus(contactId, newStatus, intent);
    return false;
  }
  if (outcome === 'failed') {
    // La base no cambió: si un estado anterior quedó en duda, su revisión sigue
    releaseIntent(intent);
    if (known !== undefined) entry.confirmed = known;
    // Vuelve al último estado guardado, salvo que ya se haya elegido otro
    const reverting = entry.wanted === newStatus;
    if (reverting) {
      statusSaves.delete(contactId);
      if (current && entry.confirmed !== undefined) {
        replaceContact({ ...current, status: entry.confirmed });
        unconfirmedStatus.delete(contactId);
      } else {
        // No se sabe cuál tiene la base: vuelve al que estaba en duda (sigue
        // sin confirmar), nunca se queda en el que la base acaba de rechazar
        if (current && entry.fallback !== undefined) replaceContact({ ...current, status: entry.fallback });
        unconfirmedStatus.add(contactId);
      }
      markLocalChange(contactId);
    }
    showToast(name ? `No se pudo cambiar el estado de ${name}` : 'No se pudo cambiar el estado', 'error');
    renderAll();
    // Lo que de verdad tiene la base (un guardado anterior pudo quedar en duda)
    if (reverting) refreshContact(contactId, { quiet: true });
    return false;
  }
  entry.confirmed = newStatus;
  unconfirmedStatus.delete(contactId);
  if (entry.wanted === newStatus) statusSaves.delete(contactId);
  if (current) replaceContact({ ...current, updated_at: new Date().toISOString() });
  // Una relectura pedida antes de este guardado ya no lo pisa
  markLocalChange(contactId);
  showToast(`Estado de ${name}: ${STATUS_LABELS[newStatus]}`, 'success');
  // La relectura va aparte: el siguiente guardado de la fila no la espera
  refreshContact(contactId);
  return true;
}

// Con el ratón o el dedo, el estado se guarda al elegirlo. Con el teclado, las
// flechas (o las letras) recorren las opciones sin abrir la lista: cada paso
// escribiría un estado intermedio en la base y en la bitácora. Por eso el
// cambio queda pendiente hasta Enter o hasta salir del campo; Escape lo deshace.
function statusSelectKeydown(event, select, save, savedStatus) {
  if (event.key === 'Enter') {
    if (select.dataset.pending === 'true') {
      event.preventDefault();
      save(select);
    }
    return;
  }
  if (event.key === 'Escape') {
    if (select.dataset.pending === 'true') {
      event.preventDefault(); // también evita que se cierre la ficha
      delete select.dataset.pending;
      select.value = savedStatus() ?? select.value;
    }
    return;
  }
  if (event.altKey || event.ctrlKey || event.metaKey) return; // Alt+↓ abre la lista
  if (STEP_KEYS.has(event.key) || (event.key.length === 1 && event.key !== ' ')) {
    // Si esta tecla cambia el valor, el "change" llega antes de este temporizador
    select.dataset.keyStep = 'true';
    setTimeout(() => {
      delete select.dataset.keyStep;
    }, 0);
  }
}

function statusSelectChange(select, save, savedStatus) {
  if (select.dataset.keyStep === 'true') {
    // De vuelta al estado que ya tiene (↓ y luego ↑): no queda nada por guardar
    if (select.value === savedStatus()) delete select.dataset.pending;
    else select.dataset.pending = 'true';
    return;
  }
  save(select);
}

function statusSelectBlur(select, save) {
  // Al repintar la lista el select se reemplaza: el nuevo conserva lo pendiente
  if (repaintingList || !select.isConnected) return;
  if (select.dataset.pending === 'true') save(select);
}

async function saveCardStatus(select) {
  delete select.dataset.pending;
  const contactId = select.dataset.statusContact;
  const saved = await changeStatus(contactId, select.value);
  // Si no se guardó, la tarjeta vuelve a mostrar el estado real
  if (!saved && select.isConnected) select.value = findContact(contactId)?.status ?? select.value;
}

// ---------------------------------------------------------------------------
// Ficha del contacto (datos, seguimiento y bitácora)
// ---------------------------------------------------------------------------

function sheetContactHtml(contact) {
  const rows = [];
  const person = [contact.contact_name, contact.contact_role].filter(Boolean).join(' · ');
  if (person) rows.push(`<li class="crm-sheet__row"><span class="crm-sheet__label">Persona</span><span>${escapeHtml(person)}</span></li>`);
  if (contact.legal_name) rows.push(`<li class="crm-sheet__row"><span class="crm-sheet__label">Razón social</span><span>${escapeHtml(contact.legal_name)}</span></li>`);
  const mail = mailtoUrl(contact.email);
  if (contact.email) {
    rows.push(`<li class="crm-sheet__row"><span class="crm-sheet__label">Correo</span>${mail
      ? `<a href="${escapeHtml(mail)}">${escapeHtml(contact.email)}</a>`
      : `<span>${escapeHtml(contact.email)}</span>`}</li>`);
  }
  const site = websiteUrl(contact.website);
  if (contact.website) {
    // Se muestra sin "https://" ni la barra final: ocupa menos y se lee mejor
    const shownSite = contact.website.replace(/^https?:\/\//i, '').replace(/\/$/, '');
    rows.push(`<li class="crm-sheet__row"><span class="crm-sheet__label">Sitio web</span>${site
      ? `<a href="${escapeHtml(site)}" target="_blank" rel="noopener noreferrer">${escapeHtml(shownSite)}</a>`
      : `<span>${escapeHtml(contact.website)}</span>`}</li>`);
  }
  const socials = [
    ['Instagram', contact.instagram, 'instagram'],
    ['Facebook', contact.facebook, 'facebook'],
    ['TikTok', contact.tiktok, 'tiktok'],
  ]
    .filter(([, value]) => value)
    .map(([label, value, network]) => {
      const url = socialUrl(value, network);
      const shown = escapeHtml(socialLabel(value, network));
      return url
        ? `<a class="crm-social" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${label}: ${shown}</a>`
        : `<span class="crm-social">${label}: ${shown}</span>`;
    });
  if (socials.length > 0) {
    rows.push(`<li class="crm-sheet__row"><span class="crm-sheet__label">Redes</span><span class="crm-socials">${socials.join('')}</span></li>`);
  }
  const phones = contact.phones.length > 0
    ? `<ul class="crm-phones crm-phones--sheet">${contact.phones.map((phone) => phoneLinksHtml(phone)).join('')}</ul>`
    : '<p class="crm-sheet__empty">Sin teléfonos registrados.</p>';
  return `${phones}${rows.length > 0 ? `<ul class="crm-sheet__rows">${rows.join('')}</ul>` : ''}`;
}

function sheetLocationHtml(contact) {
  const lines = [contact.address, contact.mall, contact.unit, contact.sector, contact.city]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean);
  if (lines.length === 0) return '<p class="crm-sheet__empty">Sin dirección registrada.</p>';
  const map = mapsUrl(contact);
  return `
    <p class="crm-sheet__address">${PIN_ICON}<span>${lines.map(escapeHtml).join('<br />')}</span></p>
    ${map ? `<a class="btn btn--ghost btn--small crm-map-link" href="${escapeHtml(map)}" target="_blank" rel="noopener noreferrer">Ver en Google Maps</a>` : ''}`;
}

// Fuente, creación y último contacto (cambia al registrar o borrar en la bitácora)
function sheetMetaHtml(contact) {
  return [
    contact.source ? `Fuente: ${escapeHtml(contact.source)}` : '',
    `Creado el ${escapeHtml(formatDate(contact.created_at))}`,
    contact.last_contact_at ? `Último contacto ${escapeHtml(relativeDays(contact.last_contact_at))}` : '',
  ].filter(Boolean).join(' · ');
}

// Las partes de la ficha que solo muestran datos: se repintan cuando cambia lo
// que se sabe del contacto (ver hooks.sync en openContactSheet)
function sheetPartsHtml(contact) {
  const offer = [
    contact.description ? `<p class="crm-sheet__text">${escapeHtml(contact.description)}</p>` : '',
    chipsHtml(categoryNames(contact)),
    chipsHtml(contact.tags, 'tag'),
  ].join('');
  return {
    badges: `${kindBadgeHtml(contact.kind)}
          <span class="crm-badge crm-badge--prioridad-${escapeHtml(contact.priority)}">Prioridad ${escapeHtml((PRIORITY_LABELS[contact.priority] ?? '').toLowerCase())}</span>`,
    contact: sheetContactHtml(contact),
    location: sheetLocationHtml(contact),
    offer: offer || '<p class="crm-sheet__empty">Sin descripción todavía.</p>',
    notes: contact.notes
      ? `<p class="crm-sheet__text crm-sheet__text--pre">${escapeHtml(contact.notes)}</p>`
      : '<p class="crm-sheet__empty">Sin notas. Puedes agregarlas con «Editar datos».</p>',
  };
}

function sheetHtml(contact) {
  const parts = sheetPartsHtml(contact);
  const id = escapeHtml(contact.id);
  return `
    <div class="crm-sheet">
      <div class="crm-sheet__top">
        <div class="crm-card__badges" data-sheet-part="badges">
          ${parts.badges}
        </div>
        <div class="crm-sheet__status">
          <label class="form-field__label" for="sheet-status-${id}">Estado</label>
          <select class="form-field__select crm-status-select crm-status-select--${escapeHtml(contact.status)}"
                  id="sheet-status-${id}" data-sheet-status="${id}">${statusOptionsHtml(contact.status)}</select>
        </div>
      </div>

      <div class="crm-sheet__grid">
        <div class="crm-sheet__column">
          <section class="crm-sheet__section">
            <h3 class="crm-sheet__title">Contacto</h3>
            <div class="crm-sheet__part" data-sheet-part="contact">${parts.contact}</div>
          </section>
          <section class="crm-sheet__section">
            <h3 class="crm-sheet__title">Ubicación</h3>
            <div class="crm-sheet__part" data-sheet-part="location">${parts.location}</div>
          </section>
          <section class="crm-sheet__section">
            <h3 class="crm-sheet__title">Qué ofrece o busca</h3>
            <div class="crm-sheet__part" data-sheet-part="offer">${parts.offer}</div>
          </section>
          <section class="crm-sheet__section">
            <h3 class="crm-sheet__title">Notas</h3>
            <div class="crm-sheet__part" data-sheet-part="notes">${parts.notes}</div>
          </section>
          <p class="crm-sheet__meta" data-sheet-meta>${sheetMetaHtml(contact)}</p>
        </div>

        <div class="crm-sheet__column">
          <section class="crm-sheet__section crm-sheet__section--boxed">
            <h3 class="crm-sheet__title">Seguimiento</h3>
            <form class="form crm-followup-form" data-followup-form novalidate autocomplete="off">
              <div class="form-field">
                <label class="form-field__label" for="next-step-${id}">Próximo paso</label>
                <input class="form-field__input" id="next-step-${id}" name="next_step" type="text" maxlength="300" autocomplete="off"
                       placeholder="Ej.: pedir lista de precios al por mayor" value="${escapeHtml(contact.next_step)}" />
              </div>
              <div class="crm-followup-form__row">
                <div class="form-field">
                  <label class="form-field__label" for="follow-up-${id}">Fecha</label>
                  <input class="form-field__input" id="follow-up-${id}" name="follow_up_on" type="date" autocomplete="off"
                         min="${MIN_DATE}" max="${MAX_DATE}" value="${escapeHtml(contact.follow_up_on ?? '')}" />
                </div>
                <button class="btn btn--secondary btn--small" type="submit">Guardar seguimiento</button>
              </div>
            </form>
          </section>

          <section class="crm-sheet__section crm-sheet__section--boxed">
            <h3 class="crm-sheet__title">Bitácora</h3>
            <form class="form crm-activity-form" data-activity-form autocomplete="off">
              <div class="crm-activity-form__row">
                <div class="form-field">
                  <label class="form-field__label" for="activity-kind-${id}">Tipo</label>
                  <select class="form-field__select" id="activity-kind-${id}" name="kind">${optionsHtml(ACTIVITY_KINDS, 'nota')}</select>
                </div>
              </div>
              <div class="form-field">
                <label class="form-field__label" for="activity-body-${id}">Qué pasó</label>
                <textarea class="form-field__textarea crm-activity-form__body" id="activity-body-${id}" name="body"
                          maxlength="4000" autocomplete="off" placeholder="Ej.: me pasó precios por WhatsApp; pedido mínimo 12 unidades"></textarea>
              </div>
              <button class="btn btn--primary btn--small" type="submit">Registrar</button>
            </form>
            <ol class="crm-timeline" data-timeline></ol>
          </section>
        </div>
      </div>

      <div class="crm-sheet__actions">
        <button class="btn btn--ghost btn--small crm-danger-link" type="button" data-delete-contact>Eliminar contacto</button>
        <button class="btn btn--secondary" type="button" data-edit-contact>Editar datos</button>
      </div>
    </div>`;
}

function timelineItemHtml(activity) {
  const when = escapeHtml(formatDate(activity.created_at));
  const author = activity.author?.full_name ? ` · ${escapeHtml(activity.author.full_name)}` : '';
  if (activity.kind === 'estado') {
    const from = STATUS_LABELS[activity.old_status] ?? activity.old_status ?? '—';
    const to = STATUS_LABELS[activity.new_status] ?? activity.new_status ?? '—';
    return `
      <li class="crm-timeline__item crm-timeline__item--estado">
        <div class="crm-timeline__head">
          <span class="crm-timeline__kind">Cambio de estado</span>
          <span class="crm-timeline__when">${when}${author}</span>
        </div>
        <p class="crm-timeline__body">${escapeHtml(from)} → <strong>${escapeHtml(to)}</strong></p>
      </li>`;
  }
  return `
    <li class="crm-timeline__item">
      <div class="crm-timeline__head">
        <span class="crm-timeline__kind">${escapeHtml(ACTIVITY_LABELS[activity.kind] ?? activity.kind)}</span>
        <span class="crm-timeline__when">${when}${author}</span>
      </div>
      ${activity.body ? `<p class="crm-timeline__body">${escapeHtml(activity.body)}</p>` : ''}
      <button class="crm-timeline__delete" type="button" data-delete-activity="${escapeHtml(activity.id)}">Borrar</button>
    </li>`;
}

// Reemplaza el contenido de la bitácora. Si el foco estaba en el «Borrar» de una
// entrada, vuelve al de esa misma entrada (o al cuadro de la bitácora si ya no está)
function replaceTimeline(sheet, list, html) {
  const active = document.activeElement;
  const focusedEntry = list.contains(active) ? active.closest('[data-delete-activity]')?.dataset.deleteActivity ?? '' : null;
  list.innerHTML = html;
  if (focusedEntry === null) return;
  const again = qsa('[data-delete-activity]', list).find((button) => button.dataset.deleteActivity === focusedEntry);
  if (again) again.focus({ preventScroll: true });
  else moveFocus(qs('[data-activity-form] [name="body"]', sheet));
}

function paintTimeline(sheet, activities) {
  const list = qs('[data-timeline]', sheet);
  if (!list) return;
  replaceTimeline(sheet, list, activities.length > 0
    ? activities.map(timelineItemHtml).join('')
    : '<li class="crm-timeline__empty">Aún no hay nada registrado. Anota aquí cada llamada, visita o acuerdo.</li>');
}

// Turno de lectura de la bitácora: si mientras tanto se pide otra, la
// respuesta vieja no pisa a la nueva
function timelineTicket(list) {
  const ticket = String(Number(list.dataset.loads ?? 0) + 1);
  list.dataset.loads = ticket;
  return ticket;
}

const TIMELINE_ERROR = '<li class="crm-timeline__empty">No se pudo cargar la bitácora.</li>';

async function loadTimeline(sheet, contactId) {
  const list = qs('[data-timeline]', sheet);
  if (!list) return;
  const ticket = timelineTicket(list);
  // «Cargando…» solo la primera vez: después lo anterior se queda a la vista
  // (y con el foco donde estaba) hasta que llega lo nuevo
  if (!qs('.crm-timeline__item', list)) replaceTimeline(sheet, list, '<li class="crm-timeline__empty" data-loading>Cargando…</li>');
  try {
    const activities = await fetchActivities(contactId, { signal: timeoutSignal(RELOAD_TIMEOUT_MS) });
    if (list.dataset.loads === ticket) paintTimeline(sheet, activities);
  } catch (error) {
    console.error(error);
    if (list.dataset.loads === ticket) replaceTimeline(sheet, list, TIMELINE_ERROR);
  }
}

// Lee la bitácora para comprobar algo (sin mostrar «Cargando…»). Si es la
// lectura más nueva, la pinta. Devuelve las entradas, o null si no se pudo leer.
async function readTimeline(sheet, contactId) {
  const list = qs('[data-timeline]', sheet);
  const ticket = list ? timelineTicket(list) : null;
  try {
    const activities = await fetchActivities(contactId, { signal: timeoutSignal(RELOAD_TIMEOUT_MS) });
    if (list?.dataset.loads === ticket) paintTimeline(sheet, activities);
    return activities;
  } catch (error) {
    console.error(error);
    // Una carga que esta lectura dejó atrás no se queda en «Cargando…»
    if (list?.dataset.loads === ticket && qs('[data-loading]', list)) replaceTimeline(sheet, list, TIMELINE_ERROR);
    return null;
  }
}

function paintSheetMeta(sheet, contactId) {
  const contact = findContact(contactId);
  const meta = qs('[data-sheet-meta]', sheet);
  if (contact && meta) meta.innerHTML = sheetMetaHtml(contact);
}

// Un año de 2 cifras ("0026") o una fecha a medio escribir no se pueden guardar
function dateInputIsValid(input) {
  return !input.validity.badInput && isValidFollowUpDate(input.value);
}

// Elimina el contacto. Sin respuesta de la base, le pregunta si ya no está.
async function removeContact(contactId) {
  if (pageWiped) return false;
  if (deletedIds.has(contactId)) return true;
  const name = findContact(contactId)?.business_name ?? '';
  // Mientras va el borrado, si otro camino (una revisión de fondo, por ejemplo)
  // descubre que el contacto ya no está, es este borrado: no se culpa a otra pestaña
  const previous = pendingDeletes.get(contactId);
  const mine = { name, inFlight: true };
  pendingDeletes.set(contactId, mine);
  // No se eliminó con este intento. Si uno anterior quedó en duda, su registro
  // vuelve (y su revisión sigue), salvo que se sepa que el contacto sigue ahí.
  const notDeleted = ({ stillThere = false } = {}) => {
    if (pendingDeletes.get(contactId) !== mine) return false;
    if (previous && !stillThere) pendingDeletes.set(contactId, previous);
    else pendingDeletes.delete(contactId);
    return false;
  };
  try {
    await deleteContact(contactId, { signal: timeoutSignal(SAVE_TIMEOUT_MS) });
  } catch (error) {
    // Otro camino ya supo que no está, y lo avisó
    if (pageWiped || deletedIds.has(contactId)) return !pageWiped;
    console.error(error);
    if (!isUncertainError(error)) {
      showToast('No se pudo eliminar el contacto', 'error');
      return notDeleted();
    }
    try {
      await fetchContact(contactId, { signal: timeoutSignal(RELOAD_TIMEOUT_MS) });
      if (pageWiped || deletedIds.has(contactId)) return !pageWiped;
      showToast('No se pudo eliminar el contacto: la conexión falló. Intenta de nuevo.', 'error');
      // Sigue en la base: tampoco lo eliminó un intento anterior
      return notDeleted({ stillThere: true });
    } catch (readError) {
      if (pageWiped || deletedIds.has(contactId)) return !pageWiped;
      if (!isGoneError(readError)) {
        console.error(readError);
        showToast(`La conexión no respondió y no se pudo confirmar si se eliminó «${name}». Se revisará cuando vuelva la conexión.`, 'error');
        watchDelete(contactId, name);
        return false;
      }
    }
  }
  if (pageWiped) return false;
  // Una revisión de fondo pudo descubrirlo antes de que llegara la respuesta: ya se avisó
  if (deletedIds.has(contactId)) return true;
  forgetContact(contactId);
  renderAll();
  showToast('Contacto eliminado', 'success');
  return true;
}

/// Devuelve el elemento de la ficha (o null si el contacto ya no está)
function openContactSheet(contactId) {
  if (pageWiped) return null;
  const contact = findContact(contactId);
  if (!contact) return null;
  const opener = document.activeElement;
  // A dónde va el foco al cerrar si no es al botón que la abrió (al eliminar el
  // contacto su tarjeta desaparece: va a la de al lado)
  let leavingFocus = null;
  const hooks = {};
  const { element, close } = openModal({
    title: contact.business_name,
    contentHtml: sheetHtml(contact),
    // Escape, ✕ o un clic fuera no botan lo escrito sin preguntar
    beforeClose: () => confirmLeave(),
    onClose: () => {
      if (openSheets.get(contactId) === hooks) openSheets.delete(contactId);
    },
    // Si la lista se repintó, el botón que abrió la ficha ya no existe: se usa
    // el «Ver ficha» nuevo de la misma tarjeta
    returnFocus: () => leavingFocus ?? (opener?.isConnected && opener !== document.body
      ? opener
      : cardOpenButton(contactId) ?? qs('#crm-search')),
  });
  element.querySelector('.modal__dialog').classList.add('crm-modal');
  const activityForm = qs('[data-activity-form]', element);
  const followupForm = qs('[data-followup-form]', element);
  const bodyField = activityForm.elements.body;
  const statusSelect = qs('[data-sheet-status]', element);
  const timeline = qs('[data-timeline]', element);
  let registeredAt = 0;
  // Lo pintado en las partes de solo lectura (para repintar solo lo que cambió)
  let paintedParts = sheetPartsHtml(contact);
  // El seguimiento, campo por campo: lo último que la página pintó en él (lo que
  // había en la base) y los que se enviaron sin saber si quedaron. Un campo
  // tiene algo escrito si muestra otra cosa que lo pintado y que lo que hay en
  // la base: eso, y lo que quedó en duda, es lo que se guarda.
  const FOLLOW_UP_FIELDS = ['next_step', 'follow_up_on'];
  const followUpPainted = { next_step: contact.next_step ?? '', follow_up_on: contact.follow_up_on ?? '' };
  // Lo que un guardado anterior envió sin saber si quedó sigue en duda aunque
  // la ficha se haya cerrado y vuelto a abrir: un reintento lo vuelve a enviar.
  // Se muestra tal como se envió, aunque una relectura ya haya traído lo que
  // tiene la base: lo que se reenvía es lo que se escribió.
  const followUpUnconfirmed = new Set(FOLLOW_UP_FIELDS.filter((name) => intents.get(`${contactId}:${name}`)?.followUpInDoubt));
  followUpUnconfirmed.forEach((name) => {
    const sent = intents.get(`${contactId}:${name}`).followUpSent?.[name] ?? '';
    followupForm.elements[name].value = sent;
    followUpPainted[name] = sent;
  });
  // Como se guarda: el paso sin espacios en los extremos, la fecha vacía es ''
  const followUpNormal = (name, value) => (name === 'next_step' ? (value ?? '').trim() : (value ?? ''));
  const followUpShown = (name) => followUpNormal(name, followupForm.elements[name].value);
  const followUpStored = (name) => followUpNormal(name, findContact(contactId)?.[name]);
  function followUpWritten(name) {
    if (name === 'follow_up_on' && followupForm.elements[name].validity.badInput) return true;
    const shown = followUpShown(name);
    return shown !== followUpNormal(name, followUpPainted[name]) && shown !== followUpStored(name);
  }
  const followUpToSave = () => FOLLOW_UP_FIELDS.filter((name) => followUpWritten(name) || followUpUnconfirmed.has(name));

  // Mientras se guarda la bitácora o el seguimiento la ficha no se cierra: el
  // resultado (y lo escrito, si no quedó) se ve en ella
  function isSaving() {
    if (!isBusy(activityForm) && !isBusy(followupForm)) return false;
    showToast(WAIT_SAVING, 'info');
    return true;
  }

  // ¿Lo que sigue en el cuadro de la bitácora es la entrada que no se sabe si quedó?
  function unknownEntryInBox() {
    const record = pendingActivities.get(contactId);
    return Boolean(record?.unknown)
      && activityForm.elements.kind.value === record.kind
      && bodyField.value.trim() === record.body;
  }

  // Lo escrito en la bitácora o en el seguimiento que aún no se ha guardado
  // (Lo que quedó en duda no cuenta: se sigue revisando aunque se cierre la ficha)
  function hasDrafts() {
    const activityDraft = bodyField.value.trim() !== '' && !unknownEntryInBox();
    return activityDraft || FOLLOW_UP_FIELDS.some(followUpWritten);
  }

  function confirmLeave() {
    if (isSaving()) return false;
    if (hasDrafts()) {
      return confirmModal({
        title: '¿Descartar lo que escribiste?',
        message: 'Hay texto en la bitácora o en el seguimiento que todavía no se ha guardado y se perderá.',
        confirmLabel: 'Descartar',
        cancelLabel: 'Seguir editando',
      });
    }
    if (unknownEntryInBox()) {
      return confirmModal({
        title: '¿Cerrar sin saber si se registró?',
        message: 'La conexión no respondió y no se sabe si tu última entrada de la bitácora quedó registrada. Si cierras, se seguirá revisando y te avisaré si quedó o no. Si no quedó, tendrás que volver a escribirla.',
        confirmLabel: 'Cerrar la ficha',
        cancelLabel: 'Seguir aquí',
      });
    }
    return true;
  }

  // El select muestra el estado que tiene el contacto (salvo uno que se está
  // eligiendo con el teclado)
  function paintSheetStatus() {
    const current = findContact(contactId)?.status;
    if (current && statusSelect.dataset.pending !== 'true') statusSelect.value = current;
    statusSelect.className = `form-field__select crm-status-select crm-status-select--${statusSelect.value}`;
  }

  // Datos, nombre y seguimiento: los de ahora (por ejemplo, cuando una revisión
  // de fondo supo que sí quedó un «Editar datos»). Lo escrito no se toca.
  function paintSheetData() {
    const current = findContact(contactId);
    if (!current) return;
    const heading = qs('.modal__title', element);
    if (heading.textContent !== current.business_name) {
      heading.textContent = current.business_name;
      element.setAttribute('aria-label', current.business_name);
    }
    const parts = sheetPartsHtml(current);
    Object.entries(parts).forEach(([part, html]) => {
      if (paintedParts[part] === html) return;
      const slot = qs(`[data-sheet-part="${part}"]`, element);
      if (!slot) return;
      // Si el foco estaba en un enlace de esta parte, vuelve al mismo enlace (el
      // primero, segundo… con ese destino: dos WhatsApp al mismo número, por ejemplo)
      const active = document.activeElement;
      const focused = slot.contains(active) ? { href: active.getAttribute('href') } : null;
      if (focused) focused.occurrence = sameHrefLinks(slot, focused.href).indexOf(active);
      slot.innerHTML = html;
      if (focused) {
        const same = sameHrefLinks(slot, focused.href);
        const again = same[focused.occurrence] ?? same[0];
        if (again) again.focus({ preventScroll: true });
        else moveFocus(qs('[data-edit-contact]', element));
      }
    });
    paintedParts = parts;
    paintFollowUp();
  }

  // Cada campo del seguimiento se pone al día con el contacto mientras no tenga
  // algo escrito ni esté en duda. Al que tiene el foco no se le cambia el texto
  // (lo que se escribiera iría a parar dentro de otro texto): se pone al día al
  // salir de él. Mientras tanto no se guarda ni pregunta al cerrar, porque nadie
  // lo cambió. Una fecha a medio escribir cuenta como escrita.
  function paintFollowUp() {
    const current = findContact(contactId);
    if (!current || isBusy(followupForm)) return;
    FOLLOW_UP_FIELDS.forEach((name) => {
      if (followUpWritten(name) || followUpUnconfirmed.has(name)) return;
      const field = followupForm.elements[name];
      const stored = current[name] ?? '';
      if (field === document.activeElement) {
        if (followUpShown(name) === followUpStored(name)) followUpPainted[name] = stored;
        return;
      }
      if (field.value !== stored) field.value = stored;
      followUpPainted[name] = stored;
    });
  }
  // Al salir de un campo del seguimiento se pone al día lo que no se pudo
  // pintar mientras tenía el foco o mientras se guardaba
  followupForm.addEventListener('focusout', () => {
    setTimeout(() => {
      if (element.isConnected) paintFollowUp();
    }, 0);
  });

  // Cuando cambia lo que se sabe del contacto (relecturas, revisiones en segundo plano)
  hooks.sync = () => {
    paintSheetStatus();
    paintSheetMeta(element, contactId);
    paintSheetData();
  };
  // El contacto ya no existe (se eliminó): la ficha se cierra y el foco va a la tarjeta de al lado
  hooks.gone = () => {
    leavingFocus = neighborOpenButton(contactId);
    close();
  };
  // ¿Hay algo escrito sin guardar? (al salir de la página, el navegador pregunta)
  hooks.hasDrafts = () => hasDrafts();
  // La revisión en segundo plano supo si quedó un seguimiento que estaba en
  // duda. Lo pintado pasa a ser lo que hay en la base: si no quedó, lo que
  // sigue en el campo cuenta como escrito (se guarda con «Guardar seguimiento»
  // y cerrar la ficha pregunta). Devuelve si quedó algo así por guardar.
  hooks.followUpSettled = (fields, landed, fresh) => {
    fields.forEach((name) => {
      followUpUnconfirmed.delete(name);
      followUpPainted[name] = fresh[name] ?? '';
    });
    paintFollowUp();
    return !landed && fields.some(followUpWritten);
  };
  // La revisión en segundo plano supo si quedó la entrada que estaba en duda
  hooks.activitySettled = (record, found) => {
    if (found && !isBusy(activityForm)
      && activityForm.elements.kind.value === record.kind && bodyField.value.trim() === record.body) {
      activityForm.reset();
      registeredAt = Date.now();
    }
    loadTimeline(element, contactId);
  };
  openSheets.set(contactId, hooks);

  // Estado: se guarda al elegirlo y la bitácora muestra el cambio
  const saveSheetStatus = async () => {
    delete statusSelect.dataset.pending;
    const saved = await changeStatus(contactId, statusSelect.value);
    paintSheetStatus();
    if (saved) loadTimeline(element, contactId);
  };
  const savedStatus = () => findContact(contactId)?.status;
  statusSelect.addEventListener('keydown', (event) => statusSelectKeydown(event, statusSelect, saveSheetStatus, savedStatus));
  statusSelect.addEventListener('change', () => statusSelectChange(statusSelect, saveSheetStatus, savedStatus));
  statusSelect.addEventListener('blur', () => statusSelectBlur(statusSelect, saveSheetStatus));

  followupForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (isBusy(followupForm)) return;
    const dateInput = followupForm.elements.follow_up_on;
    // Solo lo que se escribió (o quedó en duda): un campo que nadie tocó no se
    // envía, así no se pisa lo que otro dispositivo guardó mientras tanto
    const fields = followUpToSave();
    if (fields.length === 0) {
      showToast('No hay cambios en el seguimiento para guardar.', 'info');
      return;
    }
    if (fields.includes('follow_up_on') && !dateInputIsValid(dateInput)) {
      showToast(DATE_HINT, 'warning');
      dateInput.focus();
      return;
    }
    const submit = qs('[type="submit"]', followupForm);
    const changes = {};
    if (fields.includes('next_step')) changes.next_step = followupForm.elements.next_step.value.trim();
    if (fields.includes('follow_up_on')) changes.follow_up_on = dateInput.value || null;
    const intent = setIntent(contactId, fields);
    setBusy(followupForm, submit, true);
    let result;
    try {
      result = await queueWrite(contactId, () => writeFields(contactId, changes));
    } finally {
      setBusy(followupForm, submit, false);
      settleIntent(intent);
    }
    // Si mientras tanto se supo que el contacto ya no existe, ya se avisó
    if (pageWiped || deletedIds.has(contactId)) return;
    if (result.outcome === 'gone') {
      contactVanished(contactId);
      return;
    }
    if (result.outcome === 'failed') {
      // La base no cambió: si un seguimiento anterior quedó en duda, su revisión
      // sigue, y lo que se ve se relee (podía ser ese, sin confirmar)
      releaseIntent(intent);
      showToast('No se pudo guardar el seguimiento', 'error');
      refreshContact(contactId, { quiet: true });
      return;
    }
    // Quedó en la base (o no se sabe y se revisa aparte): se muestra lo enviado
    // aunque la relectura falle. Si no, un «Editar datos» abierto después
    // mostraría, y volvería a guardar, el seguimiento anterior.
    const saved = findContact(contactId);
    if (saved) replaceContact({ ...saved, ...changes });
    markLocalChange(contactId);
    if (result.outcome === 'unknown') {
      // Hasta saberlo, un reintento lo vuelve a enviar (aunque el campo no
      // cambie, y también desde otra ficha de este contacto abierta después)
      intent.followUpInDoubt = true;
      intent.followUpSent = changes;
      fields.forEach((name) => followUpUnconfirmed.add(name));
      renderAll();
      showToast('La conexión no respondió y no se pudo confirmar si se guardó el seguimiento: se revisará cuando vuelva la conexión.', 'warning');
      watchFollowUp(contactId, changes, intent);
      return;
    }
    // Lo guardado es lo pintado desde ahora. Lo que se escribió mientras se
    // guardaba se queda (sin guardar, y cerrar la ficha pregunta antes de
    // descartarlo): el aviso lo dice.
    fields.forEach((name) => {
      followUpPainted[name] = changes[name] ?? '';
      followUpUnconfirmed.delete(name);
    });
    const leftover = FOLLOW_UP_FIELDS.some(followUpWritten);
    showToast(leftover
      ? 'Se guardó el seguimiento, pero lo que escribiste mientras se guardaba todavía no. Revísalo y pulsa «Guardar seguimiento».'
      : 'Seguimiento guardado',
    leftover ? 'warning' : 'success');
    await refreshContact(contactId);
  });

  // Registra una entrada. La que quedó en duda conserva su id: un reintento con
  // el mismo texto corrige esa misma entrada en vez de dejarla dos veces. Con
  // otro texto, antes se mira si la anterior quedó: si quedó, esta va aparte.
  // Devuelve qué pasó; no lanza errores.
  async function registerActivity(kind, body) {
    const previous = pendingActivities.get(contactId) ?? null;
    // La anterior (con otro texto) no quedó: esta usa su id y se avisa que aquella no llegó
    let dropped = false;
    if (previous?.unknown && (previous.kind !== kind || previous.body !== body)) {
      const activities = await readTimeline(element, contactId);
      if (!activities) return { outcome: 'unconfirmed' };
      if (activities.some((activity) => activity.id === previous.id)) {
        if (pendingActivities.get(contactId) === previous) pendingActivities.delete(contactId);
        return { outcome: 'previous_saved' };
      }
      dropped = true;
    }
    const record = { id: previous?.id ?? newUuid(), contactId, kind, body, unknown: false };
    pendingActivities.set(contactId, record);
    try {
      await addActivity(contactId, record, { signal: timeoutSignal(SAVE_TIMEOUT_MS) });
      return { outcome: 'saved', record, dropped };
    } catch (error) {
      console.error(error);
      if (!isUncertainError(error)) {
        // La base no acepta entradas de un contacto que no existe: ¿se eliminó?
        if (error.code === '23503') {
          try {
            await fetchContact(contactId, { signal: timeoutSignal(RELOAD_TIMEOUT_MS) });
          } catch (readError) {
            if (isGoneError(readError)) return { outcome: 'gone', record };
            console.error(readError);
          }
        }
        return { outcome: 'failed', record, dropped };
      }
      // Sin respuesta: si la entrada está en la bitácora, y con este texto, sí quedó
      const activities = await readTimeline(element, contactId);
      if (!activities) {
        record.unknown = true;
        return { outcome: 'unknown', record, dropped };
      }
      const found = activities.find((activity) => activity.id === record.id);
      if (!found) return { outcome: 'not_saved', record, dropped };
      if (found.kind === kind && (found.body ?? '') === body) return { outcome: 'saved', record, dropped };
      return { outcome: 'previous_saved', record };
    }
  }

  activityForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (isBusy(activityForm)) return;
    const kind = activityForm.elements.kind.value;
    const body = bodyField.value.trim();
    if (kind === 'nota' && !body) {
      // El segundo clic de un doble clic llega con el formulario ya vacío
      if (Date.now() - registeredAt < 1500) return;
      showToast('Escribe la nota antes de registrarla', 'warning');
      bodyField.focus();
      return;
    }
    const submit = qs('[type="submit"]', activityForm);
    setBusy(activityForm, submit, true);
    // Lo que se escriba mientras se guarda se perdería al vaciar el cuadro
    bodyField.readOnly = true;
    let result;
    try {
      result = await registerActivity(kind, body);
    } finally {
      bodyField.readOnly = false;
      setBusy(activityForm, submit, false);
    }
    // Si mientras tanto se supo que el contacto ya no existe, ya se avisó
    if (pageWiped || deletedIds.has(contactId)) return;
    const { outcome, record } = result;
    if (outcome === 'gone') {
      if (pendingActivities.get(contactId) === record) pendingActivities.delete(contactId);
      contactVanished(contactId);
      return;
    }
    const droppedNote = result.dropped ? ' La entrada anterior no alcanzó a registrarse.' : '';
    if (outcome === 'unconfirmed') {
      showToast('Todavía no se puede confirmar si la entrada anterior quedó registrada. Intenta de nuevo cuando vuelva la conexión.', 'error');
      return;
    }
    if (outcome === 'previous_saved') {
      if (record && pendingActivities.get(contactId) === record) pendingActivities.delete(contactId);
      showToast('La entrada anterior sí quedó registrada (ya aparece en la bitácora). Pulsa «Registrar» otra vez para agregar esta.', 'info');
      // Una llamada, visita… cambia el "último contacto"
      markLocalChange(contactId);
      await refreshContact(contactId, { quiet: true });
      return;
    }
    if (outcome === 'unknown') {
      watchActivity(record);
      showToast(`La conexión no respondió y no se pudo confirmar si quedó registrado. Se seguirá revisando y te avisaré; si vuelves a pulsar «Registrar», no quedará dos veces.${droppedNote}`, 'error');
      return;
    }
    if (outcome !== 'saved') {
      showToast(outcome === 'not_saved'
        ? `La conexión no respondió y no alcanzó a registrarse. Vuelve a pulsar «Registrar»: no quedará dos veces.${droppedNote}`
        : `No se pudo registrar en la bitácora${droppedNote ? `.${droppedNote}` : ''}`, 'error');
      return;
    }
    // Quedó registrado: aunque la relectura falle, no hay que volver a escribirlo.
    // El formulario vuelve a empezar (Tipo «Nota» y el cuadro vacío), salvo el
    // Tipo si se cambió mientras se guardaba.
    if (pendingActivities.get(contactId) === record) pendingActivities.delete(contactId);
    registeredAt = Date.now();
    if (activityForm.elements.kind.value === kind) activityForm.reset();
    else bodyField.value = '';
    focusIfIdle(bodyField, activityForm);
    showToast(result.dropped ? `Registrado en la bitácora.${droppedNote}` : 'Registrado en la bitácora', 'success');
    // Una llamada, visita… cambia el "último contacto"
    markLocalChange(contactId);
    await refreshContact(contactId);
    paintSheetMeta(element, contactId);
    await loadTimeline(element, contactId);
  });

  // Borrar una entrada pide un segundo clic (sin abrir otro modal encima)
  const deleteButtonFor = (activityId) => qsa('[data-delete-activity]', timeline)
    .find((button) => button.dataset.deleteActivity === activityId) ?? null;
  function disarm(button) {
    button.dataset.armed = 'false';
    button.dataset.busy = 'false';
    button.removeAttribute('aria-disabled');
    button.textContent = 'Borrar';
    button.classList.remove('crm-timeline__delete--armed');
  }
  timeline.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-delete-activity]');
    if (!button || isBusy(button)) return;
    if (button.dataset.armed !== 'true') {
      button.dataset.armed = 'true';
      button.dataset.armedAt = String(Date.now());
      button.textContent = '¿Borrar? Clic para confirmar';
      button.classList.add('crm-timeline__delete--armed');
      setTimeout(() => {
        if (button.isConnected && !isBusy(button)) disarm(button);
      }, 4000);
      return;
    }
    if (Date.now() - Number(button.dataset.armedAt) < CONFIRM_DELAY_MS) return;
    const activityId = button.dataset.deleteActivity;
    // Si era la entrada que no se sabía si había quedado, ya se sabe: está en la
    // bitácora. Su revisión de fondo se calla (también si el borrado queda en
    // duda) y cerrar la ficha ya no pregunta por ella.
    if (pendingActivities.get(contactId)?.id === activityId) pendingActivities.delete(contactId);
    button.dataset.busy = 'true';
    button.setAttribute('aria-disabled', 'true');
    let outcome = 'deleted';
    savesInFlight += 1;
    try {
      await deleteActivity(activityId, { signal: timeoutSignal(SAVE_TIMEOUT_MS) });
    } catch (error) {
      console.error(error);
      outcome = 'failed';
      // Sin respuesta pudo haberse borrado igual: si ya no está en la bitácora, se borró
      if (isUncertainError(error)) {
        const activities = await readTimeline(element, contactId);
        if (!activities) outcome = 'unknown';
        else if (!activities.some((activity) => activity.id === activityId)) outcome = 'deleted';
      }
    } finally {
      savesInFlight -= 1;
    }
    if (pageWiped || deletedIds.has(contactId)) return;
    if (outcome !== 'deleted') {
      // Sigue ahí (o no se sabe): su botón vuelve a «Borrar» y conserva el foco
      // (si la bitácora se repintó, el botón es otro: se busca por la entrada)
      const current = deleteButtonFor(activityId);
      if (current) {
        disarm(current);
        focusIfIdle(current, timeline);
      }
      showToast(outcome === 'unknown'
        ? 'La conexión no respondió y no se pudo confirmar si se borró la entrada. Vuelve a intentarlo cuando vuelva la conexión.'
        : 'No se pudo borrar la entrada', 'error');
      return;
    }
    // La entrada desaparece de la lista: el foco pasa al cuadro de la bitácora
    // (si no se fue a otro campo mientras tanto)
    focusIfIdle(bodyField, timeline);
    showToast('Entrada borrada', 'success');
    // El "último contacto" puede cambiar
    markLocalChange(contactId);
    await refreshContact(contactId);
    paintSheetMeta(element, contactId);
    await loadTimeline(element, contactId);
  });

  qs('[data-edit-contact]', element).addEventListener('click', async () => {
    if (!(await confirmLeave()) || !element.isConnected) return;
    const current = findContact(contactId);
    close();
    // Si se eliminó en otra pestaña, no hay nada que editar (ni un formulario vacío)
    if (current) openContactForm(current, { reopenSheet: true });
    else contactVanished(contactId);
  });

  // La pregunta se abre encima de la ficha: si se cancela, la ficha sigue igual
  qs('[data-delete-contact]', element).addEventListener('click', async () => {
    if (isSaving()) return;
    const current = findContact(contactId);
    if (!current) return;
    const confirmed = await confirmModal({
      title: 'Eliminar contacto',
      message: `¿Eliminar a <strong>${escapeHtml(current.business_name)}</strong> del directorio? También se borra su bitácora. No se puede deshacer.`,
      confirmLabel: 'Eliminar',
    });
    if (!confirmed || !element.isConnected) return;
    leavingFocus = neighborOpenButton(contactId);
    close();
    await queueWrite(contactId, () => removeContact(contactId));
  });

  loadTimeline(element, contactId);
  return element;
}

// ---------------------------------------------------------------------------
// Formulario de alta / edición
// ---------------------------------------------------------------------------

function categoryCheckboxesHtml(selectedIds) {
  if (state.categories.length === 0) {
    return '<p class="form-field__hint">Todavía no hay categorías: escribe una abajo para crearla.</p>';
  }
  return `<div class="crm-checks">${state.categories
    .map((category) => `
      <label class="crm-check">
        <input type="checkbox" name="category_ids" value="${escapeHtml(category.id)}"${selectedIds.includes(category.id) ? ' checked' : ''} />
        <span>${escapeHtml(category.name)}</span>
      </label>`)
    .join('')}</div>`;
}

// autocomplete="off": los datos de terceros no quedan en el autocompletado del
// navegador (que los sugeriría en otros formularios y otros sitios)
function field({ id, label, name, value = '', type = 'text', maxlength = 160, placeholder = '', hint = '', required = false, extra = '' }) {
  return `
    <div class="form-field">
      <label class="form-field__label" for="${id}">${label}${required ? ' *' : ''}</label>
      <input class="form-field__input" id="${id}" name="${name}" type="${type}" maxlength="${maxlength}" autocomplete="off"
             value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}"${required ? ' required' : ''}${extra} />
      ${hint ? `<p class="form-field__hint">${hint}</p>` : ''}
    </div>`;
}

// El correo va en un campo de texto: type="email" cambia un dominio con tildes
// por su forma xn--… y eso es lo que se guardaría
function contactFormHtml(contact) {
  const c = contact ?? {};
  return `
    <form class="form crm-form" id="contact-form" novalidate autocomplete="off">
      <fieldset class="crm-form__group">
        <legend class="crm-form__legend">Datos básicos</legend>
        ${field({ id: 'f-business', label: 'Nombre del negocio', name: 'business_name', value: c.business_name, maxlength: 120, required: true, placeholder: 'Ej.: Tienda Ejemplo' })}
        <div class="form-row">
          <div class="form-field">
            <label class="form-field__label" for="f-kind">Tipo</label>
            <select class="form-field__select" id="f-kind" name="kind">${optionsHtml(CONTACT_KINDS, c.kind ?? defaultKind())}</select>
          </div>
          ${field({ id: 'f-legal', label: 'Razón social', name: 'legal_name', value: c.legal_name, placeholder: 'Ej.: Comercializadora Ejemplo S.A.S.' })}
        </div>
        <div class="form-row">
          ${field({ id: 'f-person', label: 'Persona de contacto', name: 'contact_name', value: c.contact_name, maxlength: 120 })}
          ${field({ id: 'f-role', label: 'Cargo', name: 'contact_role', value: c.contact_role, maxlength: 120, placeholder: 'Ej.: Asesora comercial' })}
        </div>
      </fieldset>

      <fieldset class="crm-form__group">
        <legend class="crm-form__legend">Cómo contactarlo</legend>
        <div class="form-field">
          <label class="form-field__label" for="f-phones">Teléfonos</label>
          <textarea class="form-field__textarea crm-form__phones" id="f-phones" name="phones" rows="3" autocomplete="off"
                    placeholder="300 000 0000">${escapeHtml((c.phones ?? []).map(formatPhone).join('\n'))}</textarea>
          <p class="form-field__hint">Uno por línea; la extensión va al final («ext. 105»). Los celulares quedan con botón de WhatsApp.</p>
        </div>
        <div class="form-row">
          ${field({ id: 'f-email', label: 'Correo', name: 'email', value: c.email, extra: ' inputmode="email" spellcheck="false" autocapitalize="off"' })}
          ${field({ id: 'f-web', label: 'Sitio web', name: 'website', value: c.website, maxlength: 300, placeholder: 'www.ejemplo.com.co' })}
        </div>
        <div class="form-row crm-form__row-3">
          ${field({ id: 'f-instagram', label: 'Instagram', name: 'instagram', value: c.instagram, maxlength: SOCIAL_MAX_LENGTH, placeholder: '@usuario o enlace' })}
          ${field({ id: 'f-facebook', label: 'Facebook', name: 'facebook', value: c.facebook, maxlength: SOCIAL_MAX_LENGTH, placeholder: 'Usuario o enlace' })}
          ${field({ id: 'f-tiktok', label: 'TikTok', name: 'tiktok', value: c.tiktok, maxlength: SOCIAL_MAX_LENGTH, placeholder: '@usuario o enlace' })}
        </div>
      </fieldset>

      <fieldset class="crm-form__group">
        <legend class="crm-form__legend">Ubicación</legend>
        ${field({ id: 'f-address', label: 'Dirección', name: 'address', value: c.address, maxlength: 300, placeholder: 'Ej.: Cra. 00 # 00-00' })}
        <div class="form-row">
          ${field({ id: 'f-mall', label: 'Centro comercial o edificio', name: 'mall', value: c.mall, placeholder: 'Ej.: C.C. Ejemplo' })}
          ${field({ id: 'f-unit', label: 'Local', name: 'unit', value: c.unit, maxlength: 120, placeholder: 'Ej.: Local 000' })}
        </div>
        <div class="form-row">
          ${field({ id: 'f-sector', label: 'Sector o barrio', name: 'sector', value: c.sector, maxlength: 120, placeholder: 'Ej.: Centro' })}
          ${field({ id: 'f-city', label: 'Ciudad', name: 'city', value: c.city ?? 'Bogotá D.C.', maxlength: 120 })}
        </div>
      </fieldset>

      <fieldset class="crm-form__group">
        <legend class="crm-form__legend">Qué ofrece o busca</legend>
        <div class="form-field">
          <label class="form-field__label" for="f-description">Descripción</label>
          <textarea class="form-field__textarea" id="f-description" name="description" maxlength="2000" rows="3" autocomplete="off"
                    placeholder="Ej.: Ropa al por mayor y al detal.">${escapeHtml(c.description ?? '')}</textarea>
        </div>
        <div class="form-field">
          <span class="form-field__label" id="f-categories-label">Categorías</span>
          <div role="group" aria-labelledby="f-categories-label" data-category-checks>${categoryCheckboxesHtml(c.category_ids ?? [])}</div>
        </div>
        ${field({ id: 'f-new-category', label: 'Nueva categoría (opcional)', name: 'new_category', maxlength: 60, placeholder: 'Ej.: Calzado', hint: 'Se crea al guardar y queda marcada para este contacto.' })}
        ${field({ id: 'f-tags', label: 'Etiquetas', name: 'tags', value: (c.tags ?? []).join(', '), maxlength: 600, placeholder: 'Por mayor, Detal, Envíos nacionales', hint: 'Separadas por coma.' })}
      </fieldset>

      <fieldset class="crm-form__group">
        <legend class="crm-form__legend">En qué vas</legend>
        <div class="form-row">
          <div class="form-field">
            <label class="form-field__label" for="f-status">Estado</label>
            <select class="form-field__select" id="f-status" name="status">${statusOptionsHtml(c.status ?? 'por_contactar')}</select>
          </div>
          <div class="form-field">
            <label class="form-field__label" for="f-priority">Prioridad</label>
            <select class="form-field__select" id="f-priority" name="priority">${optionsHtml(PRIORITIES, c.priority ?? 'media')}</select>
          </div>
        </div>
        <div class="form-row">
          ${field({ id: 'f-next-step', label: 'Próximo paso', name: 'next_step', value: c.next_step, maxlength: 300 })}
          ${field({ id: 'f-follow-up', label: 'Fecha de seguimiento', name: 'follow_up_on', value: c.follow_up_on ?? '', type: 'date', extra: ` min="${MIN_DATE}" max="${MAX_DATE}"` })}
        </div>
        <div class="form-field">
          <label class="form-field__label" for="f-notes">Notas</label>
          <textarea class="form-field__textarea" id="f-notes" name="notes" maxlength="10000" rows="4" autocomplete="off">${escapeHtml(c.notes ?? '')}</textarea>
        </div>
        ${field({ id: 'f-source', label: 'De dónde salió', name: 'source', value: c.source, maxlength: 300, placeholder: 'Ej.: tarjeta recogida en una feria' })}
      </fieldset>

      <div class="admin-modal-actions">
        <button class="btn btn--secondary" type="button" data-action="cancel">Cancelar</button>
        <button class="btn btn--primary" type="submit">${contact ? 'Guardar cambios' : 'Crear contacto'}</button>
      </div>
    </form>`;
}

function defaultKind() {
  return state.kind === 'todos' ? 'proveedor' : state.kind;
}

// Largo como lo cuenta la base (char_length): un emoji vale 1, no 2
const textLength = (text) => [...text].length;

// Los datos del formulario tal como se guardarían (sin validar)
function contactFormValues(form) {
  const value = (name) => form.elements[name].value.trim();
  return {
    business_name: value('business_name'),
    kind: value('kind'),
    legal_name: value('legal_name'),
    contact_name: value('contact_name'),
    contact_role: value('contact_role'),
    phones: [...new Set(splitPhoneList(form.elements.phones.value).map(normalizePhone).filter(Boolean))],
    email: normalizeEmail(value('email')),
    website: value('website'),
    // "@usuario" o la URL del perfil se guardan como "usuario"; otros enlaces de la red, completos
    instagram: normalizeSocial(value('instagram'), 'instagram'),
    facebook: normalizeSocial(value('facebook'), 'facebook'),
    tiktok: normalizeSocial(value('tiktok'), 'tiktok'),
    address: value('address'),
    mall: value('mall'),
    unit: value('unit'),
    sector: value('sector'),
    city: value('city'),
    description: value('description'),
    tags: parseList(value('tags')),
    status: value('status'),
    priority: value('priority'),
    next_step: value('next_step'),
    follow_up_on: value('follow_up_on') || null,
    notes: form.elements.notes.value.trim(),
    source: value('source'),
  };
}

// Lee y valida el formulario. Devuelve null (y avisa) si algo no sirve.
function readContactForm(form) {
  const payload = contactFormValues(form);
  const problems = [];
  if (textLength(payload.business_name) < 2) problems.push(['business_name', 'Escribe el nombre del negocio (mínimo 2 letras).']);
  if (payload.email && !mailtoUrl(payload.email)) problems.push(['email', 'El correo no parece válido.']);
  if (payload.website && !websiteUrl(payload.website)) problems.push(['website', 'El sitio web no parece válido.']);
  if (payload.phones.length > 10) problems.push(['phones', 'Máximo 10 teléfonos por contacto.']);
  // Un enlace que no es un perfil se guarda completo (con https:// y las tildes
  // codificadas): puede quedar más largo de lo que se escribió
  for (const [name, label] of SOCIAL_FIELDS) {
    if (textLength(payload[name]) > SOCIAL_MAX_LENGTH) {
      problems.push([name, `El enlace de ${label} quedó muy largo. Pega solo la dirección del perfil (máximo ${SOCIAL_MAX_LENGTH} caracteres).`]);
    }
  }
  if (payload.tags.length > 30) problems.push(['tags', 'Máximo 30 etiquetas por contacto.']);
  if (!dateInputIsValid(form.elements.follow_up_on)) problems.push(['follow_up_on', DATE_HINT]);
  const newCategory = form.elements.new_category.value.trim();
  if (newCategory && (textLength(newCategory) < 2 || !slugify(newCategory))) {
    problems.push(['new_category', 'La nueva categoría necesita al menos 2 letras.']);
  }
  if (problems.length > 0) {
    const [fieldName, message] = problems[0];
    showToast(message, 'warning');
    form.elements[fieldName].focus();
    return null;
  }
  return payload;
}

// Crea la categoría escrita en "Nueva categoría" o reutiliza la que ya exista.
// Si un intento anterior sí la creó (y se perdió la respuesta), la base avisa
// que ya existe y se usa esa: no queda repetida.
async function ensureCategory(name, { signal } = {}) {
  const clean = name.trim();
  if (!clean) return null;
  const slug = slugify(clean);
  if (!slug || textLength(clean) < 2) {
    const error = new Error('Nombre de categoría inválido');
    error.code = 'CRM_INVALID';
    throw error;
  }
  const existing = state.categories.find((category) => category.slug === slug);
  if (existing) return existing.id;
  try {
    const created = await createCrmCategory({ name: clean, slug }, { signal });
    // (salvo que una relectura ya la haya traído o que ya se haya eliminado)
    if (!pageWiped && !removedCategories.has(created.id) && !state.categories.some((category) => category.id === created.id)) {
      setCategories([...state.categories, created]);
      repaintCategories();
    }
    return created.id;
  } catch (error) {
    // Ya existe en la base (otra pestaña o un intento anterior): se relee la
    // lista y se usa esa
    if (error?.code !== '23505') throw error;
    const categories = await readCategories({ signal });
    const found = categories.find((category) => category.slug === slug);
    if (!found) throw error;
    // Si lo leído no pasó a la página (mientras se leía terminó otro cambio),
    // al menos esta sí
    if (!pageWiped && !state.categories.some((category) => category.id === found.id)) {
      setCategories([...state.categories, found]);
      repaintCategories();
    }
    return found.id;
  }
}

// Vuelve a pintar las casillas de categorías conservando lo marcado y el foco:
// si la casilla con foco ya no existe, pasa a la de al lado (o, si no queda
// ninguna, al campo de la categoría nueva)
function refreshCategoryChecks(form, alsoChecked = []) {
  const boxes = qsa('input[name="category_ids"]', form);
  const checked = boxes.filter((input) => input.checked).map((input) => input.value);
  const focusedAt = boxes.indexOf(document.activeElement);
  qs('[data-category-checks]', form).innerHTML = categoryCheckboxesHtml([...checked, ...alsoChecked]);
  if (focusedAt === -1) return;
  const now = qsa('input[name="category_ids"]', form);
  const byValue = (box) => now.find((input) => input.value === box.value) ?? null;
  const candidates = [boxes[focusedAt], ...boxes.slice(focusedAt + 1), ...boxes.slice(0, focusedAt).reverse()];
  (candidates.map(byValue).find(Boolean) ?? form.elements.new_category).focus();
}

// La base rechazó el vínculo porque una categoría marcada ya no existe
function isMissingCategoryError(error) {
  return error?.code === '23503' && /category_id/.test(`${error.message} ${error.details}`);
}

// Una categoría marcada ya no existe: se recargan y se repintan. Si lo leído
// no pasó a la página (mientras se leía terminó otro cambio de categorías),
// al menos las marcadas que no están en lo leído salen de la lista.
async function reloadFormCategories(form) {
  const fresh = await reloadCategories();
  if (pageWiped) return;
  if (fresh) {
    const known = new Set(fresh.map((category) => category.id));
    const missing = new Set(checkedCategoryIds(form).filter((id) => !known.has(id)));
    if (state.categories.some((category) => missing.has(category.id))) {
      setCategories(state.categories.filter((category) => !missing.has(category.id)));
      repaintCategories();
    }
  }
  if (form.isConnected) refreshCategoryChecks(form);
  renderAll();
}

// El texto de los campos tal cual. Las categorías se comparan aparte: al
// guardar, la categoría nueva queda marcada y su campo se vacía.
function formSnapshot(form) {
  return JSON.stringify([...new FormData(form).entries()]
    .filter(([key]) => key !== 'category_ids' && key !== 'new_category')
    .map(([key, value]) => [key, String(value)]));
}

function checkedCategoryIds(form) {
  return [...new Set(qsa('input[name="category_ids"]:checked', form).map((input) => input.value))];
}

// Solo los campos que cambiaron respecto a la referencia
function changedValues(before, after) {
  return Object.fromEntries(
    Object.entries(after).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key]))
  );
}

// null = no se sabe (un guardado quedó en duda): nunca es igual a nada
function sameIds(first, second) {
  if (!first || !second) return false;
  return first.length === second.length && first.every((id) => second.includes(id));
}

// Lo que el formulario mostraría para este contacto, leído con las mismas
// reglas que al guardar: así se compara el formulario con lo que hay en la base
function contactValuesOf(contact) {
  const holder = document.createElement('div');
  holder.innerHTML = contactFormHtml(contact);
  return contactFormValues(qs('form', holder));
}

// Qué quedó de un guardado a medias del formulario (ver reconcile)
function partialSaveText({ fields, fieldsSent, categories, isCreate }) {
  if (isCreate) {
    const missing = [];
    if (!fields) missing.push('tus últimos cambios');
    if (categories !== 'saved') missing.push('sus categorías');
    return `El contacto quedó creado, pero sin ${missing.join(' ni ')}.`;
  }
  if (categories === 'mixed') {
    if (!fieldsSent) return 'Las categorías quedaron a medias.';
    return fields
      ? 'Se guardaron los datos, pero las categorías quedaron a medias.'
      : 'Las categorías quedaron a medias y los demás datos no se guardaron.';
  }
  return fieldsSent && fields
    ? 'Se guardaron los datos, pero no las categorías.'
    : 'Se guardaron las categorías, pero no los demás datos.';
}

// Los campos que una revisión de fondo puede dejar distintos en un formulario abierto
const LEFTOVER_LABELS = { status: 'el estado', next_step: 'el próximo paso', follow_up_on: 'la fecha de seguimiento' };

const FORM_DISCARD_QUESTION = {
  title: '¿Descartar los cambios?',
  message: 'Lo que escribiste en este formulario todavía no se ha guardado y se perderá.',
  confirmLabel: 'Descartar',
  cancelLabel: 'Seguir editando',
};

function openContactForm(contact = null, { reopenSheet = false } = {}) {
  if (pageWiped) return;
  // El id de un contacto nuevo se fija al abrir el formulario: si un intento sí
  // llegó a la base y se perdió la respuesta, el reintento no crea otro
  const contactId = contact?.id ?? newUuid();
  // ¿La fila ya está en la base? Un contacto nuevo lo está desde que un
  // guardado (completo o a medias) lo crea: desde ahí el formulario lo edita
  let created = Boolean(contact);
  // El último guardado se quedó sin respuesta y no se sabe si llegó a la base
  let uncertain = false;
  let lastSent = null;
  let lastIntent = null;
  // Ya se avisó que se guardó (y el formulario siguió abierto con más cambios)
  let announced = false;
  // Al cerrar sin guardar (Cancelar, ✕ o Escape) se vuelve a la ficha
  let reopenOnClose = Boolean(reopenSheet && contact);
  // A dónde va el foco si el contacto se eliminó con el formulario abierto
  let leavingFocus = null;
  const { element, close, requestClose } = openModal({
    title: contact ? `Editar: ${contact.business_name}` : 'Nuevo contacto',
    contentHtml: contactFormHtml(contact),
    // Son muchos campos: un toque fuera del formulario no debe borrarlos
    closeOnOverlay: false,
    // Mientras se guarda no se cierra: al terminar, el guardado mismo lo cierra
    beforeClose: () => {
      if (isBusy(form)) {
        showToast(WAIT_SAVING, 'info');
        return false;
      }
      return !isDirty() || confirmModal(uncertain ? uncertainCloseQuestion() : FORM_DISCARD_QUESTION);
    },
    onClose: () => {
      if (openForms.get(contactId) === formHooks) openForms.delete(contactId);
      // Si quedó en duda, se sigue revisando y se avisa si quedó o no
      if (uncertain && lastSent) watchFormSave(contactId, { isNew: !created, sent: lastSent, intent: lastIntent });
      if (reopenOnClose) openContactSheet(contactId);
    },
    returnFocus: () => leavingFocus ?? (contact ? cardOpenButton(contact.id) : null) ?? qs('#new-contact-button'),
  });
  element.querySelector('.modal__dialog').classList.add('crm-modal');
  const form = qs('#contact-form', element);
  const submit = qs('[type="submit"]', form);
  // Un contacto nuevo que quedó en duda se sigue revisando: crearlo otra vez lo repetiría
  if (!contact && pendingCreates.size > 0) {
    const pendingName = [...pendingCreates.values()].pop();
    showToast(`Todavía se está revisando si «${pendingName}» quedó creado. Si es el mismo contacto, espera un momento antes de crearlo otra vez.`, 'warning');
  }
  const cancel = qs('[data-action="cancel"]', element);

  // Con qué se compara el formulario: lo que hay en la base, según esta página.
  // Al editar solo se envía lo que cambió respecto a eso: así no se pisa lo que
  // se guardó mientras tanto desde la ficha (estado, seguimiento).
  const baseline = {
    values: contactFormValues(form),
    categoryIds: checkedCategoryIds(form),
    snapshot: formSnapshot(form),
  };

  // Si al abrir se estaba guardando un cambio de estado, el formulario muestra
  // el estado elegido. Cuando ese guardado termina, manda lo que la base
  // aceptó: si falló, el Estado del formulario queda como cambio por guardar.
  const pendingStatus = contact ? statusSaves.get(contactId) : null;
  if (pendingStatus) {
    queueWrite(contactId, () => {
      baseline.values = { ...baseline.values, status: pendingStatus.confirmed };
    });
  }

  // Un estado o un seguimiento que estaba en duda al abrir (el formulario
  // muestra el elegido): cuando su revisión de fondo sabe qué quedó, el
  // formulario se compara con eso. Si muestra otra cosa, «Guardar cambios» la escribe.
  const formHooks = {
    settled: (fresh, fields) => {
      baseline.values = { ...baseline.values, ...pickFields(contactValuesOf(fresh), fields) };
    },
    // ¿Hay algo escrito sin guardar? (al salir de la página, el navegador pregunta)
    isDirty: () => isDirty(),
    // Cambiaron las categorías (aquí o en otra pestaña o dispositivo): las
    // casillas se ponen al día, y una categoría que ya no existe deja de contar
    // como marcada en la base
    categoriesChanged: () => {
      const known = new Set(state.categories.map((category) => category.id));
      baseline.categoryIds = baseline.categoryIds.filter((id) => known.has(id));
      if (form.isConnected) refreshCategoryChecks(form);
    },
    // El contacto ya no existe (ya se avisó): no hay nada que guardar. El
    // formulario se cierra, sin volver a la ficha, y el foco va a la tarjeta de al lado.
    gone: () => {
      reopenOnClose = false;
      uncertain = false;
      leavingFocus = neighborOpenButton(contactId);
      close();
    },
  };
  openForms.set(contactId, formHooks);

  // ¿Hay algo escrito que no esté en la base?
  function isDirty() {
    return form.elements.new_category.value.trim() !== ''
      || form.elements.follow_up_on.validity.badInput
      || formSnapshot(form) !== baseline.snapshot
      || Object.keys(changedValues(baseline.values, contactFormValues(form))).length > 0
      || !sameIds(checkedCategoryIds(form), baseline.categoryIds);
  }

  // ¿Se escribió algo en el formulario mientras se guardaba? (snapshot: lo que
  // había al pulsar «Guardar cambios»)
  function typedWhileSaving(snapshot) {
    return formSnapshot(form) !== snapshot
      || form.elements.new_category.value.trim() !== ''
      || form.elements.follow_up_on.validity.badInput
      || !sameIds(checkedCategoryIds(form), baseline.categoryIds);
  }

  // Lo que el formulario muestra distinto de la base sin que se haya escrito
  // (un estado o un seguimiento que una revisión de fondo supo que no quedó),
  // dicho en palabras: «el estado», «el estado y el próximo paso»… ('' si es otra cosa)
  function leftoverText() {
    const names = Object.keys(changedValues(baseline.values, contactFormValues(form)))
      .map((key) => LEFTOVER_LABELS[key]);
    if (names.length === 0 || names.some((name) => !name)) return '';
    return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
  }

  function uncertainCloseQuestion() {
    return {
      title: '¿Cerrar sin saber si se guardó?',
      message: created
        ? 'La conexión no respondió y no se sabe si tus últimos cambios quedaron guardados. Si cierras, se seguirá revisando y te avisaré si quedaron o no. Lo que no se haya guardado se perderá.'
        : 'La conexión no respondió y no se sabe si este contacto quedó creado. Si cierras, se seguirá revisando y te avisaré si quedó o no: no lo vuelvas a crear mientras tanto. Lo que no se haya guardado se perderá.',
      confirmLabel: 'Cerrar el formulario',
      cancelLabel: 'Seguir editando',
    };
  }

  const saveLabel = () => (created ? 'Guardar cambios' : 'Crear contacto');

  // Desde que la fila existe, el formulario edita ese contacto
  function showAsEdit() {
    const title = `Editar: ${findContact(contactId)?.business_name ?? baseline.values.business_name}`;
    qs('.modal__title', element).textContent = title;
    element.setAttribute('aria-label', title);
    submit.textContent = 'Guardar cambios';
  }

  // Un error a mitad de camino, o sin respuesta: se lee la fila para saber qué
  // quedó. outcome: 'saved' | 'partial' | 'not_saved' | 'gone' | 'unknown'.
  // fields: ¿quedaron los datos enviados? (fieldsSent: ¿se envió alguno?)
  // categories: 'saved' | 'not_saved' | 'mixed' (a medias) | 'unchanged' (no se tocaron)
  async function reconcile(sent, isCreate) {
    const read = nextRead();
    let fresh;
    try {
      fresh = await fetchContact(contactId, { signal: timeoutSignal(RELOAD_TIMEOUT_MS) });
    } catch (readError) {
      if (!isGoneError(readError)) {
        console.error(readError);
        // No se sabe qué quedó: lo enviado deja de contar como «igual a la base».
        // Así el siguiente «Guardar cambios» lo vuelve a enviar, aunque mientras
        // tanto se haya devuelto en el formulario a como estaba.
        if (!isCreate) {
          baseline.values = { ...baseline.values, ...pickFields({}, Object.keys(sent.changes)) };
          if (sent.categoriesChanged) baseline.categoryIds = null;
        }
        return { outcome: 'unknown' };
      }
      return { outcome: isCreate ? 'not_saved' : 'gone' };
    }
    if (deletedIds.has(contactId)) return { outcome: 'gone' };
    created = true;
    markLocalChange(contactId);
    applyRead(fresh, read);
    renderAll();
    const keys = Object.keys(sent.changes);
    const fieldsSent = keys.length > 0;
    const fields = !fieldsSent || storedMatches(fresh, sent.changes);
    // Las categorías se comparan con las enviadas y con las que había antes:
    // si no son ni unas ni otras, el cambio quedó a medias
    let categories = 'unchanged';
    if (sent.categoriesChanged) {
      if (sameIds(fresh.category_ids, sent.categoryIds)) categories = 'saved';
      // Sin saber cuáles había antes (un intento anterior quedó en duda), no se
      // puede decir que quedaron a medias: no quedaron las que se pidieron
      else if (isCreate || !baseline.categoryIds || sameIds(fresh.category_ids, baseline.categoryIds)) categories = 'not_saved';
      else categories = 'mixed';
    }
    // De aquí en adelante el formulario se compara con lo que quedó en la base
    const stored = contactValuesOf(fresh);
    baseline.values = { ...baseline.values, ...Object.fromEntries(keys.map((key) => [key, stored[key]])) };
    if (sent.categoriesChanged) baseline.categoryIds = [...fresh.category_ids];
    const detail = { fields, fieldsSent, categories, isCreate };
    if (fields && (categories === 'saved' || categories === 'unchanged')) return { outcome: 'saved', ...detail };
    // Al crear, la fila ya existe: lo que falta se completa con «Guardar cambios»
    const someSaved = isCreate || (fieldsSent && fields) || categories === 'saved' || categories === 'mixed';
    return { outcome: someSaved ? 'partial' : 'not_saved', ...detail };
  }

  // Guarda el formulario. Corre en la fila de escrituras del contacto (un cambio
  // de estado pendiente termina antes). Devuelve qué pasó: no lanza errores.
  async function saveForm(payload) {
    if (deletedIds.has(contactId)) return { outcome: 'gone' };
    const signal = timeoutSignal(SAVE_TIMEOUT_MS);
    // 1. La categoría nueva, si se escribió una. Queda marcada y el campo se
    //    vacía: si algo falla después, el reintento no la vuelve a crear. Si
    //    mientras tanto se escribió otra cosa en el campo, eso no se borra.
    const typedCategory = form.elements.new_category.value;
    try {
      const newCategoryId = await ensureCategory(typedCategory, { signal });
      if (newCategoryId) {
        if (form.elements.new_category.value === typedCategory) form.elements.new_category.value = '';
        refreshCategoryChecks(form, [newCategoryId]);
        renderAll();
      }
    } catch (error) {
      console.error(error);
      return { outcome: 'category_failed', error };
    }
    // 2. El contacto y sus categorías (al editar, solo lo que cambió)
    const isCreate = !created;
    const categoryIds = checkedCategoryIds(form);
    const sent = {
      changes: isCreate ? payload : changedValues(baseline.values, payload),
      categoryIds,
      categoriesChanged: isCreate || !sameIds(categoryIds, baseline.categoryIds),
    };
    lastSent = sent;
    lastIntent = setIntent(contactId, [
      ...Object.keys(sent.changes),
      ...(sent.categoriesChanged ? ['category_ids'] : []),
    ]);
    try {
      if (isCreate) {
        await createContact(contactId, payload, categoryIds, { signal });
      } else {
        const fieldsSent = Object.keys(sent.changes).length > 0;
        if (fieldsSent) await updateContact(contactId, sent.changes, { signal });
        if (sent.categoriesChanged) await setContactCategories(contactId, categoryIds, { signal });
        // Escribir datos (0 filas) o marcar categorías (la base no acepta
        // categorías de un contacto que no existe) descubre que se eliminó.
        // Quitarle todas, o no cambiar nada, no da error: se mira después. Si
        // no se puede mirar, lo enviado igual quedó.
        if (!fieldsSent && !(sent.categoriesChanged && categoryIds.length > 0)) {
          try {
            await fetchContact(contactId, { signal });
          } catch (error) {
            if (isGoneError(error)) return { outcome: 'gone', sent, error };
            console.error(error);
          }
        }
      }
      return { outcome: 'saved', sent };
    } catch (error) {
      console.error(error);
      if (isGoneError(error) && !isCreate) return { outcome: 'gone', sent, error };
      // Una categoría marcada ya no existe: sale del formulario
      if (isMissingCategoryError(error)) await reloadFormCategories(form);
      return { ...(await reconcile(sent, isCreate)), sent, error };
    }
  }

  // Quedó todo en la base
  function finishSaved(sent, snapshot) {
    if (pageWiped) return;
    uncertain = false;
    created = true;
    const now = new Date().toISOString();
    const current = findContact(contactId) ?? { created_at: now, last_contact_at: null, category_ids: [] };
    replaceContact({
      ...current,
      ...sent.changes,
      id: contactId,
      category_ids: sent.categoriesChanged ? sent.categoryIds : current.category_ids,
      updated_at: now,
    });
    markLocalChange(contactId);
    baseline.values = { ...baseline.values, ...sent.changes };
    if (sent.categoriesChanged) baseline.categoryIds = [...sent.categoryIds];
    baseline.snapshot = snapshot;
    renderAll();
    const refreshed = refreshContact(contactId);
    // Lo que se escribió mientras se guardaba sigue en el formulario, sin guardar.
    // También puede quedar algo distinto de la base sin que nadie escribiera: una
    // revisión de fondo supo, mientras se guardaba, que un estado o un seguimiento
    // anterior no quedó, y el formulario sigue mostrándolo.
    if (isDirty()) {
      announced = true;
      showAsEdit();
      showToast(typedWhileSaving(snapshot) || !leftoverText()
        ? 'Se guardó, pero lo que escribiste mientras se guardaba todavía no. Revísalo y pulsa «Guardar cambios».'
        : `Se guardó, pero el formulario todavía muestra algo que no está en la base: ${leftoverText()}. Si es lo que quieres, pulsa «Guardar cambios».`, 'warning');
      return;
    }
    reopenOnClose = false;
    close();
    showToast(contact || announced ? 'Contacto actualizado' : 'Contacto creado', 'success');
    if (reopenSheet || !contact) {
      // La ficha se abre ya, con lo guardado; la relectura la completa al llegar
      const sheet = openContactSheet(contactId);
      refreshed.then(() => {
        if (sheet?.isConnected) paintSheetMeta(sheet, contactId);
      });
    }
  }

  function showSaveProblem({ outcome, error, fields, fieldsSent, categories, isCreate }) {
    if (outcome === 'category_failed') {
      if (error?.code === 'CRM_INVALID') {
        showToast('La nueva categoría necesita al menos 2 letras.', 'warning');
        form.elements.new_category.focus();
      } else if (isUncertainError(error)) {
        showToast(`La conexión no respondió y no se pudo confirmar si se creó la categoría nueva. Vuelve a pulsar «${saveLabel()}»: no quedará repetida.`, 'error');
      } else {
        showToast('No se pudo crear la categoría nueva. Intenta de nuevo.', 'error');
      }
      return;
    }
    // No quedó todo: el formulario sigue abierto con lo escrito. Solo queda en
    // duda si no se pudo leer la base, o si se leyó y todavía no aparece nada
    // (una relectura que mostró qué quedó y qué no, ya no deja dudas)
    uncertain = outcome === 'unknown' || (outcome === 'not_saved' && isUncertainError(error));
    if (created) showAsEdit();
    const label = saveLabel();
    let message;
    if (isMissingCategoryError(error)) {
      message = `${fieldsSent && fields ? 'Los datos se guardaron, pero u' : 'U'}na de las categorías marcadas ya no existe. Revisa las categorías y vuelve a pulsar «${label}».`;
    } else if (error?.code === '23514') {
      message = `La base de datos no aceptó uno de los datos (muy largo o con un formato no válido). Revísalos y vuelve a pulsar «${label}».`;
    } else if (outcome === 'unknown') {
      message = `La conexión no respondió y no se pudo confirmar si se guardó. Cuando vuelva, pulsa otra vez «${label}»: no quedará repetido.`;
    } else if (outcome === 'partial') {
      message = `${partialSaveText({ fields, fieldsSent, categories, isCreate })} Vuelve a pulsar «${label}» para terminar.`;
    } else if (uncertain) {
      message = `La conexión no respondió y por ahora no aparece guardado. Vuelve a pulsar «${label}»: no quedará repetido.`;
    } else {
      message = 'No se pudo guardar el contacto. Revisa tu conexión e intenta de nuevo.';
    }
    showToast(message, 'error');
  }

  // Cancelar descarta sin preguntar. Si el último guardado quedó en duda,
  // primero avisa que se seguirá revisando (para no volver a crearlo)
  cancel.addEventListener('click', () => {
    if (isBusy(form)) {
      showToast(WAIT_SAVING, 'info');
      return;
    }
    if (uncertain) requestClose();
    else close();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (isBusy(form)) return;
    const payload = readContactForm(form);
    if (!payload) return;
    // Lo que había en el formulario al pulsar: lo que se escriba mientras se
    // guarda no se pierde (queda como cambio sin guardar)
    const snapshot = formSnapshot(form);
    setBusy(form, submit, true);
    cancel.setAttribute('aria-disabled', 'true');
    let result;
    try {
      result = await queueWrite(contactId, () => saveForm(payload));
    } catch (error) {
      console.error(error);
      result = { outcome: 'failed', error };
    } finally {
      setBusy(form, submit, false);
      cancel.removeAttribute('aria-disabled');
      settleIntent(lastIntent);
    }
    // Si mientras tanto se supo que el contacto ya no existe, ya se avisó (y el
    // formulario se cerró)
    if (pageWiped || deletedIds.has(contactId)) return;
    if (result.outcome === 'saved') {
      finishSaved(result.sent, snapshot);
    } else if (result.outcome === 'gone') {
      uncertain = false;
      contactVanished(contactId);
    } else {
      // La base lo rechazó y no cambió nada: si algo anterior quedó en duda
      // (un estado, un seguimiento), su revisión de fondo lo sigue juzgando
      if (result.outcome === 'not_saved' && !isUncertainError(result.error)) releaseIntent(lastIntent);
      showSaveProblem(result);
    }
  });

  form.elements.business_name.focus();
}

// ---------------------------------------------------------------------------
// Gestión de categorías
// ---------------------------------------------------------------------------

// La ventana «Categorías» abierta (hay a lo más una). Lo que termine después
// de cerrar la ventana en la que empezó se pinta en la que esté abierta.
let categoriesWindow = null;
// Categorías con un cambio en camino (id -> 'rename' | 'delete') y las que se
// están creando (por su slug): siguen ocupadas aunque su ventana se cierre y
// se abra otra
const categoryOps = new Map();
const creatingCategories = new Set();

// Pinta la página con las categorías de ahora, la ventana «Categorías» si está
// abierta (options: ver su refresh) y las casillas de los formularios abiertos
function repaintCategories(options = {}) {
  openForms.forEach((hooks) => hooks.categoriesChanged?.());
  if (categoriesWindow?.element.isConnected) categoriesWindow.refresh(options);
  else renderAll();
}

// Marca en la ventana abierta las filas con un cambio en camino, sin rehacerlas
// (el foco y lo escrito no se tocan)
function paintCategoryOps() {
  if (!categoriesWindow?.element.isConnected) return;
  qsa('#category-list-slot [data-category]', categoriesWindow.element).forEach((item) => {
    const op = categoryOps.get(item.dataset.category);
    setBusy(qs('[data-category-form]', item), qs('[data-save-category]', item), op === 'rename');
    const button = qs('[data-delete-category]', item);
    if (op === 'delete') {
      button.dataset.busy = 'true';
      button.dataset.armed = 'false';
      button.setAttribute('aria-disabled', 'true');
      button.textContent = 'Eliminando…';
    } else if (isBusy(button)) {
      // La fila sigue ahí (no se eliminó): hay que confirmar otra vez
      button.dataset.busy = 'false';
      button.removeAttribute('aria-disabled');
      button.textContent = 'Eliminar';
    }
  });
}

function categoriesListHtml() {
  if (state.categories.length === 0) {
    return '<p class="crm-sheet__empty">Aún no hay categorías.</p>';
  }
  return `<ul class="crm-category-list">${state.categories
    .map((category) => {
      const total = state.contacts.filter((contact) => contact.category_ids.includes(category.id)).length;
      const id = escapeHtml(category.id);
      const op = categoryOps.get(category.id);
      const deleting = op === 'delete';
      return `
        <li class="crm-category-list__item" data-category="${id}">
          <form class="crm-category-list__form" data-category-form data-busy="${op === 'rename'}" novalidate autocomplete="off">
            <label class="visually-hidden" for="cat-${id}">Nombre de la categoría</label>
            <input class="form-field__input" id="cat-${id}" name="name" type="text" maxlength="60" autocomplete="off" value="${escapeHtml(category.name)}" />
            <span class="crm-category-list__count">${total} ${total === 1 ? 'contacto' : 'contactos'}</span>
            <button class="btn btn--secondary btn--small" type="submit" data-save-category aria-disabled="${op === 'rename'}">Guardar</button>
            <button class="btn btn--ghost btn--small crm-danger-link" type="button" data-delete-category${deleting ? ' data-busy="true" aria-disabled="true"' : ''}>${deleting ? 'Eliminando…' : 'Eliminar'}</button>
          </form>
        </li>`;
    })
    .join('')}</ul>`;
}

function openCategoriesModal() {
  const { element } = openModal({
    title: 'Categorías del directorio',
    contentHtml: `
      <p class="crm-modal-note">Sirven para agrupar a los contactos por rubro (gorras, belleza, suplementos…). Un contacto puede tener varias. Para renombrar una, cambia el nombre y pulsa Enter o «Guardar».</p>
      <form class="crm-category-new" id="category-new-form" novalidate autocomplete="off">
        <label class="visually-hidden" for="category-new-name">Nombre de la nueva categoría</label>
        <input class="form-field__input" id="category-new-name" type="text" maxlength="60" autocomplete="off" placeholder="Nueva categoría" />
        <button class="btn btn--primary btn--small" type="submit">Agregar</button>
      </form>
      <div id="category-list-slot" tabindex="-1" role="group" aria-label="Lista de categorías">${categoriesListHtml()}</div>`,
    onClose: () => {
      if (categoriesWindow?.element === element) categoriesWindow = null;
    },
  });
  element.querySelector('.modal__dialog').classList.add('crm-modal');
  const slot = qs('#category-list-slot', element);
  const rowOf = (id) => qsa('[data-category]', slot).find((item) => item.dataset.category === id) ?? null;

  // Rehace la lista con las categorías de ahora sin perder lo escrito (y aún
  // sin guardar) en otras filas: lo que difiere de lo que se pintó en la fila,
  // salvo que ya sea lo guardado (un nombre que otra pestaña cambió no cuenta
  // como escrito aquí). Las filas con un cambio en camino siguen ocupadas.
  // El foco vuelve a donde estaba (misma fila, mismo control y cursor). Si su
  // fila ya no existe, no pasa a otro campo de texto (lo que se estuviera
  // escribiendo caería ahí): si estaba en un botón de la fila y se indicó otra
  // fila (la de al lado de una que se eliminó), va a esa; si no, a la lista.
  // Y se avisa que esa categoría ya no existe, salvo que esta pestaña la haya
  // eliminado o la esté cambiando (eso lo dice su propio aviso). Si el foco
  // está fuera de la lista, no se le quita.
  const refresh = ({ focusId = null } = {}) => {
    const active = document.activeElement;
    const activeRow = active && slot.contains(active) ? active.closest('[data-category]') : null;
    const focusState = activeRow ? {
      id: activeRow.dataset.category,
      name: qs('input[name="name"]', activeRow).defaultValue,
      control: ['data-save-category', 'data-delete-category'].find((name) => active.hasAttribute(name)) ?? null,
      start: active.selectionStart ?? null,
      end: active.selectionEnd ?? null,
    } : null;
    const edits = new Map();
    qsa('[data-category]', slot).forEach((item) => {
      const input = qs('input[name="name"]', item);
      if (input.value === input.defaultValue) return;
      const saved = state.categories.find((category) => category.id === item.dataset.category);
      if (saved && input.value.trim() !== saved.name) edits.set(saved.id, input.value);
    });
    slot.innerHTML = categoriesListHtml();
    edits.forEach((value, id) => {
      const row = rowOf(id);
      if (row) qs('input[name="name"]', row).value = value;
    });
    renderAll();
    if (!focusState) return;
    const row = rowOf(focusState.id);
    if (row) {
      const target = qs(focusState.control ? `[${focusState.control}]` : 'input[name="name"]', row);
      target.focus();
      if (!focusState.control && focusState.start !== null) target.setSelectionRange(focusState.start, focusState.end);
      return;
    }
    const fallback = focusState.control && focusId ? rowOf(focusId) : null;
    (fallback ? qs('input[name="name"]', fallback) : slot).focus();
    if (!categoryOps.has(focusState.id) && !deletedCategories.has(focusState.id)) {
      showToast(`La categoría «${focusState.name}» ya no existe: se eliminó en otra pestaña o dispositivo.`, 'warning');
    }
  };
  categoriesWindow = { element, refresh };

  const NO_ANSWER = 'La conexión no respondió';
  const CHECK_LATER = 'Cuando vuelva la conexión, cierra y abre otra vez «Categorías» para revisarlo.';

  // La categoría de una fila, como está ahora. Si ya no está (no debería
  // quedar una fila así), la lista se rehace y lo explica.
  const savedCategoryOf = (item) => {
    const category = state.categories.find((entry) => entry.id === item.dataset.category) ?? null;
    if (!category) refresh();
    return category;
  };

  qs('#category-new-form', element).addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (isBusy(form)) {
      showToast(WAIT_SAVING, 'info');
      return;
    }
    const input = qs('#category-new-name', element);
    const name = input.value.trim();
    const slug = slugify(name);
    if (name.length < 2 || !slug) {
      showToast('Escribe un nombre de al menos 2 letras', 'warning');
      input.focus();
      return;
    }
    // Ya se está creando (desde una ventana que se cerró)
    if (creatingCategories.has(slug)) {
      showToast(WAIT_SAVING, 'info');
      return;
    }
    if (state.categories.some((category) => category.slug === slug)) {
      showToast('Esa categoría ya existe', 'warning');
      return;
    }
    // La que quedó en la base pasa a la página, salvo que una relectura ya la
    // haya traído (lo de la página es igual o más nuevo: un renombre posterior)
    // o que ya haya salido de la lista (se eliminó mientras llegaba la
    // respuesta). El campo de la ventana abierta se vacía si todavía dice lo
    // que se envió: lo que se escribió mientras se guardaba no se borra.
    const addCategory = (row) => {
      const field = categoriesWindow?.element.isConnected ? qs('#category-new-name', categoriesWindow.element) : null;
      if (field && field.value.trim() === name) field.value = '';
      if (removedCategories.has(row.id) || state.categories.some((category) => category.id === row.id)) return;
      setCategories([...state.categories, row]);
      repaintCategories();
    };
    form.dataset.busy = 'true';
    creatingCategories.add(slug);
    savesInFlight += 1;
    try {
      let created = null;
      let failure = null;
      try {
        created = await createCrmCategory({ name, slug }, { signal: timeoutSignal(SAVE_TIMEOUT_MS) });
      } catch (error) {
        failure = error;
      }
      if (pageWiped) return;
      if (created) {
        addCategory(created);
        // Si ya se eliminó mientras llegaba la respuesta, no se anuncia
        if (!removedCategories.has(created.id)) showToast('Categoría creada', 'success');
        return;
      }
      console.error(failure);
      const uncertain = isUncertainError(failure);
      if (!uncertain && failure?.code !== '23505') {
        showToast('No se pudo crear la categoría', 'error');
        return;
      }
      // Sin respuesta, o la base dice que ya existe (otra pestaña, o un intento
      // anterior que sí quedó): la lista de la base dice qué hay
      const fresh = await reloadCategories();
      if (pageWiped) return;
      const row = fresh?.find((category) => category.slug === slug);
      if (row) {
        addCategory(row);
        if (uncertain && row.name === name) showToast('Categoría creada', 'success');
        else showToast('Esa categoría ya existe: ya aparece en la lista', 'warning');
      } else if (!fresh) {
        if (uncertain) showToast(`${NO_ANSWER} y no se pudo confirmar si se creó «${name}». Cuando vuelva la conexión, cierra y abre otra vez «Categorías»: si no aparece, vuelve a agregarla.`, 'error');
        else showToast('Esa categoría ya existe, pero no se pudo actualizar la lista. Cierra y abre otra vez «Categorías» para verla.', 'warning');
      } else {
        showToast(uncertain ? `${NO_ANSWER} y no se pudo crear la categoría. Intenta de nuevo.` : 'No se pudo crear la categoría. Intenta de nuevo.', 'error');
      }
    } finally {
      savesInFlight -= 1;
      creatingCategories.delete(slug);
      form.dataset.busy = 'false';
    }
  });

  // Guardar el nombre: con el botón o con Enter dentro de la fila
  slot.addEventListener('submit', async (event) => {
    const form = event.target.closest('[data-category-form]');
    if (!form) return;
    event.preventDefault();
    const category = savedCategoryOf(form.closest('[data-category]'));
    if (!category) return;
    if (categoryOps.has(category.id)) {
      showToast(WAIT_SAVING, 'info');
      return;
    }
    const input = form.elements.name;
    const name = input.value.trim();
    const slug = slugify(name);
    if (name.length < 2 || !slug) {
      showToast('Escribe un nombre de al menos 2 letras', 'warning');
      input.focus();
      return;
    }
    if (name === category.name) return;
    if (state.categories.some((entry) => entry.slug === slug && entry.id !== category.id)) {
      showToast('Ya existe otra categoría con ese nombre', 'warning');
      input.focus();
      return;
    }
    // Lo que quedó en la base para esta categoría pasa a la página
    const putCategory = (row) => {
      setCategories(state.categories.map((entry) => (entry.id === row.id ? row : entry)));
      repaintCategories();
    };
    categoryOps.set(category.id, 'rename');
    savesInFlight += 1;
    paintCategoryOps();
    try {
      let updated = null;
      let failure = null;
      try {
        updated = await updateCrmCategory(category.id, { name, slug }, { signal: timeoutSignal(SAVE_TIMEOUT_MS) });
      } catch (error) {
        failure = error;
      }
      if (pageWiped) return;
      if (updated) {
        putCategory(updated);
        showToast('Categoría actualizada', 'success');
        return;
      }
      console.error(failure);
      const uncertain = isUncertainError(failure);
      const taken = failure?.code === '23505';
      if (!uncertain && !taken && !isGoneError(failure)) {
        showToast('No se pudo actualizar la categoría', 'error');
        return;
      }
      // Sin respuesta, no la encontró, o el nombre ya lo tiene otra: la lista
      // de la base dice qué hay (se compara el nombre: «calzado» y «Calzado»
      // dan el mismo slug)
      const fresh = await reloadCategories();
      if (pageWiped) return;
      const now = fresh?.find((entry) => entry.id === category.id);
      if (fresh && !now) {
        // Ya no existe: sale de la lista (si la relectura no la sacó ya)
        if (state.categories.some((entry) => entry.id === category.id)) {
          setCategories(state.categories.filter((entry) => entry.id !== category.id));
          repaintCategories();
        }
        if (!deletedCategories.has(category.id)) {
          showToast(`La categoría «${category.name}» ya no existe: se eliminó en otra pestaña o dispositivo.`, 'warning');
        }
      } else if (taken) {
        showToast('Ya existe otra categoría con ese nombre', 'error');
      } else if (!fresh) {
        showToast(uncertain
          ? `${NO_ANSWER} y no se pudo confirmar si se cambió el nombre de «${category.name}». ${CHECK_LATER}`
          : 'No se pudo actualizar la categoría', 'error');
      } else if (now.name === name) {
        putCategory(now);
        showToast('Categoría actualizada', 'success');
      } else {
        showToast(uncertain ? `${NO_ANSWER} y no se pudo cambiar el nombre. Intenta de nuevo.` : 'No se pudo actualizar la categoría', 'error');
      }
    } finally {
      savesInFlight -= 1;
      categoryOps.delete(category.id);
      paintCategoryOps();
    }
  });

  slot.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-delete-category]');
    if (!button) return;
    const item = button.closest('[data-category]');
    const category = savedCategoryOf(item);
    if (!category) return;
    if (categoryOps.has(category.id)) {
      showToast(WAIT_SAVING, 'info');
      return;
    }
    // Segundo clic para confirmar, sin abrir otro modal encima de este
    if (button.dataset.armed !== 'true') {
      button.dataset.armed = 'true';
      button.dataset.armedAt = String(Date.now());
      button.textContent = '¿Seguro? Clic otra vez';
      setTimeout(() => {
        if (!button.isConnected || isBusy(button)) return;
        button.dataset.armed = 'false';
        button.textContent = 'Eliminar';
      }, 4000);
      return;
    }
    if (Date.now() - Number(button.dataset.armedAt) < CONFIRM_DELAY_MS) return;
    // Si el foco seguía en el botón de la fila borrada, pasa a la siguiente (o
    // a la anterior)
    const items = qsa('[data-category]', slot);
    const position = items.indexOf(item);
    const neighborId = (items[position + 1] ?? items[position - 1])?.dataset.category ?? null;
    // ¿Quedó eliminada? Sin respuesta, la lista de la base lo dice (no lanza errores)
    const deleteAndCheck = async () => {
      let failure = null;
      try {
        await deleteCrmCategory(category.id, { signal: timeoutSignal(SAVE_TIMEOUT_MS) });
        return true;
      } catch (error) {
        failure = error;
      }
      if (pageWiped) return false;
      console.error(failure);
      if (!isUncertainError(failure)) {
        showToast('No se pudo eliminar la categoría', 'error');
        return false;
      }
      const fresh = await reloadCategories({ focusId: neighborId });
      if (pageWiped) return false;
      if (!fresh) {
        // Si después sale de la lista, fue este borrado: se confirmará entonces
        deletesInDoubt.add(category.id);
        showToast(`${NO_ANSWER} y no se pudo confirmar si se eliminó «${category.name}». ${CHECK_LATER}`, 'error');
        return false;
      }
      if (fresh.some((entry) => entry.id === category.id)) {
        showToast(`${NO_ANSWER} y no se pudo eliminar la categoría. Intenta de nuevo.`, 'error');
        return false;
      }
      return true;
    };
    categoryOps.set(category.id, 'delete');
    // Un intento anterior que quedó en duda: lo dirá este
    deletesInDoubt.delete(category.id);
    savesInFlight += 1;
    paintCategoryOps();
    let deleted = false;
    try {
      deleted = await deleteAndCheck();
    } finally {
      savesInFlight -= 1;
      if (deleted) deletedCategories.add(category.id);
      categoryOps.delete(category.id);
      paintCategoryOps();
    }
    if (pageWiped || !deleted) return;
    // Los contactos se conservan: solo pierden esa categoría (ver setCategories)
    setCategories(state.categories.filter((entry) => entry.id !== category.id));
    repaintCategories({ focusId: neighborId });
    showToast('Categoría eliminada (los contactos se conservan)', 'success');
  });

  // Lo que otra pestaña o dispositivo cambió (o un cambio que no se pudo
  // confirmar) aparece al abrir: se relee sin hacer esperar
  reloadCategories();
}

// ---------------------------------------------------------------------------
// Exportar a Excel (CSV)
// ---------------------------------------------------------------------------

function exportContacts() {
  const contacts = filteredContacts();
  if (contacts.length === 0) {
    showToast('No hay contactos para exportar con estos filtros', 'warning');
    return;
  }
  const columns = [
    { label: 'Nombre', value: (c) => c.business_name },
    { label: 'Tipo', value: (c) => KIND_LABELS[c.kind] ?? c.kind },
    { label: 'Estado', value: (c) => STATUS_LABELS[c.status] ?? c.status },
    { label: 'Prioridad', value: (c) => PRIORITY_LABELS[c.priority] ?? c.priority },
    { label: 'Categorías', value: (c) => categoryNames(c) },
    { label: 'Persona de contacto', value: (c) => c.contact_name },
    { label: 'Cargo', value: (c) => c.contact_role },
    { label: 'Teléfonos', value: (c) => c.phones.map(formatPhone) },
    { label: 'WhatsApp', value: (c) => c.phones.map(whatsappUrl).filter(Boolean) },
    { label: 'Correo', value: (c) => c.email },
    { label: 'Sitio web', value: (c) => c.website },
    { label: 'Instagram', value: (c) => c.instagram },
    { label: 'Facebook', value: (c) => c.facebook },
    { label: 'TikTok', value: (c) => c.tiktok },
    { label: 'Dirección', value: (c) => c.address },
    { label: 'Centro comercial', value: (c) => c.mall },
    { label: 'Local', value: (c) => c.unit },
    { label: 'Sector', value: (c) => c.sector },
    { label: 'Ciudad', value: (c) => c.city },
    { label: 'Qué ofrece o busca', value: (c) => c.description },
    { label: 'Etiquetas', value: (c) => c.tags },
    { label: 'Próximo paso', value: (c) => c.next_step },
    { label: 'Fecha de seguimiento', value: (c) => c.follow_up_on ?? '' },
    { label: 'Último contacto', value: (c) => (c.last_contact_at ? formatDate(c.last_contact_at) : '') },
    { label: 'Notas', value: (c) => c.notes },
    { label: 'Razón social', value: (c) => c.legal_name },
    { label: 'Fuente', value: (c) => c.source },
  ];
  const blob = new Blob([toCsv(contacts, columns)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `directorio-stocki-${todayIso()}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(contacts.length === 1 ? 'Exportado 1 contacto' : `Exportados ${contacts.length} contactos`, 'success');
}

// ---------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------

function kindFromHash() {
  const hash = window.location.hash.replace('#', '');
  return KIND_TABS.find((tab) => tab.hash === hash)?.kind ?? 'todos';
}

function bindEvents() {
  qsa('[data-kind]').forEach((tab) => {
    tab.addEventListener('click', () => {
      const { hash } = KIND_TABS.find((item) => item.kind === tab.dataset.kind);
      window.location.hash = hash;
    });
  });
  window.addEventListener('hashchange', () => {
    state.kind = kindFromHash();
    renderAll();
  });

  qs('#crm-summary').addEventListener('click', (event) => {
    const button = event.target.closest('[data-status-filter]');
    if (!button) return;
    const filter = button.dataset.statusFilter;
    // Un segundo clic sobre el resumen activo quita el filtro
    state.status = state.status === filter ? '' : filter;
    renderAll();
  });

  let searchTimer = null;
  qs('#crm-search').addEventListener('input', (event) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = event.target.value;
      renderList();
    }, 150);
  });

  qs('#crm-status-filter').addEventListener('change', (event) => {
    state.status = event.target.value;
    renderAll();
  });
  qs('#crm-category-filter').addEventListener('change', (event) => {
    state.category = event.target.value;
    renderList();
  });
  qs('#crm-sort').addEventListener('change', (event) => {
    state.sort = event.target.value;
    renderList();
  });
  qs('#clear-filters-button').addEventListener('click', () => {
    state.search = '';
    state.status = '';
    state.category = '';
    const search = qs('#crm-search');
    search.value = '';
    renderAll();
    // El botón se oculta al no haber filtros: el foco pasa al buscador
    search.focus();
  });

  const results = qs('#crm-results');
  results.addEventListener('click', (event) => {
    const opener = event.target.closest('[data-open-contact]');
    if (opener) openContactSheet(opener.dataset.openContact);
  });
  // Estado desde la tarjeta (ver statusSelectKeydown)
  const cardSelect = (event) => event.target.closest?.('[data-status-contact]') ?? null;
  results.addEventListener('keydown', (event) => {
    const select = cardSelect(event);
    if (select) {
      statusSelectKeydown(event, select, saveCardStatus, () => findContact(select.dataset.statusContact)?.status);
    }
  });
  results.addEventListener('change', (event) => {
    const select = cardSelect(event);
    if (select) statusSelectChange(select, saveCardStatus, () => findContact(select.dataset.statusContact)?.status);
  });
  results.addEventListener('focusout', (event) => {
    const select = cardSelect(event);
    if (select) statusSelectBlur(select, saveCardStatus);
  });

  qs('#new-contact-button').addEventListener('click', () => openContactForm());
  qs('#categories-button').addEventListener('click', openCategoriesModal);
  qs('#export-button').addEventListener('click', exportContacts);
}

// ---------------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------------

// Al cerrar sesión, o al irse de la página, no queda nada del directorio a la
// vista: el botón Atrás no debe mostrarlo (ni dejar exportarlo) sin sesión
function forgetEverything() {
  // Lo que llegue después (respuestas en camino, revisiones en segundo plano)
  // ya no abre fichas ni muestra avisos, y lo que iba en camino se corta
  pageWiped = true;
  wipeController.abort();
  document.documentElement.style.visibility = 'hidden';
  state.loaded = false;
  state.contacts = [];
  state.categories = [];
  statusSaves.clear();
  pendingCreates.clear();
  pendingActivities.clear();
  pendingDeletes.clear();
  unconfirmedStatus.clear();
  // Incluye lo enviado de un seguimiento en duda (intent.followUpSent)
  intents.clear();
  creatingCategories.clear();
  categoryOps.clear();
  deletedCategories.clear();
  deletesInDoubt.clear();
  removedCategories.clear();
  categoriesWindow = null;
  openSheets.clear();
  openForms.clear();
  hiddenToasts.length = 0;
  qsa('.modal').forEach((modal) => modal.remove());
  qs('#toast-container')?.replaceChildren();
  qs('main')?.replaceChildren();
}

function guardPrivateData(adminId) {
  // El navegador guarda la página en memoria para el botón Atrás (bfcache): se
  // vacía al salir y, si se vuelve a ella, se recarga (y se pide la sesión otra vez)
  window.addEventListener('pagehide', (event) => {
    if (event.persisted) forgetEverything();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) window.location.reload();
  });
  // Se cerró la sesión, o entró otra cuenta en este navegador (aquí o en otra
  // pestaña: un enlace para confirmar un correo o recuperar una contraseña, otro
  // inicio de sesión): se borra todo y se recarga, con lo que la página vuelve a
  // pedir la sesión de un administrador. Con otra cuenta, además, la base
  // respondería «0 filas» a todo y la página creería que los contactos ya no
  // existen. Cada pestaña del sitio avisa SIGNED_IN al abrirse: si es la misma
  // cuenta, no pasa nada.
  let leaving = false;
  supabase.auth.onAuthStateChange((_event, session) => {
    if (leaving || session?.user?.id === adminId) return;
    leaving = true;
    forgetEverything();
    setTimeout(() => window.location.reload(), 500);
  });
}

// ¿Se perdería algo al salir de la página? Lo escrito sin guardar, un guardado
// en camino o uno que no se sabe si quedó (su revisión de fondo no seguiría).
function hasUnsavedWork() {
  if (pageWiped) return false;
  if (writeQueues.size > 0 || statusSaves.size > 0 || pendingDeletes.size > 0 || savesInFlight > 0) return true;
  if (watchersPending()) return true;
  // Un guardado en camino, o un estado elegido con el teclado que se guarda al
  // salir del campo (al salir de la página el campo no alcanza a perder el
  // foco), salvo que ya sea el que tiene el contacto (por ejemplo, porque la
  // base rechazó el que se estaba guardando y volvió a ese)
  if (document.querySelector('[data-busy="true"]')) return true;
  const pendingStatus = qsa('select[data-pending="true"]').some((select) => {
    const contactId = select.dataset.statusContact ?? select.dataset.sheetStatus;
    return select.value !== findContact(contactId)?.status;
  });
  if (pendingStatus) return true;
  return [...openSheets.values()].some((hooks) => hooks.hasDrafts())
    || [...openForms.values()].some((hooks) => hooks.isDirty());
}

// Salir así (Atrás, recargar, cerrar la pestaña, un enlace): el navegador
// pregunta antes, como Escape en una ficha o un formulario. También al pulsar
// un teléfono o un correo: si los abre otra aplicación, la página sigue aquí;
// pero si el navegador los abre en una web (un correo web, por ejemplo), esta
// pestaña se va a esa web y lo que no se guardó se perdería.
function warnBeforeLeaving() {
  window.addEventListener('beforeunload', (event) => {
    if (!hasUnsavedWork()) return;
    event.preventDefault();
    event.returnValue = '';
  });
}

// Botones y filtros solo sirven con los datos cargados
function setToolbarEnabled(enabled) {
  [
    '#new-contact-button', '#categories-button', '#export-button',
    '#crm-search', '#crm-status-filter', '#crm-category-filter', '#crm-sort',
  ].forEach((selector) => {
    qs(selector).disabled = !enabled;
  });
}

async function loadData() {
  const container = qs('#crm-results');
  setLoading(container);
  setToolbarEnabled(false);
  try {
    // Sin límite de tiempo (con la red lenta, espera), pero se corta si la página se vacía
    const { signal } = wipeController;
    const [categories, contacts] = await Promise.all([fetchCrmCategories({ signal }), fetchContacts({ signal })]);
    // Si la página se vació mientras cargaba, los datos no vuelven a la memoria
    if (pageWiped) return;
    state.categories = sortCategories(categories);
    categoriesVersion += 1;
    state.contacts = contacts;
    state.loaded = true;
    setToolbarEnabled(true);
    renderAll();
  } catch (error) {
    if (pageWiped) return;
    console.error(error);
    qs('#crm-count').textContent = '';
    renderEmptyState(container, isMissingTableError(error)
      ? {
        title: 'Falta crear el directorio en la base de datos',
        text: 'Ejecuta el archivo supabase/directorio.sql en el editor SQL de Supabase y recarga esta página.',
      }
      : {
        title: 'No pudimos cargar el directorio',
        text: 'Recarga la página o revisa tu conexión.',
      });
  }
}

async function init() {
  initLayout();
  let profile = null;
  try {
    profile = await requireAuth({ roles: ['admin'] });
  } catch (error) {
    console.error(error);
    showToast('No se pudo verificar tu sesión', 'error');
    return;
  }
  if (!profile) return;

  state.kind = kindFromHash();
  guardPrivateData(profile.id);
  warnBeforeLeaving();
  bindEvents();
  await loadData();
}

init();
