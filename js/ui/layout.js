// Archivo: /js/ui/layout.js
// Header y footer compartidos. Cada página llama initLayout() al arrancar:
// pinta el shell, carga categorías, refleja la sesión y mantiene el contador
// del carrito sincronizado.
import { escapeHtml, qs } from '../utils/dom.js';
import { installImageFallback } from '../utils/images.js';
import { showToast } from './toast.js';
import { fetchCategories } from '../api/categories.js';
import { getUser, onAuthChange, signOut } from '../api/auth.js';
import { getMyProfile } from '../api/profiles.js';
import { getCartCount, onCartChange, mergeCartOnLogin, clearLocalCart } from '../api/cart.js';

const CART_ICON = `
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M3 4h2l2.4 12.2a1 1 0 0 0 1 .8h8.9a1 1 0 0 0 1-.76L20.5 8H6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="9.5" cy="20" r="1.4" fill="currentColor"/>
    <circle cx="16.5" cy="20" r="1.4" fill="currentColor"/>
  </svg>`;

const SEARCH_ICON = `
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="2"/>
    <path d="m20 20-3.5-3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
  </svg>`;

const BAG_ICON = `
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M5 8h14l-1.2 11.1a1 1 0 0 1-1 .9H7.2a1 1 0 0 1-1-.9L5 8Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M9 10V7a3 3 0 0 1 6 0v3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
  </svg>`;

const STORE_ICON = `
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M4 9.5 5.5 4h13L20 9.5a2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M5.5 12v8h13v-8M10 20v-4.5h4V20" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
  </svg>`;

const PERSON_ICON = `
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <circle cx="12" cy="8.5" r="3.5" stroke="currentColor" stroke-width="2"/>
    <path d="M5 20a7 7 0 0 1 14 0" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
  </svg>`;

const CHEVRON_ICON = `
  <svg class="account-menu__chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="m6 9 6 6 6-6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;

const SUN_ICON = `
  <svg class="theme-switch__sun" width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="4.5" fill="currentColor"/>
    <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
  </svg>`;

const MOON_ICON = `
  <svg class="theme-switch__moon" width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" fill="currentColor"/>
  </svg>`;

const ROLE_LABELS = { buyer: 'Comprador', seller: 'Vendedor', admin: 'Administrador' };

/* ---------- Tema claro/oscuro ---------- */
// js/theme.js aplica el tema guardado antes de pintar; aquí vive el interruptor.
// Por defecto, claro: solo "dark" guardado lo cambia.
const THEME_KEY = 'stocki-tema';

const themeFrom = (value) => (value === 'dark' ? 'dark' : 'light');

function savedTheme() {
  try {
    return themeFrom(localStorage.getItem(THEME_KEY));
  } catch {
    return 'light';
  }
}

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'dark') root.setAttribute('data-theme', 'dark');
  else root.removeAttribute('data-theme');
  qs('#theme-switch')?.setAttribute('aria-checked', String(theme === 'dark'));
}

function bindThemeSwitch() {
  // También cubre una página que no cargue js/theme.js (con un destello al cargar)
  applyTheme(savedTheme());
  qs('#theme-switch')?.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // Sin almacenamiento el cambio vale solo para esta página
    }
  });
  // Otras pestañas abiertas del sitio cambian a la vez
  window.addEventListener('storage', (event) => {
    if (event.key === THEME_KEY) applyTheme(themeFrom(event.newValue));
  });
}

// Portada (pre-lanzamiento): header mínimo, sin buscador, categorías, carrito
// ni registro, para que el único botón de la pantalla sea la lista de espera.
// Quien ya tiene sesión (p. ej. el admin) sigue viendo su menú de cuenta.
let landingMode = false;

// Invitado: registro como enlace y "Ingresa" como botón.
// Con sesión: accesos frecuentes con ícono (solo en pantallas anchas) y el
// resto de la cuenta en un menú desplegable, para que no se amontonen.
function navLinksHtml(profile) {
  if (!profile) {
    if (landingMode) return '';
    return `
      <a class="header__nav-link header__nav-link--register" href="./auth?mode=register">Crea tu cuenta</a>
      <a class="header__login" href="./auth">Ingresa</a>`;
  }
  const fullName = (profile.full_name ?? '').trim();
  const firstName = fullName.split(/\s+/)[0] || 'Mi cuenta';
  const avatar = fullName ? escapeHtml(fullName[0].toLocaleUpperCase('es')) : PERSON_ICON;
  const isSeller = ['seller', 'admin'].includes(profile.role);
  const sellerHref = isSeller ? './seller' : './account#vender';
  const role = ROLE_LABELS[profile.role] ?? '';
  const shortcuts = landingMode
    ? ''
    : `
    <a class="header__nav-link header__nav-link--shortcut" href="./account#compras">${BAG_ICON}<span>Mis compras</span></a>
    <a class="header__nav-link header__nav-link--shortcut" href="${sellerHref}">${STORE_ICON}<span>${isSeller ? 'Mi panel' : 'Vender'}</span></a>`;
  return `${shortcuts}
    <div class="account-menu">
      <button class="account-menu__button" type="button" aria-expanded="false" aria-controls="account-menu-panel">
        <span class="account-menu__avatar" aria-hidden="true">${avatar}</span>
        <span class="account-menu__name">${escapeHtml(firstName)}</span>
        ${CHEVRON_ICON}
      </button>
      <div class="account-menu__panel" id="account-menu-panel" hidden>
        <div class="account-menu__head">
          <span class="account-menu__fullname">${escapeHtml(fullName || 'Mi cuenta')}</span>
          ${role ? `<span class="account-menu__role">${escapeHtml(role)}</span>` : ''}
        </div>
        <ul class="account-menu__list">
          <li><a class="account-menu__item" href="./account">Mi cuenta</a></li>
          <li><a class="account-menu__item" href="./account#compras">Mis compras</a></li>
          <li><a class="account-menu__item" href="${sellerHref}">${isSeller ? 'Mi panel de vendedor' : 'Vender en Stocki'}</a></li>
          ${profile.role === 'admin' ? '<li><a class="account-menu__item" href="./admin">Administración</a></li>' : ''}
        </ul>
        <button class="account-menu__item account-menu__logout" type="button" id="logout-button">Salir</button>
      </div>
    </div>`;
}

// Menú de cuenta (patrón de botón que muestra/oculta un panel). Se engancha
// una sola vez al header: el contenido de la sesión se repinta varias veces.
function bindAccountMenu() {
  const header = qs('#app-header');
  if (!header) return;
  const parts = () => {
    const button = header.querySelector('.account-menu__button');
    const panel = header.querySelector('.account-menu__panel');
    return button && panel ? { button, panel } : null;
  };
  const setOpen = (open, { focusButton = false } = {}) => {
    const menu = parts();
    if (!menu) return;
    menu.panel.hidden = !open;
    menu.button.setAttribute('aria-expanded', String(open));
    if (focusButton) menu.button.focus();
  };

  header.addEventListener('click', (event) => {
    if (event.target.closest('.account-menu__button')) {
      const menu = parts();
      setOpen(menu.panel.hidden);
    } else if (event.target.closest('.account-menu__panel a')) {
      // Un enlace a la misma página (p. ej. #compras estando en la cuenta) no recarga
      setOpen(false);
    }
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.account-menu')) setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    const menu = parts();
    if (event.key === 'Escape' && menu && !menu.panel.hidden) setOpen(false, { focusButton: true });
  });
  // Al salir del menú con el tabulador se cierra
  header.addEventListener('focusout', (event) => {
    const menu = header.querySelector('.account-menu');
    if (menu && menu.contains(event.target) && !menu.contains(event.relatedTarget)) setOpen(false);
  });
}

const LOGO_HTML = `
  <a class="header__logo" href="./" aria-label="Stocki, ir al inicio">
    <span class="logo">st<span class="logo__o" aria-hidden="true"></span>cki</span>
    <span class="logo__tagline">store</span>
  </a>`;

const THEME_SWITCH_HTML = `
  <button class="theme-switch" id="theme-switch" type="button" role="switch" aria-checked="false"
          aria-label="Modo oscuro" title="Cambiar entre modo claro y oscuro">
    <span class="theme-switch__track" aria-hidden="true">${SUN_ICON}${MOON_ICON}</span>
    <span class="theme-switch__knob" aria-hidden="true">${SUN_ICON}${MOON_ICON}</span>
  </button>`;

function renderHeaderShell(searchQuery) {
  const header = qs('#app-header');
  if (!header) return;
  if (landingMode) {
    header.classList.add('header--landing');
    header.innerHTML = `
      <div class="header__inner container">
        <div class="header__top">
          ${LOGO_HTML}
          <nav class="header__nav" aria-label="Cuenta y tema">
            <div class="header__session" id="header-session-links"></div>
            ${THEME_SWITCH_HTML}
          </nav>
        </div>
      </div>`;
    return;
  }
  header.innerHTML = `
    <div class="header__inner container">
      <div class="header__top">
        ${LOGO_HTML}
        <form class="search-form" id="search-form" role="search" action="./search" method="get">
          <label class="visually-hidden" for="search-input">Buscar productos</label>
          <input class="search-form__input" id="search-input" type="search" name="q"
                 placeholder="Buscar productos, marcas y más…" value="${escapeHtml(searchQuery)}" />
          <button class="search-form__button" type="submit" aria-label="Buscar">${SEARCH_ICON}</button>
        </form>
        <nav class="header__nav" aria-label="Cuenta y carrito">
          <div class="header__session" id="header-session-links"></div>
          <a class="header__cart" href="./cart" aria-label="Ver carrito">
            ${CART_ICON}
            <span class="header__cart-badge header__cart-badge--empty" id="cart-badge"></span>
          </a>
          ${THEME_SWITCH_HTML}
        </nav>
      </div>
      <div class="header__bottom">
        <nav class="categories-nav" id="categories-nav" aria-label="Categorías"></nav>
      </div>
    </div>`;
}

function renderFooter() {
  const footer = qs('#app-footer');
  if (!footer) return;
  // Firma de marca. La razón social, el NIT y el contacto se agregan aquí
  // cuando existan (el dueño pidió no publicar espacios vacíos).
  footer.innerHTML = `
    <div class="footer__content container">
      <p class="footer__firma"><span class="footer__marca">Stocki.</span> Stock para tiendas que van en serio.</p>
      <p class="footer__text">© ${new Date().getFullYear()} Stocki · Colombia</p>
    </div>`;
}

function updateCartBadge() {
  const badge = qs('#cart-badge');
  if (!badge) return;
  const count = getCartCount();
  badge.textContent = count > 99 ? '99+' : String(count);
  badge.classList.toggle('header__cart-badge--empty', count === 0);
}

async function renderSessionLinks() {
  const slot = qs('#header-session-links');
  if (!slot) return;
  let profile = null;
  try {
    const user = await getUser();
    if (user) profile = await getMyProfile();
  } catch {
    // Sin perfil (ej. esquema aún no ejecutado): se muestra el estado invitado
  }
  slot.innerHTML = navLinksHtml(profile);

  const logoutButton = qs('#logout-button');
  if (logoutButton) {
    logoutButton.addEventListener('click', async () => {
      try {
        await signOut();
        // El carrito local se vacía para que otra cuenta en este navegador
        // no herede (ni fusione) los ítems del usuario saliente
        clearLocalCart();
        showToast('Sesión cerrada', 'success');
        window.location.href = './';
      } catch (error) {
        showToast(error.message ?? 'No se pudo cerrar sesión', 'error');
      }
    });
  }
}

async function renderCategoriesNav() {
  const nav = qs('#categories-nav');
  if (!nav) return;
  try {
    const categories = await fetchCategories();
    nav.innerHTML = categories
      .map(
        (category) => `
          <a class="categories-nav__link" href="./search?category=${encodeURIComponent(category.slug)}">
            ${escapeHtml(category.name)}
          </a>`
      )
      .join('');
  } catch {
    // Silencioso: si la base aún no tiene el esquema, el header sigue usable
    nav.innerHTML = '';
  }
}

// landing: header mínimo de la portada (ver landingMode)
export async function initLayout({ searchQuery = '', landing = false } = {}) {
  landingMode = landing;
  // Antes de pintar nada: así también cubre las imágenes que se rendericen después
  installImageFallback();
  renderHeaderShell(searchQuery);
  bindThemeSwitch();
  bindAccountMenu();
  renderFooter();
  updateCartBadge();
  onCartChange(updateCartBadge);

  // En paralelo: ninguna bloquea el renderizado de la página
  renderCategoriesNav();
  renderSessionLinks();

  onAuthChange(async (session) => {
    if (session) {
      try {
        await mergeCartOnLogin();
      } catch {
        // La fusión del carrito no debe romper el login
      }
      updateCartBadge();
    }
    renderSessionLinks();
  });
}

// Guardia para páginas que exigen sesión (y opcionalmente un rol mínimo).
// Devuelve el perfil o redirige y devuelve null.
export async function requireAuth({ roles = null, redirectTo = './auth' } = {}) {
  const user = await getUser();
  if (!user) {
    // Se conserva también el hash para volver a la pestaña exacta (#compras, #ventas…)
    const next = window.location.pathname.split('/').pop() + window.location.search + window.location.hash;
    window.location.href = `${redirectTo}?next=${encodeURIComponent(next)}`;
    return null;
  }
  const profile = await getMyProfile();
  if (roles && !roles.includes(profile?.role)) {
    showToast('No tienes permisos para acceder a esta sección', 'warning');
    window.location.href = './';
    return null;
  }
  return profile;
}
