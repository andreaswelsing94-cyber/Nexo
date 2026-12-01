# Nexo

Aplicación local-first para descubrir, registrar y explicar relaciones entre empresas. Se publica como PWA estática en GitHub Pages y puede instalarse en ordenador o móvil.

## Funciones

- Inicio vacío con onboarding para importar Excel o crear la primera empresa.
- Importación masiva del formato acordado: Código, Nombre, Domicilio, Población, Provincia, País, CIF, Teléfono, Teléfono 2, Tel. móvil, Fax y Nombre Comercial.
- Nombre fiscal, identificación y domicilio obligatorios.
- CIF/DNI/VAT/pasaporte único, con decisión explícita ante duplicados.
- Persistencia local en IndexedDB, preparada para conjuntos mayores que el límite habitual de `localStorage`.
- Relaciones automáticas por domicilio exacto, domicilio aproximado y teléfono.
- Comparación normalizada de abreviaturas, acentos, orden, rangos, planta, bloque, torre y puerta.
- Relaciones manuales sin dirección, con varios motivos, autor, comentarios, enlaces y hasta 33 puntos por motivo.
- Puntuación acumulada sin límite; la representación visual se satura en 100.
- Confirmación, descarte, edición y eliminación de relaciones.
- Diagrama por componentes conectados y grupos manuales.
- Selección múltiple con comparación en el panel derecho.
- Nodos arrastrables, posiciones persistentes y restauración del diseño inicial.
- Exportación/restauración de una copia JSON completa.
- Asistente opcional compatible con OpenAI, Claude, Gemini, Ollama y endpoints tipo OpenAI.
- Funcionamiento sin conexión después de la primera carga.

## Uso local

No requiere compilación ni dependencias. Sirve esta carpeta con un servidor HTTP:

```bash
python3 -m http.server 8000
```

Abre `http://localhost:8000`. Los datos permanecen en el navegador de cada usuario; no existe servidor ni base compartida.

## Publicación

El workflow `.github/workflows/pages.yml` despliega automáticamente `main` en GitHub Pages.

## Privacidad y límites

Nexo no envía datos a un backend propio. Solo se transmiten al proveedor de IA cuando el usuario configura una conexión y envía un mensaje. Para 20.000 empresas la importación y la persistencia están optimizadas, pero un diagrama con miles de nodos se presenta sin todas las etiquetas para mantener la interfaz utilizable.
