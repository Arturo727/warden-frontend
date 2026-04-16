# Frontend fondo blanco

Cambios:
- Fondo blanco en toda la UI.
- En `Eventos por project_id` solo se listan tabs que sí tienen eventos.
- Se agregó botón para descargar el detalle actual como JSON.
- El detalle incluye:
  - `api_base_url`
  - `payload_sent`
  - toda la traza visible
- Se aplicó truncate visual para textos largos y evitar desbordes.


## Validación final

Para la entrega final, los tests automatizados viven en `../backend/tests` y cubren los flujos principales del ejercicio usando los 7 escenarios preconfigurados.

### Levantar frontend

```bash
npm install
npm run dev
```

### Ejecutar validación completa del backend

En otra terminal, desde `../backend`:

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
pytest -q
```
