// Archivo: /js/pages/home.js
// Portada de pre-lanzamiento: header mínimo y el formulario de la lista de
// espera (único botón de la página). Sin catálogo mientras no haya stock real.
import { initLayout } from '../ui/layout.js';
import { joinWaitlist, INTERESES } from '../api/listaEspera.js';
import { qs } from '../utils/dom.js';

// Mismas reglas que la tabla (supabase/lista-espera.sql), con mensajes claros
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE_RE = /^[+0-9 ()-]+$/;

function validContact(value) {
  if (EMAIL_RE.test(value)) return true;
  const digits = value.replace(/\D/g, '');
  return PHONE_RE.test(value) && digits.length >= 7 && digits.length <= 15;
}

function readForm(form) {
  const data = new FormData(form);
  const text = (name) => String(data.get(name) ?? '').trim().replace(/\s+/g, ' ');
  return {
    nombre: text('nombre'),
    tienda: text('tienda'),
    ciudad: text('ciudad'),
    contacto: text('contacto'),
    interes: String(data.get('interes') ?? ''),
    autoriza: data.get('autoriza') === 'on',
    trampa: text('web'),
  };
}

function validate(values) {
  const errors = {};
  if (values.nombre.length < 2) errors.nombre = 'Escribe tu nombre.';
  if (values.tienda.length < 2) errors.tienda = 'Escribe el nombre de tu tienda, tu @ o tu sitio web.';
  if (values.ciudad.length < 2) errors.ciudad = 'Escribe tu ciudad.';
  if (!values.contacto) errors.contacto = 'Déjanos un WhatsApp o un correo.';
  else if (!validContact(values.contacto)) errors.contacto = 'Revisa el número o el correo: no parece válido.';
  if (!INTERESES.includes(values.interes)) errors.interes = 'Elige una opción.';
  if (!values.autoriza) errors.autoriza = 'Necesitamos tu autorización para guardar tus datos.';
  return errors;
}

// Cada error queda debajo de su campo y el campo se marca como inválido
function showErrors(form, errors) {
  for (const name of ['nombre', 'tienda', 'ciudad', 'contacto', 'interes', 'autoriza']) {
    const message = errors[name] ?? '';
    const box = qs(`#espera-${name}-error`);
    box.textContent = message;
    box.hidden = !message;
    const fields = name === 'interes' ? form.querySelectorAll('input[name="interes"]') : [form.elements[name]];
    fields.forEach((field) => field.setAttribute('aria-invalid', String(Boolean(message))));
  }
  const first = ['nombre', 'tienda', 'ciudad', 'contacto', 'interes', 'autoriza'].find((name) => errors[name]);
  if (first) {
    const field = first === 'interes' ? form.querySelector('input[name="interes"]') : form.elements[first];
    field.focus();
  }
}

function showSuccess() {
  qs('#espera-form').hidden = true;
  const success = qs('#espera-exito');
  success.hidden = false;
  success.focus();
}

function bindWaitlist() {
  const form = qs('#espera-form');
  const submit = qs('#espera-enviar');
  const generalError = qs('#espera-error');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    generalError.hidden = true;
    const values = readForm(form);
    const errors = validate(values);
    showErrors(form, errors);
    if (Object.keys(errors).length > 0) return;

    // Un bot que llenó el campo oculto recibe la misma respuesta, sin guardar nada
    if (values.trampa) {
      showSuccess();
      return;
    }

    submit.disabled = true;
    submit.textContent = 'Guardando…';
    try {
      await joinWaitlist(values);
      showSuccess();
    } catch (error) {
      console.error(error);
      generalError.textContent = 'No pudimos guardar tu inscripción. Revisa tu conexión e intenta de nuevo.';
      generalError.hidden = false;
      submit.disabled = false;
      submit.textContent = 'Unirme a la lista de espera';
    }
  });

  // Al corregir un campo se borra su error
  form.addEventListener('input', (event) => {
    const name = event.target.name;
    const box = qs(`#espera-${name}-error`);
    if (!box || box.hidden) return;
    box.hidden = true;
    const fields = name === 'interes' ? form.querySelectorAll('input[name="interes"]') : [event.target];
    fields.forEach((field) => field.removeAttribute('aria-invalid'));
  });
}

initLayout({ landing: true });
bindWaitlist();
