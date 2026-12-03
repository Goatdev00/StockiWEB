-- Archivo: /supabase/catalogo-instagram.sql
-- Reemplaza el catálogo de demostración por los productos publicados en
-- Instagram (@stocki.col). Ejecutar COMPLETO, una vez, en el editor SQL de
-- Supabase. Es re-ejecutable: no duplica productos ni categorías.
--
-- Todos los productos quedan AGOTADOS (stock 0). Mientras lo estén, la web
-- muestra "Agotado" en lugar del precio, por eso el precio queda en 0.
-- Para volver a vender uno, actualiza precio y stock a la vez (ver el final).

begin;

-- 1. Categorías del nuevo catálogo. La primera versión de este script creó
--    "Motos": si existe, se renombra a "Vehículos" (conserva sus productos).
update public.categories
set name = 'Vehículos', slug = 'vehiculos'
where slug = 'motos'
  and not exists (select 1 from public.categories where slug = 'vehiculos');

insert into public.categories (name, slug) values
  ('Tecnología', 'tecnologia'),
  ('Hogar', 'hogar'),
  ('Belleza y cuidado personal', 'belleza-cuidado-personal'),
  ('Vehículos', 'vehiculos')
on conflict (slug) do nothing;

-- 2. Retirar los 12 productos de demostración. Se desactivan en vez de
--    borrarse porque pueden aparecer en pedidos ya registrados.
update public.products
set active = false
where seller_id is null
  and source = 'manual'
  and array_to_string(images, ' ') like '%/assets/products/stocki-%';

-- 3. "Deportes" se queda sin productos activos: se quita del menú
delete from public.categories c
where c.slug = 'deportes'
  and not exists (
    select 1 from public.products p where p.category_id = c.id and p.active
  );

-- 4. Productos de Instagram, en el orden del perfil (el más reciente primero)
insert into public.products
  (title, description, category_id, price, stock, images, free_shipping, created_at)
select
  v.title,
  v.description,
  c.id,
  0,
  0,
  v.images,
  false,
  now() - make_interval(secs => v.orden)
from (values
  (1, 'Cesto para ropa sucia de 2 compartimentos',
   'Cesto organizador con dos compartimentos (Dark Laundry / Light Laundry) para separar la ropa oscura de la clara desde que te la quitas. Estructura metálica en X, bolsa de tela y asas para llevarlo hasta la lavadora.',
   'hogar',
   array['https://stocki.site/assets/products/ig-cesto-ropa-1.webp',
         'https://stocki.site/assets/products/ig-cesto-ropa-2.webp',
         'https://stocki.site/assets/products/ig-cesto-ropa-3.webp']),
  (2, 'Kit de herramientas para el hogar con maletín',
   'Kit completo para reparaciones de la casa en un maletín compacto: martillo, alicate, alicate de punta, llave ajustable, nivel, flexómetro de 3 m, pelacables, destornillador con puntas intercambiables, destornilladores de precisión, llaves hexagonales, bisturí y tornillos con chazos.',
   'hogar',
   array['https://stocki.site/assets/products/ig-kit-herramientas-1.webp',
         'https://stocki.site/assets/products/ig-kit-herramientas-2.webp',
         'https://stocki.site/assets/products/ig-kit-herramientas-3.webp']),
  (3, 'Limpiador eléctrico de brochas de maquillaje',
   'Lava tus brochas de maquillaje sin esfuerzo: ponlas en la tapa, agrega agua con jabón y enciende el limpiador con un toque. Las brochas giran dentro del vaso y quedan limpias, lo que también ayuda a cuidar tu piel.',
   'belleza-cuidado-personal',
   array['https://stocki.site/assets/products/ig-limpiador-brochas-1.webp',
         'https://stocki.site/assets/products/ig-limpiador-brochas-2.webp',
         'https://stocki.site/assets/products/ig-limpiador-brochas-3.webp']),
  (4, 'Cinturón térmico para cólicos menstruales',
   'Cinturón con almohadilla de calor y masaje para aliviar los cólicos menstruales. Se maneja con dos botones en el frente y su correa se ajusta a la cintura para que puedas seguir con tu día.',
   'belleza-cuidado-personal',
   array['https://stocki.site/assets/products/ig-cinturon-colicos-1.webp',
         'https://stocki.site/assets/products/ig-cinturon-colicos-2.webp',
         'https://stocki.site/assets/products/ig-cinturon-colicos-3.webp']),
  (5, 'Licuadora portátil tipo botella',
   'Licuadora portátil en forma de botella para preparar jugos, batidos y smoothies donde estés. Vaso transparente, tapa con correa para llevarla y cuchillas de cuatro aspas. Colores: morado, azul y rosado.',
   'hogar',
   array['https://stocki.site/assets/products/ig-licuadora-portatil-1.webp',
         'https://stocki.site/assets/products/ig-licuadora-portatil-2.webp',
         'https://stocki.site/assets/products/ig-licuadora-portatil-3.webp']),
  (6, 'AirPods 3 – Audífonos inalámbricos',
   'Audífonos inalámbricos AirPods 3 con estuche de carga. Se conectan por Bluetooth a tu celular para escuchar música y contestar llamadas.',
   'tecnologia',
   array['https://stocki.site/assets/products/ig-airpods-3-1.webp',
         'https://stocki.site/assets/products/ig-airpods-3-2.webp',
         'https://stocki.site/assets/products/ig-airpods-3-3.webp']),
  (7, 'Luz LED ojo de ángel de alta potencia para moto',
   'Exploradora LED tipo ojo de ángel para moto: doble foco LED de alta potencia rodeado por un aro de luz. Ilumina mejor tu camino y le da un estilo único a tu moto.',
   'vehiculos',
   array['https://stocki.site/assets/products/ig-ojo-de-angel-1.webp',
         'https://stocki.site/assets/products/ig-ojo-de-angel-2.webp',
         'https://stocki.site/assets/products/ig-ojo-de-angel-3.webp'])
) as v(orden, title, description, category_slug, images)
join public.categories c on c.slug = v.category_slug
where not exists (
  select 1 from public.products p
  where p.seller_id is null and p.title = v.title
);

commit;

-- 5. Comprobación: deben salir los 7 productos, activos y con stock 0
select p.title, c.name as categoria, p.price, p.stock, p.active
from public.products p
left join public.categories c on c.id = p.category_id
where p.active
order by p.created_at desc;

-- Para volver a vender un producto más adelante, cambia precio y stock a la
-- vez: si solo subes el stock, se mostraría y vendería a $0. Ejemplo (los
-- números son de muestra, pon los reales):
--   update public.products
--   set price = 100000, stock = 10
--   where seller_id is null and title = 'AirPods 3 – Audífonos inalámbricos';
