// Archivo: /js/ui/modal.js
// Modal genérico reutilizable (paneles de vendedor/admin, confirmaciones).
// Devuelve un controlador con close() para que el llamador decida el ciclo de vida.
// Accesibilidad: el foco queda dentro del diálogo (Tab y Shift+Tab dan la
// vuelta), Escape cierra solo el modal de arriba y, al cerrar, el foco vuelve
// al elemento que lo abrió.

// Modales abiertos, en orden: el último es el que está arriba
const stack = [];

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function topEntry() {
  // Un modal que alguien quitó del DOM sin close() deja de contar
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    if (!stack[index].modal.isConnected) stack.splice(index, 1);
  }
  return stack[stack.length - 1] ?? null;
}

function focusableIn(container) {
  return [...container.querySelectorAll(FOCUSABLE)].filter((element) => element.getClientRects().length > 0);
}

function onDocumentKeydown(event) {
  const entry = topEntry();
  if (!entry || event.isComposing) return;
  if (event.key === 'Escape') {
    // Un Escape sostenido cuenta una sola vez: no cierra un modal tras otro
    // (ni repite el aviso de un modal que todavía no se puede cerrar)
    if (event.repeat) return;
    // Un control dentro del modal puede quedarse con el Escape (preventDefault)
    if (!event.defaultPrevented) entry.requestClose();
    return;
  }
  if (event.key !== 'Tab') return;
  const items = focusableIn(entry.dialog);
  if (items.length === 0) {
    event.preventDefault();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (!entry.dialog.contains(active)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  } else if (!items.includes(active)) {
    // El foco está en algo del diálogo que Tab no alcanza (una lista con
    // tabindex="-1", por ejemplo): si en esa dirección no queda nada que
    // alcanzar dentro del diálogo, el navegador lo sacaría; da la vuelta
    const follows = (item) => Boolean(active.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING);
    const next = event.shiftKey ? items.filter((item) => !follows(item)).pop() : items.find(follows);
    if (!next) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  } else if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

document.addEventListener('keydown', onDocumentKeydown);

// Chrome deshace y rehace (Ctrl+Z, Ctrl+Y) con una sola pila para toda la
// página: en un campo del modal sin nada que deshacer, Ctrl+Z deshacía lo
// escrito en un campo de atrás (un buscador, por ejemplo) y le pasaba el foco.
// Con un modal abierto, solo se deshace y rehace dentro del de arriba.
document.addEventListener('beforeinput', (event) => {
  if (!event.inputType?.startsWith('history')) return;
  const entry = topEntry();
  if (entry && !entry.modal.contains(event.target)) event.preventDefault();
}, true);

// --- Teclas y clics repetidos ------------------------------------------------
// Un Enter sostenido (o pulsado dos veces seguidas) y el segundo clic de un
// doble clic no deben caer sobre lo que aparece o queda debajo al abrir o
// cerrar un modal: un formulario que se envía solo, una ficha que se vuelve a
// abrir, un enlace de la página.

// Última vez que el teclado activó un botón (Enter al bajar, Espacio al soltar)
let lastKeyActivation = -Infinity;
// Cuándo empezó el Enter que se está sosteniendo
let enterDownAt = -Infinity;
// Último modal abierto o cerrado
let modalsChangedAt = -Infinity;
// Último clic (de verdad, no uno hecho por código) dentro de un modal
let lastModalClick = null;
// Un modal se cerró por un clic: el que venga enseguida es el segundo del mismo gesto
let afterClose = null;

function isTextArea(element) {
  return element instanceof HTMLTextAreaElement;
}

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.isComposing) return;
  if (!event.repeat) {
    enterDownAt = performance.now();
    lastKeyActivation = enterDownAt;
    return;
  }
  // Enter sostenido: con un modal abierto, o si uno se abrió o cerró mientras
  // se sostenía, no vuelve a activar nada (en un cuadro de texto sí escribe)
  if (isTextArea(event.target)) return;
  if (topEntry() || modalsChangedAt > enterDownAt) event.preventDefault();
}, true);

document.addEventListener('keyup', (event) => {
  if (event.key === ' ') lastKeyActivation = performance.now();
}, true);

// El mousedown del segundo clic (o toque) también se detiene: es el que abre
// una lista desplegable o mueve el foco, antes de que llegue el click. Un clic
// nuevo después del cierre (detail 1) empieza otro gesto: su doble clic sí vale.
function repeatsClose(event) {
  if (!afterClose || !event.isTrusted) return false;
  const elapsed = performance.now() - afterClose.time;
  if (event.type === 'mousedown') return !afterClose.byKey && !afterClose.fresh && event.detail > 1 && elapsed < 1000;
  return afterClose.byKey
    ? event.detail === 0 && elapsed < 400
    : !afterClose.fresh && event.detail > 1 && elapsed < 1000;
}

['mousedown', 'click'].forEach((type) => {
  document.addEventListener(type, (event) => {
    if (type === 'mousedown' && afterClose && event.isTrusted && event.detail === 1) afterClose.fresh = true;
    if (!repeatsClose(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
});

// Opciones:
//   onClose()         se llama siempre al cerrar (por el usuario o con close()).
//   beforeClose()     si devuelve false (o una promesa con false), el overlay,
//                     la ✕ y Escape no cierran. close() cierra igual.
//   closeOnOverlay    false para que un clic fuera del diálogo no lo cierre.
//   returnFocus       elemento, o función que lo devuelve al cerrar, que recibe
//                     el foco. Por defecto, el que lo tenía al abrir.
export function openModal({ title, contentHtml, onClose, beforeClose, closeOnOverlay = true, returnFocus }) {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', title);
  modal.innerHTML = `
    <button class="modal__overlay" type="button" aria-label="Cerrar" tabindex="-1"></button>
    <div class="modal__dialog">
      <button class="modal__close" type="button" aria-label="Cerrar">✕</button>
      <h2 class="modal__title"></h2>
      <div class="modal__content"></div>
    </div>`;

  modal.querySelector('.modal__title').textContent = title;
  modal.querySelector('.modal__content').innerHTML = contentHtml;
  const dialog = modal.querySelector('.modal__dialog');

  let closed = false;
  let asking = false;

  function restoreFocus() {
    const wanted = typeof returnFocus === 'function' ? returnFocus() : returnFocus;
    const target = [wanted, opener].find((element) => element?.isConnected && typeof element.focus === 'function');
    if (target) {
      target.focus();
      return;
    }
    // Sin a dónde volver: al modal que siga abierto debajo, si hay uno
    topEntry()?.modal.querySelector('.modal__close')?.focus();
  }

  // El foco vuelve antes de onClose: si onClose abre otro modal, ese se queda con él
  function close() {
    if (closed) return;
    // Lo que se abrió encima de este modal (una pregunta, por ejemplo) se cierra
    // antes, como si se cancelara: no queda suelto sobre algo que ya no está
    const position = stack.indexOf(entry);
    if (position !== -1) stack.slice(position + 1).reverse().forEach((above) => above.close());
    closed = true;
    const now = performance.now();
    modalsChangedAt = now;
    // Si lo cerró un clic recién hecho, el siguiente clic de ese gesto (doble
    // clic, doble toque o Enter repetido) no debe caer sobre lo que queda debajo
    if (lastModalClick && now - lastModalClick.time < 80) afterClose = { time: now, byKey: lastModalClick.byKey };
    const index = stack.indexOf(entry);
    if (index !== -1) stack.splice(index, 1);
    modal.remove();
    try {
      restoreFocus();
    } catch (error) {
      console.error(error); // un fallo al mover el foco no debe impedir onClose
    }
    if (typeof onClose === 'function') onClose();
  }

  // Cierre pedido por el usuario (overlay, ✕ o Escape)
  async function requestClose() {
    if (closed || asking) return;
    if (typeof beforeClose === 'function') {
      asking = true;
      let allowed = true;
      try {
        allowed = (await beforeClose()) !== false;
      } catch (error) {
        console.error(error); // si la pregunta falla, no se deja al usuario encerrado
      } finally {
        asking = false;
      }
      if (!allowed) return;
    }
    close();
  }

  const entry = { modal, dialog, requestClose, close };

  // El segundo clic de un doble clic (o el segundo toque) que abrió este modal
  // cae sobre él: no debe cerrarlo ni activar un enlace o un botón de adentro.
  // Tampoco el segundo Enter (o Espacio) si el modal se abrió con el teclado.
  const openedAt = performance.now();
  modalsChangedAt = openedAt;
  const openedByKey = openedAt - lastKeyActivation < 150;
  // Hubo un clic nuevo dentro del modal (detail 1): desde ahí un doble o triple
  // clic es un gesto de adentro (seleccionar una palabra) y no se detiene
  let freshClick = false;
  // El segundo clic se detiene desde el mousedown: si no, abre una lista
  // desplegable o se lleva el foco (y el teclado del celular) a otro campo
  function repeatsOpening(event) {
    const elapsed = performance.now() - openedAt;
    if (event.detail > 1 && elapsed < 1000 && !freshClick) return true;
    return event.type === 'click' && event.isTrusted && event.detail === 0 && openedByKey && elapsed < 400;
  }
  modal.addEventListener('mousedown', (event) => {
    if (event.isTrusted && event.detail === 1) freshClick = true;
    if (!repeatsOpening(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  modal.addEventListener('click', (event) => {
    if (repeatsOpening(event)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.isTrusted) lastModalClick = { time: performance.now(), byKey: event.detail === 0 };
  }, true);

  const overlay = modal.querySelector('.modal__overlay');
  // Pulsar el fondo no le da el foco: si una pregunta (¿Descartar…?) evita el
  // cierre, el foco sigue donde estaba dentro del diálogo
  overlay.addEventListener('mousedown', (event) => event.preventDefault());
  overlay.addEventListener('click', () => {
    if (closeOnOverlay) requestClose();
  });
  modal.querySelector('.modal__close').addEventListener('click', requestClose);
  stack.push(entry);
  document.body.appendChild(modal);
  modal.querySelector('.modal__close').focus();

  return { element: modal, close, requestClose };
}

// Confirmación accesible que sustituye a window.confirm()
export function confirmModal({ title, message, confirmLabel = 'Confirmar', cancelLabel = 'Cancelar' }) {
  return new Promise((resolve) => {
    let confirmed = false;
    const { element, close } = openModal({
      title,
      contentHtml: `
        <p style="margin-bottom:20px;">${message}</p>
        <div style="display:flex; flex-wrap:wrap; gap:10px; justify-content:flex-end;">
          <button class="btn btn--secondary" type="button" data-action="cancel">${cancelLabel}</button>
          <button class="btn btn--danger" type="button" data-action="confirm">${confirmLabel}</button>
        </div>`,
      onClose: () => resolve(confirmed),
    });
    const cancel = element.querySelector('[data-action="cancel"]');
    cancel.addEventListener('click', close);
    element.querySelector('[data-action="confirm"]').addEventListener('click', () => {
      confirmed = true;
      close();
    });
    // El foco empieza en la opción que no hace nada: un Enter de más no confirma
    cancel.focus();
  });
}
