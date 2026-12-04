# Recursos OCR locales
- Tesseract.js 6.0.1 (Apache-2.0), procedente del paquete npm tesseract.js.
- Tesseract.js-core (versión fijada en package-lock.json), Apache-2.0. Se distribuyen el motor LSTM genérico y su WASM, no los motores alternativos/SIMD.
- Idiomas spa/cat: https://tessdata.projectnaptha.com/4.0.0/ (datos Tesseract distribuidos bajo Apache-2.0; consultar https://github.com/tesseract-ocr/tessdata).
- PDF.js 4.10.38 (Apache-2.0), del paquete npm pdfjs-dist. Se conservan las licencias de fuentes en standard_fonts.

Estos archivos se sirven desde el mismo sitio que la app; no se utiliza el CDN de Tesseract en ejecución. Publicar la carpeta completa. No contiene albaranes de usuarios.
