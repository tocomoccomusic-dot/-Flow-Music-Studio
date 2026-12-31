// En una planilla nueva: Extensiones > Apps Script. Pegá esto.
// Implementar > Nueva implementación > Aplicación web
// Ejecutar como: Yo. Quién tiene acceso: Cualquier usuario.
const CUPO = 100; // cantidad de anotaciones (cada una son 2 personas)

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const p = e.parameter;
    if (p.web) return res({ ok: false, error: "No se pudo anotar." });
    if (!/^\d{7,9}$/.test(p.dni) || !p.nombre || !p.apellido || !p.acompanante)
      return res({ ok: false, error: "Revisá los datos." });
    const h = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
    if (h.getLastRow() === 0) h.appendRow(["Fecha", "Nombre", "Apellido", "DNI", "Acompañante", "Ingresó"]);
    const filas = h.getDataRange().getValues().slice(1);
    if (filas.some(f => String(f[3]) === p.dni)) return res({ ok: false, error: "Ese DNI ya está anotado." });
    if (filas.length >= CUPO) return res({ ok: false, error: "Se agotó el cupo Free x2." });
    // evita que un texto se ejecute como fórmula
    const limpio = t => String(t).slice(0, 100).replace(/^[=+\-@]/, "'$&");
    h.appendRow([new Date(), limpio(p.nombre), limpio(p.apellido), p.dni, limpio(p.acompanante), ""]);
    SpreadsheetApp.flush();
    return res({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

function res(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
