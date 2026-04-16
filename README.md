# Frontend — Warden IDP Remediation Service

## 1. Resumen ejecutivo

Este frontend forma parte de la solución **Warden IDP Remediation Service** y está diseñado para **simular, operar, inspeccionar y validar** el comportamiento del backend de remediación inteligente. Su propósito principal es ofrecer una interfaz clara para probar el ciclo completo de procesamiento de eventos operativos, desde la construcción del payload hasta la revisión de la decisión tomada, la ejecución automática o la gestión de aprobaciones humanas.

La aplicación permite a cualquier usuario, técnico o no técnico, entender el flujo funcional del sistema mediante una experiencia visual estructurada. A través del frontend es posible:

- seleccionar escenarios preconfigurados
- construir eventos sin editar JSON manualmente
- enviar eventos al backend
- visualizar el payload real enviado
- inspeccionar decisiones, restricciones y trazas
- revisar approvals pendientes
- aprobar o rechazar acciones
- descargar evidencia completa del detalle de un evento en formato JSON

La interfaz fue pensada no solo como herramienta operativa, sino también como **componente de demostración funcional**, útil para revisiones técnicas, validación de pruebas, sesiones de arquitectura, auditoría y entregables de evaluación.

---

## 2. Objetivo del frontend

El objetivo del frontend es servir como capa de interacción para demostrar y validar el comportamiento del backend Warden bajo distintos escenarios de operación, permitiendo observar de forma controlada cómo el sistema:

- recibe un evento
- valida su información
- usa o no un LLM
- incorpora historial por workload
- aplica restricciones de seguridad y gobernanza
- decide entre automatizar o escalar a humano
- registra trazas y resultados
- alimenta el feedback loop para decisiones futuras

En otras palabras, el frontend convierte el backend en un sistema **explorable, verificable y explicable**.

---

## 3. Arquitectura funcional del frontend

El frontend se conecta con el backend mediante una **API Base URL** configurable por el usuario. A partir de esta URL, consume endpoints REST que permiten recuperar escenarios, enviar eventos, consultar historial de eventos, revisar aprobaciones y obtener el detalle técnico de cada ejecución.

Desde el punto de vista funcional, la aplicación se organiza en los siguientes bloques:

- **Configuración de conexión**  
  Define la URL base del backend que será utilizada por todas las solicitudes.

- **Selección de escenario**  
  Permite elegir un escenario precargado para poblar automáticamente los datos del evento.

- **Modo de ejecución y contexto**  
  Ajusta cómo será procesado el evento según la cantidad de contexto histórico seleccionada.

- **Vista previa del payload**  
  Muestra el JSON exacto que será enviado.

- **Envío del evento**  
  Dispara el flujo de procesamiento en el backend.

- **Consulta de eventos por proyecto**  
  Organiza los resultados por `project_id`.

- **Detalle del evento**  
  Presenta la decisión, restricciones, approval, trazas y resultados.

- **Gestión de approvals**  
  Permite revisar y resolver aprobaciones pendientes.

- **Descarga de evidencia**  
  Exporta el detalle técnico del evento a JSON.

---

## 4. Ejecución del frontend

Este frontend está pensado para ejecutarse como parte del ecosistema completo del proyecto mediante **Docker Compose**.

### 4.1 Levantar todo el entorno

Desde la raíz del repositorio:

```bash
docker compose up --build