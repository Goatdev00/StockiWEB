// Archivo: /js/theme.js
// Tema claro/oscuro: aplica el que el visitante eligió con el interruptor del
// header (js/ui/layout.js lo guarda en localStorage). Por defecto, claro.
// Es un script clásico, no módulo, y va en el <head> de cada página antes de
// los estilos: así la página no aparece un instante en claro antes de oscurecerse.
(function () {
  try {
    if (localStorage.getItem('stocki-tema') === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    }
  } catch (e) {
    // Almacenamiento bloqueado (modo privado estricto): queda el tema claro
  }
})();
