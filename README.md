# Stocki

Marketplace estilo MercadoLibre Colombia: cualquiera puede comprar —con cuenta o **como invitado, sin registrarse**— y, si lo desea, activar su perfil de **vendedor** para publicar productos propios o importados desde **Dropi** (dropshipping). Pagos con **Bold** y **MercadoPago**.

## Stack

| Capa | Tecnología |
|---|---|
| Frontend | HTML5, CSS3 (BEM, variables), JavaScript vanilla ES6+ (módulos, sin build) |
| Backend / BD | Supabase: PostgreSQL + RLS, Auth, Storage, Edge Functions (Deno/TypeScript) |
| Pagos | Bold y MercadoPago (Checkout Pro), vía Edge Functions + webhooks |
| Dropshipping | Adaptador Dropi (mock hasta conectar la API real) |
| Hosting | GitHub Pages (estático) + dominio propio en Hostinger |

**Principio de seguridad:** el repositorio es público y GitHub Pages solo sirve estáticos. La `publishable key` de Supabase es pública por diseño; **todos los secretos** (Bold, MercadoPago, Dropi, secret key) viven exclusivamente como variables de entorno de las Edge Functions. El frontend jamás decide si un pago fue aprobado: eso lo hacen los webhooks en el servidor.

## Estructura

```
├── index.html            Home (banner + grid de productos)
├── search.html           Búsqueda y filtros
├── product.html          Detalle de producto
├── cart.html             Carrito (localStorage + sync Supabase)
├── checkout.html         Dirección + selección de pasarela (con cuenta o invitado)
├── order-confirmation.html  Estado del pago (fuente de verdad: webhook)
├── auth.html             Login / registro
├── account.html          Perfil, mis compras, activar vendedor
├── seller.html           Panel vendedor (CRUD, Dropi, ventas)
├── admin.html            Panel admin (usuarios, categorías, productos, órdenes)
├── directorio.html       Directorio (CRM) del admin: clientes, proveedores y compradores
├── css/
│   ├── variables.css     Paleta e identidad (única fuente de colores)
│   ├── base.css          Reset y tipografía
│   ├── components.css    Componentes compartidos (BEM)
│   └── pages/            Estilos por página
├── js/
│   ├── cleanUrl.js       Quita "index" y ".html" de la barra (va en el <head> de cada página)
│   ├── supabaseClient.js Configuración única de Supabase
│   ├── api/              Acceso a datos (Supabase + Edge Functions)
│   ├── ui/               Renderizado del DOM (layout, toasts, modales…)
│   ├── pages/            Controlador de cada página (orquesta api + ui)
│   └── utils/            Helpers (formato COP, DOM)
├── scripts/
│   └── check-clean-urls.sh  Comprobación de URLs limpias (la corre el deploy)
└── supabase/
    ├── schema.sql        Esquema completo: tablas, RLS, Storage, seed
    ├── directorio.sql    Solo el directorio (CRM), para bases ya creadas
    ├── config.toml       Config CLI (funciones públicas: webhooks y payments-create)
    ├── .env.example      Plantilla de secretos de Edge Functions
    └── functions/
        ├── _shared/      cors, cliente admin, adaptadores (pagos, dropi)
        ├── payments-create/        Inicia pago (firma Bold / preferencia MP)
        ├── payments-webhook-bold/  Confirma/rechaza pagos Bold
        ├── payments-webhook-mp/    Confirma/rechaza pagos MercadoPago
        ├── dropi-products/         Catálogo Dropi para importar
        ├── dropi-import/           Importa producto con margen del vendedor
        └── dropi-sync/             Sincroniza stock/costos desde Dropi
```

## URLs limpias

La barra de direcciones nunca muestra `index` ni `.html`: el inicio es `stocki.site/` y cada sección va sin extensión (`/search`, `/product?id=…`, `/cart`, `/account#compras`…). GitHub Pages ya sirve `/product` con `product.html`, así que basta con escribir así los enlaces. Reglas para cualquier página, incluidas las nuevas:

1. Los enlaces y redirecciones van sin extensión: `./product?id=…`, `./cart`, y `./` para el inicio (nunca `./index`).
2. Cada página carga en su `<head>`, justo después de `<meta charset>`, `<script src="./js/cleanUrl.js"></script>`. Ese script limpia la dirección cuando alguien llega por un enlace viejo con `.html` (enlaces guardados, el retorno de una pasarela de pago, buscadores).
3. El deploy corre `scripts/check-clean-urls.sh` antes de publicar: si algún enlace usa `.html` o `./index`, o una página no carga `cleanUrl.js`, falla y no publica. Se puede correr a mano con `bash scripts/check-clean-urls.sh`.

## Desarrollo local

Los módulos ES no funcionan abriendo el archivo con doble clic (`file://`): sirve la carpeta por HTTP con un servidor que, como GitHub Pages, sirva `/product` con `product.html`:

```bash
npx serve . -l 5500
```

Abre `http://localhost:5500`. (`python -m http.server` no sirve direcciones sin extensión: los enlaces internos darían 404.) Necesitas haber ejecutado `supabase/schema.sql` en el editor SQL de tu proyecto Supabase para ver datos.

## Puesta en marcha completa

Los pasos detallados (SQL, secretos, deploy de funciones, GitHub Pages, DNS de Hostinger y registro de webhooks en Bold/MercadoPago) están en la **Lista de requisitos** entregada junto con este proyecto. Resumen:

1. Ejecutar `supabase/schema.sql` en el editor SQL de Supabase.
2. Registrarte en la web y auto-promoverte a admin (bloque final del schema.sql).
3. `supabase secrets set --env-file supabase/.env` (a partir de `.env.example`).
4. `supabase functions deploy` (los webhooks y `payments-create` ya van con `verify_jwt=false`).
5. Activar GitHub Pages sobre la rama `main` y configurar el dominio.
6. Registrar las URLs de los webhooks en los paneles de Bold y MercadoPago.

## Compra sin cuenta (invitado)

El checkout no exige sesión. Sin cuenta, el flujo es:

1. `create_guest_order()` (función SQL `SECURITY DEFINER`) crea la orden con `buyer_id = NULL`. Valida en el servidor productos, stock y datos de envío, y calcula precios y total desde `products`: del navegador solo acepta qué producto y cuántas unidades.
2. Devuelve un **token secreto** que solo conoce el comprador: en la base queda únicamente su hash SHA-256 (`orders.guest_token_hash`), así que ni un vendedor ni un admin que lea la fila pueden usarlo.
3. Con ese token el invitado consulta su orden (`get_guest_order()`) y la paga (`payments-create` lo acepta en lugar de la sesión). El enlace de su orden es `order-confirmation?order=…&token=…`; como no hay cuenta ni «Mis compras», ese enlace es su único acceso y la página le pide guardarlo.

Las órdenes con cuenta no cambian: siguen protegidas por RLS y por la sesión de su dueño, y el token de invitado nunca las abre.

Si la base aún no tiene estas funciones (schema.sql sin re-ejecutar), el checkout lo detecta y pide iniciar sesión como antes: publicar el frontend primero no rompe nada.

## Directorio (CRM) del admin

`/directorio`, enlazado desde el panel admin, es la libreta de contactos del negocio: clientes, proveedores y compradores potenciales. Por cada contacto guarda:

- sus datos (teléfonos con botón de WhatsApp, correo, redes, dirección con enlace a Google Maps);
- sus categorías o rubros;
- el **estado** en que va la relación (por contactar → contactado → interesado → negociando → activo, o en pausa o descartado);
- el próximo paso y su fecha de seguimiento;
- una **bitácora** de llamadas, visitas y notas.

Cada cambio de estado se anota automáticamente en la bitácora, y la lista se puede exportar a Excel (CSV).

- **Activarlo en una base que ya existe:** ejecutar `supabase/directorio.sql` en el editor SQL de Supabase. Una instalación nueva no lo necesita: `schema.sql` ya trae el mismo bloque (sección 7). Ambos se pueden re-ejecutar.
- **Seguridad:** las tablas `crm_*` tienen RLS de solo admin. Sin sesión ni siquiera hay acceso a la tabla, y cualquier otra cuenta ve 0 filas. Si la sesión se cierra o entra otra cuenta en el mismo navegador (también desde otra pestaña), la página borra los contactos de la pantalla y se recarga.
- **Los contactos no van en el repositorio** (es público). La carga inicial es un archivo SQL privado, fuera de git, que se ejecuta una vez en el editor SQL. Lo demás se agrega desde la página.

## Estado de integraciones

- **Bold / MercadoPago:** implementados con placeholders de credenciales; cobro a cuenta receptora única. La arquitectura (patrón adaptador + tabla `seller_payment_accounts`) ya está prevista para el cobro independiente por vendedor.
- **Dropi:** adaptador con implementación simulada (`// TODO: conectar API real de Dropi`); se reemplaza en un solo punto (`supabase/functions/_shared/dropi/`) al recibir token y documentación.
