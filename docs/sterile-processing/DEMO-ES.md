# Ruby Tiger — guía de demostración (Perú)

**Versión:** MVP integrado, 25 de diciembre de 2026.  
**Ámbito:** demostración local con datos ficticios. No usar para procesos clínicos reales ni conectar a equipos hospitalarios.

## 1. Preparación

En un entorno de desarrollo con Node.js 24 y las dependencias de Ruby instaladas:

1. Ejecutar `pnpm sterile:verify-demo` para verificar la compilación y las pruebas.
2. Ejecutar `pnpm sterile:preview` para iniciar la demostración local; abrir la dirección indicada por el proceso.
3. Seleccionar **Español** en **Idioma**.
4. Ingresar como **Operador demo**, **Revisor demo** o **Auditor demo**, según el objetivo de la presentación.

Usar una base de datos de demostración aislada y desechable. Los ejemplos pueden agregar registros ficticios; no se borra automáticamente información existente. No utilizar credenciales, identificadores de pacientes ni direcciones de equipos reales.

## 2. Recorrido de la central de esterilización

| Etapa | Mostrar al cliente |
| --- | --- |
| Registro | Instrumentos, tipos, bandejas y códigos de identificación. |
| Recepción y limpieza | Recepción de material usado, limpieza, registro de excepciones e inspección independiente. |
| Preparación | Ensamblaje, verificación del contenido, empaque y etiquetas. |
| Esterilización | Carga, ciclo y registro de evidencias ficticias. |
| Revisión | Revisor independiente; una carga sin autorización no puede distribuirse. |
| Almacenamiento y distribución | Ubicación, entrega y trazabilidad. |
| Retorno y retiro | Reprocesamiento, bloqueo ante incidentes y recuperación de material. |

Utilizar los ejemplos ficticios existentes desde las áreas de trabajo correspondientes. Los ensayos HTTP cubren esta cadena; el recorrido completo de presentación al cliente y la base de demostración hospitalaria integrada todavía requieren aceptación humana.

## 3. Integración de equipos (SEIH)

Como **Revisor demo**, preparar un ejemplo de equipo registrado desde la sección de equipos de procesamiento (ejemplo de incidente de equipo) si no hay un equipo ficticio disponible. Abrir **Integración de equipos (simulación)**.

1. Pulsar **Restaurar ejemplo ficticio**. Se cargará un perfil sintético de esterilizador a vapor con campos de ciclo, fecha/hora, temperatura, presión y fase.
2. Mostrar la URL de ejemplo terminada en `.invalid`, el esquema JSON y las correspondencias. No se contacta ninguna API ni se recopilan credenciales.
3. Pulsar **Validar muestra y correspondencia**. Resultado esperado: **6 registros validados. No se realizó ninguna solicitud de red.**
4. Elegir la velocidad y pulsar **Iniciar reproducción**. Observar las seis muestras, las gráficas, las fases y las mediciones. Resultado esperado: **Simulación finalizada. No se generó evidencia clínica.**
5. Pulsar **Guardar revisión de configuración** para guardar un perfil nuevo. Si el identificador ficticio ya existe, cargar su revisión guardada antes de crear otra, o utilizar un identificador único; las versiones anteriores permanecen inmutables.
6. Pulsar **Cargar equipos registrados**, seleccionar el equipo ficticio y **Asignar revisión guardada seleccionada**.
7. Pulsar **Comprobar conexión**. Resultado esperado: estado fallido, categoría **deshabilitada**, cero muestras de conexión real. La asignación no activa el equipo.
8. Cerrar sesión. Como **Auditor demo**, cargar los perfiles guardados; comprobar que las acciones de guardar, asignar y comprobar conexión no están disponibles. Como **Operador demo**, validar y reproducir datos ficticios sin facultad de administrar conexiones.

**Importante:** el identificador de perfil heredado `Example steam sterilizer`, los nombres técnicos de campos, el JSON y los códigos del proveedor se conservan para no modificar configuraciones existentes. Algunos detalles técnicos originales de OpenAPI pueden aparecer en inglés dentro del diagnóstico desplegable.

## 4. Cierre

Recalcar que la telemetría de ejemplo no constituye evidencia clínica, y que una conexión real requiere aprobación independiente, configuración segura e integración validada con el proveedor. Las pruebas de demostración no equivalen a certificación, instalación hospitalaria ni autorización de uso clínico.

Para ensayar los roles y SEIH automáticamente, ejecutar `pnpm sterile:rehearse-demo` con la variable de entorno `TIGER_REHEARSAL_LANGUAGE=es` después de preparar Playwright y Chromium en el entorno de desarrollo. Consultar [INTEGRATED-MVP.md](INTEGRATED-MVP.md) para los resultados de pruebas, decisiones y limitaciones.
