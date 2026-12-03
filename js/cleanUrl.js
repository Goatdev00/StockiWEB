// Archivo: /js/cleanUrl.js
// URLs limpias: la barra de direcciones nunca muestra "index" ni ".html".
// GitHub Pages ya sirve /product con el archivo de esa página, así que los enlaces
// del sitio van sin extensión (./product?id=…, y ./ para el inicio). Este
// script cubre a quien llegue por una dirección vieja (un enlace guardado, el
// retorno de una pasarela de pago, un buscador): la reescribe sin recargar.
// Es un script clásico, no módulo, y va en el <head> de TODAS las páginas,
// antes de los estilos, para que corrija la dirección antes de pintar nada.
(function () {
  var path = window.location.pathname;
  var clean = path
    .replace(/\/index(?:\.html)?$/, '/')
    .replace(/\.html$/, '');
  if (clean !== path) {
    window.history.replaceState(
      window.history.state,
      '',
      clean + window.location.search + window.location.hash
    );
  }
})();
