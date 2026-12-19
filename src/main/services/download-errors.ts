/**
 * Anfang jeder Fehlermeldung von downloadFile, die von der Verbindung selbst
 * kommt (nicht vom Server, nicht vom Schreiben der Datei). Eigenes Modul, weil
 * viele Tests DownloadService mocken — classifyDownloadError braucht den Wert
 * trotzdem.
 */
export const CONNECTION_ERROR_PREFIX = 'Verbindung fehlgeschlagen: '
