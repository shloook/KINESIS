// Polyfills (toHex, toBase64, fromBase64, fromHex, Map/WeakMap getOrInsert/getOrInsertComputed, Math.sumPrecise)
// MUST execute in global worker scope before pdfjs-dist worker module evaluates.
import '../polyfills/uint8ToHex';
import 'pdfjs-dist/build/pdf.worker.min.mjs';
