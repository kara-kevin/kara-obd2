# kara-obd2

PWA de escáner OBD2 (ELM327 BLE o modo demo) con envío en vivo opcional a Supabase.

## v8 — sondeo continuo

- Sondeo continuo **sin pausa** entre ciclos (`setTimeout(pollOnce, 0)` solo cede el hilo).
- PID clave en **cada ciclo**, en este orden: `0C` RPM, `11` acelerador, `0B` MAP, `14` O2 banco 1 sensor 1, `15` O2 banco 1 sensor 2, `06` ajuste corto banco 1, `07` ajuste largo banco 1, `05` refrigerante y `0D` velocidad.
- Además se lee 1 PID lento rotativo por ciclo, para no retrasar los clave.
- Al completar cada ciclo, `app.js` mide su duración y llama `LIVE.onCycle(pollMs)`: el envío en vivo sale en ese momento, con tope de **1 envío cada 0.5 s**. Los ciclos intermedios se descartan (el siguiente trae datos frescos); si la tabla no está disponible, los reintentos se espacian 15 s.
- La duración del ciclo viaja en el payload como `extra.poll_ms`.
- Caché del service worker: `kara-obd2-v8`.

## Pruebas

```sh
node --test tests/
```
