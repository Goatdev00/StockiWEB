// Archivo: /js/api/directorio.js
// Datos del directorio (CRM) del admin. Las tablas crm_* tienen RLS de solo
// admin: para cualquier otra cuenta la base devuelve 0 filas o un error.
import { supabase } from '../supabaseClient.js';

// Columnas que el formulario puede escribir (nunca id, fechas ni autor)
const EDITABLE_FIELDS = [
  'kind', 'status', 'priority', 'business_name', 'legal_name', 'contact_name',
  'contact_role', 'description', 'phones', 'email', 'website', 'instagram',
  'facebook', 'tiktok', 'address', 'mall', 'unit', 'sector', 'city', 'tags',
  'source', 'next_step', 'follow_up_on', 'notes',
];

const CONTACT_SELECT = '*, crm_contact_categories(category_id)';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function pickEditable(fields) {
  return Object.fromEntries(
    Object.entries(fields).filter(([key]) => EDITABLE_FIELDS.includes(key))
  );
}

// La relación llega como [{ category_id }]: se aplana a una lista de ids
function withCategoryIds(row) {
  const { crm_contact_categories: links = [], ...contact } = row;
  return { ...contact, category_ids: links.map((link) => link.category_id) };
}

// Error de "la tabla no existe": falta ejecutar supabase/directorio.sql
export function isMissingTableError(error) {
  return ['42P01', 'PGRST205', 'PGRST200'].includes(error?.code);
}

// El contacto ya no existe (se eliminó en otra pestaña o en este mismo momento):
// una lectura con .single() da PGRST116 y un cambio no toca ninguna fila
export function isGoneError(error) {
  return ['PGRST116', 'CRM_GONE'].includes(error?.code);
}

function goneError() {
  const error = new Error('El contacto ya no existe');
  error.code = 'CRM_GONE';
  return error;
}

// Sin respuesta de la base: se cortó por tiempo o falló la red. A diferencia de
// un error con código, no se sabe si el cambio alcanzó a guardarse.
export function isUncertainError(error) {
  return !error?.code;
}

// --- Categorías (rubros) -------------------------------------------------------

// Las consultas que reciben { signal } se pueden cancelar (el formulario de
// contacto corta un guardado que no responde, y la página corta todo lo que
// va en camino cuando se cierra la sesión)
const cancellable = (query, signal) => (signal ? query.abortSignal(signal) : query);

export async function fetchCrmCategories({ signal } = {}) {
  const { data, error } = await cancellable(supabase
    .from('crm_categories')
    .select('id, name, slug')
    .order('name', { ascending: true }), signal);
  if (error) throw error;
  return data;
}

export async function createCrmCategory({ name, slug }, { signal } = {}) {
  const { data, error } = await cancellable(supabase
    .from('crm_categories')
    .insert({ name, slug })
    .select('id, name, slug')
    .single(), signal);
  if (error) throw error;
  return data;
}

export async function updateCrmCategory(id, { name, slug }, { signal } = {}) {
  const { data, error } = await cancellable(supabase
    .from('crm_categories')
    .update({ name, slug })
    .eq('id', id)
    .select('id, name, slug')
    .single(), signal);
  if (error) throw error;
  return data;
}

// Los contactos no se borran: solo pierden esa categoría (ON DELETE CASCADE del vínculo)
export async function deleteCrmCategory(id, { signal } = {}) {
  const { error } = await cancellable(supabase.from('crm_categories').delete().eq('id', id), signal);
  if (error) throw error;
}

// --- Contactos -----------------------------------------------------------------

// Supabase devuelve como mucho 1000 filas por consulta (y lo corta sin avisar):
// se pide por páginas hasta tenerlas todas. El orden incluye el id para que
// ninguna fila se repita ni se salte entre una página y la siguiente.
const PAGE_SIZE = 1000;
const MAX_PAGES = 200;

export async function fetchContacts({ signal } = {}) {
  const contacts = [];
  let total = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const from = contacts.length;
    const { data, error, count } = await cancellable(supabase
      .from('crm_contacts')
      .select(CONTACT_SELECT, page === 0 ? { count: 'exact' } : undefined)
      .order('business_name', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1), signal);
    if (error) throw error;
    if (page === 0 && Number.isInteger(count)) total = count;
    contacts.push(...data.map(withCategoryIds));
    if (data.length === 0 || (total !== null && contacts.length >= total)) break;
  }
  return contacts;
}

export async function fetchContact(id, { signal } = {}) {
  const { data, error } = await cancellable(supabase
    .from('crm_contacts')
    .select(CONTACT_SELECT)
    .eq('id', id)
    .single(), signal);
  if (error) throw error;
  return withCategoryIds(data);
}

// El id lo genera la página al abrir el formulario (newUuid). Si un intento
// anterior sí se guardó pero se perdió la respuesta, el reintento no crea otro
// contacto: la fila ya existe, el INSERT no hace nada (ON CONFLICT DO NOTHING) y
// se le aplica lo del formulario. Así un intento viejo que llegue tarde tampoco
// pisa lo que se guardó después.
export async function createContact(id, fields, categoryIds = [], { signal } = {}) {
  const { data, error } = await cancellable(supabase
    .from('crm_contacts')
    .upsert({ ...pickEditable(fields), id }, { onConflict: 'id', ignoreDuplicates: true })
    .select('id'), signal);
  if (error) throw error;
  if (data.length === 0) await updateContact(id, fields, { signal });
  await setContactCategories(id, categoryIds, { signal });
}

// Si el contacto ya no existe, el cambio no toca ninguna fila: error CRM_GONE
export async function updateContact(id, fields, { signal } = {}) {
  const { data, error } = await cancellable(supabase
    .from('crm_contacts')
    .update(pickEditable(fields))
    .eq('id', id)
    .select('id'), signal);
  if (error) throw error;
  if (data.length === 0) throw goneError();
}

// Deja al contacto exactamente con las categorías marcadas en el formulario.
// No depende de lo que la página creía que tenía (otra pestaña pudo cambiarlo) y
// se puede repetir sin error: los vínculos que ya existen se ignoran.
// Primero se agregan las nuevas y después se quitan las que sobran: si se corta
// a mitad de camino, quedan de más, pero nunca se pierden las que tenía.
export async function setContactCategories(contactId, categoryIds, { signal } = {}) {
  // Los ids van dentro del filtro "not.in.(…)": solo se aceptan UUID
  if (!categoryIds.every((id) => UUID_PATTERN.test(id))) throw new Error('Id de categoría inválido');
  if (categoryIds.length > 0) {
    const { error } = await cancellable(supabase
      .from('crm_contact_categories')
      .upsert(
        categoryIds.map((categoryId) => ({ contact_id: contactId, category_id: categoryId })),
        { onConflict: 'contact_id,category_id', ignoreDuplicates: true }
      ), signal);
    if (error) throw error;
  }
  let removal = supabase.from('crm_contact_categories').delete().eq('contact_id', contactId);
  if (categoryIds.length > 0) removal = removal.not('category_id', 'in', `(${categoryIds.join(',')})`);
  const { error: removeError } = await cancellable(removal, signal);
  if (removeError) throw removeError;
}

// El trigger de la base registra el cambio en la bitácora
export async function updateContactStatus(id, status, { signal } = {}) {
  await updateContact(id, { status }, { signal });
}

export async function deleteContact(id, { signal } = {}) {
  const { error } = await cancellable(supabase.from('crm_contacts').delete().eq('id', id), signal);
  if (error) throw error;
}

// --- Bitácora --------------------------------------------------------------------

export async function fetchActivities(contactId, { signal } = {}) {
  const { data, error } = await cancellable(supabase
    .from('crm_activities')
    .select('id, kind, body, old_status, new_status, created_at, author:profiles(full_name)')
    .eq('contact_id', contactId)
    .order('created_at', { ascending: false }), signal);
  if (error) throw error;
  return data;
}

// El id lo genera la página (newUuid) y se repite en cada reintento hasta que
// se registra: si el primer intento sí se guardó y se perdió la respuesta, el
// reintento corrige esa misma entrada (aunque se haya cambiado el texto) en vez
// de dejarla dos veces en la bitácora.
export async function addActivity(contactId, { id, kind, body }, { signal } = {}) {
  if (!UUID_PATTERN.test(id ?? '')) throw new Error('Id de entrada inválido');
  const { error } = await cancellable(supabase
    .from('crm_activities')
    .upsert({ id, contact_id: contactId, kind, body }, { onConflict: 'id' }), signal);
  if (error) throw error;
}

export async function deleteActivity(id, { signal } = {}) {
  const { error } = await cancellable(supabase.from('crm_activities').delete().eq('id', id), signal);
  if (error) throw error;
}
