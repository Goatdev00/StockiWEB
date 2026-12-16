// Archivo: /js/utils/crm.js
// Helpers puros del directorio (sin DOM ni red): catálogos de estados,
// teléfonos colombianos, enlaces seguros (WhatsApp, mapas, redes), fechas
// locales y CSV. Al no tocar el DOM se pueden probar con Node.

// --- Catálogos (deben coincidir con los CHECK de supabase/directorio.sql) ---

export const CONTACT_KINDS = [
  { value: 'cliente', label: 'Cliente', plural: 'Clientes' },
  { value: 'proveedor', label: 'Proveedor', plural: 'Proveedores' },
  { value: 'comprador', label: 'Comprador', plural: 'Compradores' },
];

export const CONTACT_STATUSES = [
  { value: 'por_contactar', label: 'Por contactar' },
  { value: 'contactado', label: 'Contactado' },
  { value: 'interesado', label: 'Interesado' },
  { value: 'negociando', label: 'Negociando' },
  { value: 'activo', label: 'Activo' },
  { value: 'en_pausa', label: 'En pausa' },
  { value: 'descartado', label: 'Descartado' },
];

// Estados en los que la conversación sigue abierta
export const IN_PROGRESS_STATUSES = ['contactado', 'interesado', 'negociando'];

// Un seguimiento deja de importar cuando el contacto se descarta
export const CLOSED_STATUSES = ['descartado'];

export const PRIORITIES = [
  { value: 'alta', label: 'Alta' },
  { value: 'media', label: 'Media' },
  { value: 'baja', label: 'Baja' },
];

// 'estado' lo escribe la base de datos al cambiar el estado: no se elige a mano
export const ACTIVITY_KINDS = [
  { value: 'nota', label: 'Nota' },
  { value: 'llamada', label: 'Llamada' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'visita', label: 'Visita' },
  { value: 'correo', label: 'Correo' },
  { value: 'reunion', label: 'Reunión' },
];

const labelsOf = (list) => Object.fromEntries(list.map((item) => [item.value, item.label]));
export const KIND_LABELS = labelsOf(CONTACT_KINDS);
export const STATUS_LABELS = labelsOf(CONTACT_STATUSES);
export const PRIORITY_LABELS = labelsOf(PRIORITIES);
export const ACTIVITY_LABELS = { ...labelsOf(ACTIVITY_KINDS), estado: 'Cambio de estado' };

// --- Texto ----------------------------------------------------------------

// Minúsculas y sin tildes: "Bogotá" y "bogota" encuentran lo mismo
export function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

// Minúsculas, sin tildes, espacios a guiones (mismo criterio que las categorías de la tienda)
export function slugify(value) {
  return normalizeText(value)
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

// Id nuevo para un contacto, generado ANTES de guardarlo: si se pierde la
// respuesta y se reintenta, la base reconoce el mismo id y no crea un duplicado.
// crypto.randomUUID solo existe en https/localhost; si no, se arma con getRandomValues.
export function newUuid() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // versión 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variante RFC 4122
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// "Por mayor, Detal,  ,Envíos" -> ['Por mayor', 'Detal', 'Envíos'] (sin repetidos)
export function parseList(value, separator = /[,\n]/) {
  const seen = new Set();
  return String(value ?? '')
    .split(separator)
    .map((item) => item.trim())
    .filter((item) => {
      const key = normalizeText(item);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

// --- Teléfonos --------------------------------------------------------------

// Separadores entre varios números escritos en una misma línea:
// "300 000 0000 / 301 000 0000", "… - …", "… y …", comas, punto y coma
export const PHONE_LIST_SEPARATOR = /[\n,;/|]|\s[-–—]\s|\s+y\s+/i;
// La raya (" - ", " – ", " — ") separa números, pero también los grupos de UNO
// solo ("300 - 000 - 0000"): por eso se mira aparte
const PHONE_STRONG_SEPARATOR = /[\n,;/|]|\s+y\s+/i;
const PHONE_DASH_SEPARATOR = /\s[-–—]\s/;

// "… ext. 105", "… Ext: 105", "… extensión 105", "… x105" -> ['…', '105']
function splitExtension(text) {
  const match = text.match(/^(.*?)\s*(?:ext\.?|extensi[oó]n|x)\s*[:#.]?\s*(\d{1,6})\.?$/i);
  return match ? [match[1].trim(), match[2]] : [text, ''];
}

// Un pedazo que solo es una extensión: "Ext. 105", "ext: 105", "extensión 12"
const EXTENSION_ONLY = /^(?:ext\.?|extensi[oó]n|x)\s*[:#.]?\s*(\d{1,6})\.?$/i;
const digitCount = (text) => text.replace(/\D/g, '').length;
// Solo cifras y signos de un número: "300", "(601)", "000 0000"
const isNumberPiece = (text) => /^[\d\s()+.-]+$/.test(text);
// ¿Lleva "+" antes de la primera cifra? ("+57 300…", "(+57) 601…", "Cel. +34 …")
const hasPlusPrefix = (text) => text.slice(0, Math.max(text.search(/\d/), 0)).includes('+');
// Cifras del número sin contar el indicativo +57 ("+57 300" tiene 3)
const localDigitCount = (text) => digitCount(text) - (hasPlusPrefix(text) && /^\D*57/.test(text) ? 2 : 0);
// ¿Queda como un número completo (con enlace para llamar) al guardarlo?
const isCompletePhone = (text) => Boolean(phoneParts(normalizePhone(text)));

// Separa los teléfonos escritos en el formulario y vuelve a unir lo que un
// separador partió de más:
//   "(601) 000 0000 - Ext. 105"           -> ['(601) 000 0000 Ext. 105']
//   "(601) 000 0000 ext. 105 y 106"       -> ['(601) 000 0000 ext. 105', '(601) 000 0000 ext. 106']
//   "(601) 000 0000 ext. 105 y ext. 106"  -> lo mismo
//   "300 - 000 - 0000", "Cel. +57 300 - 000 - 0000 (WhatsApp)" -> un solo número
//   "300 000 0000 - 301 000 0000"         -> dos números
export function splitPhoneList(value) {
  const pieces = [];
  for (const segment of String(value ?? '').split(PHONE_STRONG_SEPARATOR)) {
    const text = segment.trim();
    if (!text) continue;
    // Si al quitar las rayas queda UN número completo, las rayas eran sus grupos
    const joined = text.split(PHONE_DASH_SEPARATOR).join(' ');
    if (joined !== text && isCompletePhone(joined)) {
      pieces.push(joined);
      continue;
    }
    pieces.push(...text.split(PHONE_DASH_SEPARATOR).map((piece) => piece.trim()).filter(Boolean));
  }
  const result = [];
  for (const piece of pieces) {
    const last = result.length - 1;
    if (last >= 0) {
      const previous = result[last];
      const [previousNumber, previousExtension] = splitExtension(previous);
      const extensionOnly = piece.match(EXTENSION_ONLY);
      // Una extensión suelta es del número anterior; si ese ya tenía una, es
      // otra extensión del mismo número
      if (extensionOnly) {
        if (previousExtension) result.push(`${previousNumber} ext. ${extensionOnly[1]}`);
        else result[last] = `${previous} ext. ${extensionOnly[1]}`;
        continue;
      }
      if (previousExtension && /^\d{1,6}$/.test(piece)) {
        result.push(`${previousNumber} ext. ${piece}`);
        continue;
      }
      // Grupos de cifras de un mismo número ("300", "000", "0000"); el
      // indicativo +57 no cuenta como cifra del número
      if (isNumberPiece(previous) && isNumberPiece(piece)
          && localDigitCount(previous) < 7 && localDigitCount(previous) + digitCount(piece) <= 10) {
        result[last] = `${previous} ${piece}`;
        continue;
      }
    }
    result.push(piece);
  }
  return result;
}

// Solo la parte del número (sin extensión) en formato internacional, o '' si no encaja
function normalizeNumber(text) {
  const digits = text.replace(/\D/g, '');
  if (!digits) return '';
  // Celular (3xx) o fijo con el indicativo actual (60x), con o sin el 57
  if (/^(3\d{9}|60\d{8})$/.test(digits)) return `+57${digits}`;
  if (/^57(3\d{9}|60\d{8})$/.test(digits)) return `+${digits}`;
  // Celular marcado con el prefijo antiguo de larga distancia: "03 300 000 0000"
  if (/^03(3\d{9})$/.test(digits)) return `+57${digits.slice(2)}`;
  // Fijo con el indicativo antiguo de ciudad: "(1) 000 0000", "(01) 000 0000" o
  // "+57 (1) 000 0000" -> 601…; "(4) …" -> 604… (desde 2021 se marca 60 + ciudad).
  // Con "+" delante, el 57 es el país: "+57 300 000" (incompleto) no es "(5) 730 0000"
  const old = digits.match(hasPlusPrefix(text) ? /^57([1245678])(\d{7})$/ : /^(?:57)?0?([1245678])(\d{7})$/);
  if (old) return `+5760${old[1]}${old[2]}`;
  // Internacional: con "+" y de 10 a 15 dígitos (un celular colombiano al que
  // le falta un dígito, como "+300 000 000", no pasa y se guarda tal cual)
  if (hasPlusPrefix(text) && digits.length >= 10 && digits.length <= 15 && !digits.startsWith('57')) {
    return `+${digits}`;
  }
  return '';
}

// Deja cada número en un formato único para guardar:
//   celular "300 000 0000" o "+57 300…" -> "+573000000000"
//   fijo con indicativo "(601) 000 0000" -> "+576010000000"
//   fijo antiguo "(01) 000 0000" o "(1) 000 0000" -> "+576010000000"
//   con extensión "(601) 000 0000 ext. 105" -> "+576010000000 ext. 105"
//   extranjero con "+" -> "+<dígitos>"
// Lo que no encaja (p. ej. un fijo de 7 dígitos sin ciudad) se guarda tal cual.
export function normalizePhone(raw) {
  const text = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!/\d/.test(text)) return '';
  const [main, extension] = splitExtension(text);
  const number = normalizeNumber(main);
  if (!number) return text;
  return extension ? `${number} ext. ${extension}` : number;
}

// Número guardado por normalizePhone -> { number: "+57…", extension: "105" | "" }.
// null si se guardó tal cual (incompleto o sin indicativo): solo los formatos que
// produce normalizePhone (+57 con celular o fijo completo, o extranjero de 10 a
// 15 cifras). Así "+300000000", al que le falta una cifra, no marca a otro país.
function phoneParts(phone) {
  const match = String(phone ?? '').match(/^(\+(?:57(?:3\d{9}|60\d{8})|(?!57)\d{10,15}))(?: ext\. (\d{1,6}))?$/);
  return match ? { number: match[1], extension: match[2] ?? '' } : null;
}

export function isColombianMobile(phone) {
  return /^\+573\d{9}$/.test(phoneParts(phone)?.number ?? '');
}

// "+573000000000" -> "300 000 0000"; "+576010000000 ext. 105" -> "(601) 000 0000 ext. 105"
export function formatPhone(phone) {
  const parts = phoneParts(phone);
  if (!parts) return String(phone ?? '');
  const mobile = parts.number.match(/^\+57(3\d{2})(\d{3})(\d{4})$/);
  const landline = parts.number.match(/^\+57(60\d)(\d{3})(\d{4})$/);
  let shown = parts.number;
  if (mobile) shown = `${mobile[1]} ${mobile[2]} ${mobile[3]}`;
  else if (landline) shown = `(${landline[1]}) ${landline[2]} ${landline[3]}`;
  return parts.extension ? `${shown} ext. ${parts.extension}` : shown;
}

// WhatsApp para celulares colombianos y números extranjeros completos.
// Los fijos colombianos no llevan enlace (casi nunca tienen WhatsApp).
export function whatsappUrl(phone) {
  const parts = phoneParts(phone);
  if (!parts) return '';
  if (isColombianMobile(parts.number)) return `https://wa.me/${parts.number.slice(1)}`;
  if (/^\+\d{10,15}$/.test(parts.number) && !parts.number.startsWith('+57')) {
    return `https://wa.me/${parts.number.slice(1)}`;
  }
  return '';
}

// Solo para números completos: sin indicativo, un celular no sabría a dónde llamar.
// La extensión se marca después de una pausa (la coma).
export function telUrl(phone) {
  const parts = phoneParts(phone);
  if (!parts) return '';
  return `tel:${parts.number}${parts.extension ? `,${parts.extension}` : ''}`;
}

// --- Enlaces web y redes ------------------------------------------------------

// Solo http(s): un "javascript:" guardado en la base nunca llega a un href
export function websiteUrl(value) {
  let text = String(value ?? '').trim();
  if (!text) return '';
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  try {
    const url = new URL(text);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname.includes('.')) return '';
    return url.href;
  } catch {
    return '';
  }
}

// Redes: qué dominios son suyos, cómo es un usuario válido, qué primeras partes
// de la ruta NO son un usuario (publicaciones, grupos, enlaces para compartir…)
// y cuáles solo anteceden al usuario ("instagram.com/_u/tienda").
const SOCIAL_NETWORKS = {
  instagram: {
    hosts: ['instagram.com', 'instagr.am'],
    handle: /^[A-Za-z0-9._]{1,30}$/,
    reserved: ['p', 'reel', 'reels', 'stories', 'explore', 'tv', 'accounts', 'direct', 's', 'share', 'about', 'legal'],
    before: ['_u'],
    profile: (handle) => `https://www.instagram.com/${handle}/`,
  },
  facebook: {
    hosts: ['facebook.com', 'fb.com', 'fb.me'],
    // Los usuarios de Facebook tienen al menos 5 caracteres: "facebook.com/p/…"
    // (páginas sin usuario) nunca se confunde con un perfil llamado "p"
    handle: /^[A-Za-z0-9.-]{5,80}$/,
    reserved: [
      'p', 'share', 'sharer', 'sharer.php', 'profile.php', 'pages', 'people', 'groups', 'events',
      'photo', 'photo.php', 'photos', 'video', 'videos', 'watch', 'reel', 'reels', 'story.php',
      'stories', 'permalink.php', 'marketplace', 'hashtag', 'login', 'login.php', 'dialog', 'help', 'l.php', 'media',
      'messages', 'commerce', 'business', 'search', 'gaming', 'fundraisers', 'notes', 'friends',
      'home.php', 'settings', 'latest', 'ads', 'live', 'bookmarks', 'privacy', 'policies', 'e',
    ],
    before: ['pg'],
    // "facebook.com/login.php?next=…/tienda" (lo que queda en la barra al abrir
    // una página sin sesión): el perfil viene en "next"
    nextParam: ['login', 'login.php'],
    profile: (handle) => `https://www.facebook.com/${handle}`,
  },
  tiktok: {
    hosts: ['tiktok.com'],
    handle: /^[A-Za-z0-9._]{1,30}$/,
    reserved: [],
    atPrefix: true, // el perfil es tiktok.com/@usuario
    profile: (handle) => `https://www.tiktok.com/@${handle}`,
  },
};

// Lee una URL de esa red (con o sin "https://"). Devuelve { handle, url }:
// handle si la ruta es un perfil; si no (profile.php?id=…, /share/…, vm.tiktok.com/…),
// handle vacío y la URL completa en https. null si no es una URL de esa red.
function parseSocialUrl(text, config, depth = 0) {
  let candidate = text;
  if (!/^https?:\/\//i.test(candidate)) {
    if (!/^[a-z0-9.-]+\.[a-z]{2,}(?:[/?#]|$)/i.test(candidate)) return null;
    candidate = `https://${candidate}`;
  }
  let url;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (!config.hosts.some((base) => host === base || host.endsWith(`.${base}`))) return null;
  url.protocol = 'https:';
  url.username = '';
  url.password = '';
  const segments = url.pathname.split('/').filter(Boolean);
  let first = segments[0] ?? '';
  const next = url.searchParams.get('next');
  if (next && depth < 2 && config.nextParam?.includes(first.toLowerCase())) {
    let inner = null;
    try {
      inner = parseSocialUrl(new URL(next, 'https://www.facebook.com').href, config, depth + 1);
    } catch {
      inner = null;
    }
    if (inner?.handle) return inner;
  }
  if (config.before?.includes(first.toLowerCase())) first = segments[1] ?? '';
  try {
    first = decodeURIComponent(first);
  } catch {
    first = '';
  }
  let handle = '';
  if (config.atPrefix) {
    if (first.startsWith('@')) handle = first.slice(1);
  } else if (!config.reserved.includes(first.toLowerCase())) {
    handle = first;
  }
  if (handle && config.handle.test(handle)) return { handle, url: config.profile(handle) };
  return { handle: '', url: url.href };
}

// Lo que se guarda: el usuario ("tienda") si se puede deducir de "@tienda" o de
// la URL del perfil; si no, la URL completa de esa red; si tampoco, el texto tal cual.
export function normalizeSocial(value, network) {
  const config = SOCIAL_NETWORKS[network];
  const text = String(value ?? '').trim();
  if (!text || !config) return text;
  const parsed = parseSocialUrl(text, config);
  if (parsed) return parsed.handle || parsed.url;
  const handle = text.replace(/^@+/, '');
  return config.handle.test(handle) ? handle : text;
}

// Enlace al perfil (solo https de esa red; cualquier otra cosa no lleva enlace)
export function socialUrl(value, network) {
  const config = SOCIAL_NETWORKS[network];
  const text = String(value ?? '').trim();
  if (!text || !config) return '';
  const parsed = parseSocialUrl(text, config);
  if (parsed) return parsed.url;
  const handle = text.replace(/^@+/, '');
  return config.handle.test(handle) ? config.profile(handle) : '';
}

// Texto para mostrar: "@tienda", o la URL sin "https://" ni "www."
export function socialLabel(value, network) {
  const config = SOCIAL_NETWORKS[network];
  const text = String(value ?? '').trim();
  if (!text || !config) return text;
  const parsed = parseSocialUrl(text, config);
  if (parsed?.handle) return `@${parsed.handle}`;
  if (parsed) return parsed.url.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '');
  const handle = text.replace(/^@+/, '');
  return config.handle.test(handle) ? `@${handle}` : text;
}

export const instagramUrl = (value) => socialUrl(value, 'instagram');
export const facebookUrl = (value) => socialUrl(value, 'facebook');
export const tiktokUrl = (value) => socialUrl(value, 'tiktok');

// Lo que se guarda: sin espacios alrededor ni un "mailto:" pegado al copiar el enlace
export function normalizeEmail(value) {
  return String(value ?? '').trim().replace(/^mailto:/i, '').trim();
}

// Una dirección simple (letras, cifras y . _ + - antes de la @; dominio con
// punto, con tildes si las tiene). Sin "?", "&", "%", comas ni espacios: en un
// enlace mailto: agregarían destinatarios, copias ocultas o texto al mensaje.
const EMAIL_PATTERN = /^[\p{L}\p{N}._+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+$/u;

export function mailtoUrl(value) {
  const email = normalizeEmail(value);
  return EMAIL_PATTERN.test(email) ? `mailto:${email}` : '';
}

// Búsqueda en Google Maps con la dirección, el centro comercial y la ciudad
export function mapsUrl(contact) {
  const place = [contact?.address, contact?.mall].map((part) => String(part ?? '').trim()).filter(Boolean);
  if (place.length === 0) return '';
  const query = [...place, contact?.city || 'Bogotá', 'Colombia'].join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

// --- Fechas -------------------------------------------------------------------
// Las fechas sin hora ("2027-01-15") se leen como fecha LOCAL. new Date() con
// ese texto la toma en UTC y en Colombia (UTC-5) mostraría el día anterior.

export function todayIso(now = new Date()) {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

// Fechas posibles en el directorio (iguales al CHECK de follow_up_on en la base)
export const MIN_DATE = '2000-01-01';
export const MAX_DATE = '2099-12-31';

// null si no es una fecha real ("2026-02-31") o si el año es absurdo: un año de
// 2 cifras ("0026") se leería como 1926
export function parseLocalDate(iso) {
  const match = String(iso ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  if (year < 1900) return null;
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

// ¿Sirve como fecha de seguimiento? (vacía también sirve: quita el seguimiento)
export function isValidFollowUpDate(iso) {
  if (!iso) return true;
  return Boolean(parseLocalDate(iso)) && iso >= MIN_DATE && iso <= MAX_DATE;
}

const shortDateFormatter = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', year: 'numeric' });

export function formatLocalDate(iso) {
  const date = parseLocalDate(iso);
  return date ? shortDateFormatter.format(date) : '';
}

// 'vencido' (ya pasó), 'hoy', 'pronto' (próximos 3 días), 'futuro' o '' sin fecha
export function followUpState(iso, now = new Date()) {
  if (!parseLocalDate(iso)) return '';
  const today = todayIso(now);
  if (iso < today) return 'vencido';
  if (iso === today) return 'hoy';
  const limit = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3);
  return iso <= todayIso(limit) ? 'pronto' : 'futuro';
}

// ¿Cuenta como seguimiento pendiente? (fecha hoy o vencida y contacto no descartado)
export function isFollowUpDue(contact, now = new Date()) {
  if (!contact?.follow_up_on || CLOSED_STATUSES.includes(contact.status)) return false;
  return ['vencido', 'hoy'].includes(followUpState(contact.follow_up_on, now));
}

const relativeFormatter = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });

// "hoy", "ayer", "hace 3 días", "hace 2 meses"…
export function relativeDays(isoTimestamp, now = new Date()) {
  if (!isoTimestamp) return '';
  const then = new Date(isoTimestamp);
  if (Number.isNaN(then.getTime())) return '';
  const startOf = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((startOf(then) - startOf(now)) / 86400000);
  if (Math.abs(days) < 30) return relativeFormatter.format(days, 'day');
  if (Math.abs(days) < 365) return relativeFormatter.format(Math.round(days / 30), 'month');
  return relativeFormatter.format(Math.round(days / 365), 'year');
}

// --- CSV ------------------------------------------------------------------------

// Un pedazo que empieza por =, +, - o @ se ejecutaría como fórmula en Excel. No
// solo al comienzo de la celda: si el Excel de quien lo abre separa por comas
// (otro país, otro importador), lo que sigue a una coma queda en su propia celda.
// Los números ("+57 300…", "-10") no son peligrosos después de una coma y se dejan.
const FORMULA_PIECE = /(^|[,;\t\r\n])([ \t]*)([=+\-@][^,;\t\r\n]*)/g;
const NUMBER_PIECE = /^[+-][\d\s().+-]*$/;

function neutralizeFormulas(text) {
  return text.replace(FORMULA_PIECE, (match, separator, spaces, piece) => (
    separator !== '' && NUMBER_PIECE.test(piece) ? match : `${separator}${spaces}'${piece}`
  ));
}

// Separador ";" y BOM: así Excel en español abre el archivo con columnas y tildes bien
export function toCsv(rows, columns) {
  const cell = (value) => {
    const text = Array.isArray(value) ? value.join(', ') : String(value ?? '');
    const safe = neutralizeFormulas(/^[\t\r]/.test(text) ? `'${text}` : text);
    return /[";\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  const header = columns.map((column) => cell(column.label)).join(';');
  const body = rows.map((row) => columns.map((column) => cell(column.value(row))).join(';'));
  return `﻿${[header, ...body].join('\r\n')}`;
}
