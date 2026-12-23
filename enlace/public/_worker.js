// El navegador conserva el origen de Pages y sus datos locales.
export default {
  fetch(solicitud, entorno) {
    return entorno.SITIO.fetch(solicitud);
  },
};
