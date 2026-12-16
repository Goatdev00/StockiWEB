# Stocki

Stock para tiendas que van en serio.

## Qué es

Stocki es una tienda de stock para otras tiendas en Colombia. Tiene inventario propio en bodega y lo vende por mayor a tiendas pequeñas y ecommerce. Todos los productos también se pueden vender al detal.

## Cómo funciona

Un solo catálogo, dos modalidades:

1. **Compra por mayor:** la tienda compra el stock, lo recibe y lo vende por mayor o al detal, con su propia marca y su propio precio.
2. **Conecta tu tienda (próximamente):** un ecommerce sin inventario publica el catálogo de Stocki, vende, y Stocki alista y despacha.

## Estado del proyecto

Pre-lanzamiento. La página capta una lista de espera para una primera tanda limitada de tiendas. La modalidad de conexión con ecommerce (Shopify y WooCommerce) llega después de la apertura.

## Qué no es (por ahora)

No es un marketplace con varios proveedores, no maneja billetera ni anticipos, y no ofrece pago contra entrega ni plazos de pago. Hoy Stocki es el único proveedor.

## Hoja de ruta

1. Validación legal y tributaria (IVA, facturación, garantías) y cotizaciones de transportadoras.
2. Piloto cerrado con tiendas invitadas.
3. Apertura, con conexión a Shopify y WooCommerce.
4. Proveedores terceros y anticipos, solo con margen positivo y concepto legal.

## Estructura de la página

Home en tres bloques: Surte, Conecta, Vende. Lista de espera como CTA único. Las secciones «Cómo comprar» e información legal se agregan cuando estén sus datos (ver Pendientes de negocio): la página no publica espacios vacíos.

## Pendientes de negocio

Pedido mínimo, tabla de precios por mayor, margen para tiendas conectadas, reglas de devolución y fletes, empaque neutro o con marca, datos legales (razón social, NIT, políticas).

## Desarrollo

### Stack

| Capa | Tecnología |
|---|---|
| Frontend | HTML5, CSS3 (BEM, variables), JavaScript vanilla ES6+ (módulos, sin build) |
| Backend / BD | Supabase: PostgreSQL + RLS, Auth, Storage, Edge Functions (Deno/TypeScript) |
| Pagos | Bold y MercadoPago (Checkout Pro), vía Edge Functions + webhooks |
| Integración Dropi | Adaptador Dropi (mock hasta conectar la API real) |
| Hosting | GitHub Pages (estático) + dominio propio en Hostinger |

**Principio de seguridad:** el repositorio es público y GitHub Pages solo sirve estáticos. La `publishable key` de Supabase es pública por diseño; **todos los secretos** (Bold, MercadoPago, Dropi, secret key) viven exclusivamente como variables de entorno de las Edge Functions. El frontend jamás decide si un pago fue aprobado: eso lo hacen los webhooks en el servidor.

La tienda (búsqueda, producto, carrito, checkout, cuentas, panel de vendedor y panel admin) sigue funcionando en sus direcciones, aunque la portada de pre-lanzamiento no la enlaza.

### Estructura

```
├── index.html            Portada de pre-lanzamiento: Surte, Conecta, Vende y lista de espera
├── search.html           Búsqueda y filtros
├── product.html          Detalle de producto
├── cart.html             Carrito (localStorage + sync Supabase)
├── checkout.html         Dirección + selección de pasarela (con cuenta o invitado)
├── order-confirmation.html  Estado del pago (fuente de verdad: webhook)
├── auth.html             Login / registro
├── account.html          Perfil, mis compras, activar vendedor
├── seller.html           Panel vendedor (CRUD, Dropi, ventas)
├── admin.html            Panel admin (usuarios, categorías, productos, órdenes)
├── assets/
│   └── og-stocki.png     Imagen al compartir el enlace de la portada (1200×630)
├── css/
│   ├── variables.css     Paleta e identidad (única fuente de colores), tema claro y oscuro
│   ├── base.css          Reset y tipografía
│   ├── components.css    Componentes compartidos (BEM)
│   └── pages/            Estilos por página
├── js/
│   ├── cleanUrl.js       Quita "index" y ".html" de la barra (va en el <head> de cada página)
│   ├── theme.js          Aplica el tema claro/oscuro antes de pintar (va en el <head> de cada página)
│   ├── supabaseClient.js Configuración única de Supabase
│   ├── api/              Acceso a datos (Supabase + Edge Functions)
│   ├── ui/               Renderizado del DOM (layout, toasts, modales…)
│   ├── pages/            Controlador de cada página (orquesta api + ui)
│   └── utils/            Helpers (formato COP, DOM)
├── scripts/
│   └── check-clean-urls.sh  Comprobación de URLs limpias (la corre el deploy)
└── supabase/
    ├── schema.sql        Esquema completo: tablas, RLS, Storage, seed
    ├── lista-espera.sql  Tabla de la lista de espera de la portada
    ├── catalogo-instagram.sql  Catálogo de los productos de Instagram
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

### Lista de espera

El formulario de la portada pide nombre, tienda o ecommerce, ciudad, WhatsApp o correo, el interés (comprar por mayor, conectar su tienda o ambas) y la autorización de datos (Ley 1581). Guarda en la tabla `public.lista_espera`.

- **Activarla:** ejecutar `supabase/lista-espera.sql` completo en el editor SQL de Supabase (después de `schema.sql`). Se puede re-ejecutar. Mientras no exista la tabla, el formulario muestra que no pudo guardar y no pierde lo escrito.
- **Seguridad:** cualquier visitante puede inscribirse, pero no leer, editar ni borrar inscripciones; solo el admin las lee. El visitante solo escribe los campos del formulario (id y fecha los pone la base), cada campo tiene límites, el contacto debe ser un correo o un teléfono, y sin la autorización no se guarda nada. Un campo oculto filtra bots sencillos.
- **Ver los inscritos:** Supabase, Table Editor > `lista_espera`.

### Tema claro y oscuro

El tema por defecto es el claro. Un interruptor de sol y luna en el header cambia al oscuro, y la elección queda guardada en el navegador de cada visitante (`localStorage`, clave `stocki-tema`). Cada página carga `js/theme.js` en el `<head>`, justo después de `cleanUrl.js`, para aplicar el tema antes de pintar. Los colores de los dos temas salen de `css/variables.css`: un color nuevo que cambie con el fondo necesita su versión oscura.

### URLs limpias

La barra de direcciones nunca muestra `index` ni `.html`: el inicio es `stocki.site/` y cada sección va sin extensión (`/search`, `/product?id=…`, `/cart`, `/account#compras`…). GitHub Pages ya sirve `/product` con `product.html`, así que basta con escribir así los enlaces. Reglas para cualquier página, incluidas las nuevas:

1. Los enlaces y redirecciones van sin extensión: `./product?id=…`, `./cart`, y `./` para el inicio (nunca `./index`).
2. Cada página carga en su `<head>`, justo después de `<meta charset>`, `<script src="./js/cleanUrl.js"></script>`. Ese script limpia la dirección cuando alguien llega por un enlace viejo con `.html` (enlaces guardados, el retorno de una pasarela de pago, buscadores).
3. El deploy corre `scripts/check-clean-urls.sh` antes de publicar: si algún enlace usa `.html` o `./index`, o una página no carga `cleanUrl.js`, falla y no publica. Se puede correr a mano con `bash scripts/check-clean-urls.sh`.

### Desarrollo local

Los módulos ES no funcionan abriendo el archivo con doble clic (`file://`): sirve la carpeta por HTTP con un servidor que, como GitHub Pages, sirva `/product` con `product.html`:

```bash
npx serve . -l 5500
```

Abre `http://localhost:5500`. (`python -m http.server` no sirve direcciones sin extensión: los enlaces internos darían 404.) Necesitas haber ejecutado `supabase/schema.sql` en el editor SQL de tu proyecto Supabase para ver datos.

### Despliegue

Cada push a `main` publica el sitio con `.github/workflows/deploy-pages.yml` (en Settings > Pages la fuente debe ser «GitHub Actions»). El workflow corre primero `scripts/check-clean-urls.sh` y, si falla, no publica. El dominio `stocki.site` está en el archivo `CNAME`.

### Puesta en marcha completa

Los pasos detallados (SQL, secretos, deploy de funciones, GitHub Pages, DNS de Hostinger y registro de webhooks en Bold/MercadoPago) están en la **Lista de requisitos** entregada junto con este proyecto. Resumen:

1. Ejecutar `supabase/schema.sql` en el editor SQL de Supabase, y después `supabase/lista-espera.sql`.
2. Registrarte en la web y auto-promoverte a admin (bloque final del schema.sql).
3. `supabase secrets set --env-file supabase/.env` (a partir de `.env.example`).
4. `supabase functions deploy` (los webhooks y `payments-create` ya van con `verify_jwt=false`).
5. Configurar GitHub Pages con fuente «GitHub Actions» y el dominio (ver Despliegue).
6. Registrar las URLs de los webhooks en los paneles de Bold y MercadoPago.

### Compra sin cuenta (invitado)

El checkout no exige sesión. Sin cuenta, el flujo es:

1. `create_guest_order()` (función SQL `SECURITY DEFINER`) crea la orden con `buyer_id = NULL`. Valida en el servidor productos, stock y datos de envío, y calcula precios y total desde `products`: del navegador solo acepta qué producto y cuántas unidades.
2. Devuelve un **token secreto** que solo conoce el comprador: en la base queda únicamente su hash SHA-256 (`orders.guest_token_hash`), así que ni un vendedor ni un admin que lea la fila pueden usarlo.
3. Con ese token el invitado consulta su orden (`get_guest_order()`) y la paga (`payments-create` lo acepta en lugar de la sesión). El enlace de su orden es `order-confirmation?order=…&token=…`; como no hay cuenta ni «Mis compras», ese enlace es su único acceso y la página le pide guardarlo.

Las órdenes con cuenta no cambian: siguen protegidas por RLS y por la sesión de su dueño, y el token de invitado nunca las abre.

Si la base aún no tiene estas funciones (schema.sql sin re-ejecutar), el checkout lo detecta y pide iniciar sesión como antes: publicar el frontend primero no rompe nada.

### Estado de integraciones

- **Bold / MercadoPago:** implementados con placeholders de credenciales; cobro a cuenta receptora única. La arquitectura (patrón adaptador + tabla `seller_payment_accounts`) ya está prevista para el cobro independiente por vendedor.
- **Dropi:** adaptador con implementación simulada (`// TODO: conectar API real de Dropi`); se reemplaza en un solo punto (`supabase/functions/_shared/dropi/`) al recibir token y documentación.
