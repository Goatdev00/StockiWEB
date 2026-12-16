// Archivo: /js/api/listaEspera.js
// Lista de espera de la portada (tabla public.lista_espera, ver
// supabase/lista-espera.sql). El visitante solo puede insertar: RLS no le deja
// leer la tabla, por eso no se pide la fila de vuelta.
import { supabase } from '../supabaseClient.js';

export const INTERESES = ['mayor', 'conectar', 'ambas'];

export async function joinWaitlist({ nombre, tienda, ciudad, contacto, interes }) {
  const { error } = await supabase
    .from('lista_espera')
    .insert({ nombre, tienda, ciudad, contacto, interes, autoriza_datos: true });
  if (error) throw error;
}
