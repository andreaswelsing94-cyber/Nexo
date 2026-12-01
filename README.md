# Nexo — mapa societario

PWA local-first para explorar sociedades relacionadas, registrar evidencia y distinguir indicios de relaciones confirmadas. Puede publicarse en GitHub Pages y abrirse desde un enlace; la base de clientes no se guarda en GitHub ni en un servidor.

## Arranque

```bash
python3 -m http.server 8765
```

Abre `http://127.0.0.1:8765`.

No necesita instalar paquetes. La primera ejecución importa `seed_companies.json` al almacenamiento privado del navegador. Después funciona sin conexión gracias al service worker. En móvil puede instalarse con “Añadir a pantalla de inicio”.

## Qué incluye

- Red interactiva de sociedades, AIE y holdings.
- Importación inicial de los clientes suministrados.
- Detección explicable de CIF, domicilio, teléfono y términos distintivos coincidentes.
- Flujo de revisión: sugerida, confirmada o descartada.
- Evidencia con fuente, URL, extracto, peso y marca de fuente oficial.
- Acceso directo a búsqueda de BORME por razón social.
- Persistencia totalmente local en el navegador.
- Copia de seguridad JSON para trasladar datos entre dispositivos.
- PWA instalable y uso sin conexión.
- Asistente configurable con OpenAI, Claude/Anthropic o un endpoint compatible.
- Chat con el mapa completo y propuestas de cambios que requieren confirmación humana.
- Importación masiva de Excel (`.xlsx`/`.xls`), CSV, TSV y JSON con vista previa y deduplicación.

## Importación masiva

Pulsa **Importar archivo** y selecciona un Excel, CSV, TSV o JSON. Nexo reconoce automáticamente columnas habituales como `Nombre`, `CIF`, `Domicilio`, `Población`, `Provincia`, `País`, `Teléfono` y `Nombre Comercial`. Antes de guardar muestra las filas nuevas y duplicadas. Los duplicados se detectan por CIF o, si no existe, por nombre y domicilio normalizados.

La misma opción restaura una copia JSON completa exportada anteriormente. El procesamiento se realiza dentro del navegador; el archivo no se sube a ningún servidor.

## Asistente de IA

Pulsa el botón **✦**, abre la configuración y selecciona el proveedor. La clave API se guarda solo en `sessionStorage`: desaparece al cerrar la pestaña y no forma parte del repositorio, de las copias JSON ni de los datos permanentes de Nexo.

El chat puede analizar sociedades y relaciones, proponer nuevas sociedades, crear relaciones sugeridas y cambiar el estado de una relación. Toda escritura se presenta como una tarjeta de cambio y solo se aplica cuando el usuario pulsa **Confirmar cambio**.

OpenAI y Claude se pueden configurar directamente. La opción compatible espera un endpoint de Chat Completions autorizado por el usuario; una suscripción de Copilot por sí sola puede no proporcionar ese endpoint. Algunos proveedores pueden bloquear llamadas directas desde el navegador por CORS. En ese caso debe utilizarse un pequeño proxy privado o un endpoint compatible configurado para la app.

## Publicación en GitHub Pages

Sube el contenido del repositorio y activa **Settings → Pages → Deploy from a branch**. No incluyas copias de seguridad exportadas en el repositorio. HTTPS es necesario para la instalación PWA y el modo sin conexión.

## Modelo de confianza

Las reglas iniciales son deliberadamente conservadoras: CIF idéntico 100, domicilio 35, teléfono 25 y término distintivo 12. Estos valores priorizan la revisión, pero no sustituyen una comprobación registral. La evidencia añadida puede reforzar la puntuación: propiedad 70, administrador común 55, miembro de AIE 45, domicilio 25 e indicio operativo 15.

## Siguiente fase recomendada

Crear un conector de ingestión de documentos oficiales (BORME/Registro Mercantil/cuentas anuales), extraer personas, cargos, fechas y participaciones, y someter cada propuesta de relación a revisión humana. Para producción también hacen falta autenticación, permisos, copias de seguridad y un registro de auditoría.
