# Módulo `notification`

## Propósito y responsabilidad
Centro de notificaciones de OpenProject dentro de PocketProject: lista las notificaciones in-app del usuario (`/api/v3/notifications`), permite filtrarlas, marcarlas como leídas o no leídas y abrir el ticket al que se refieren. El contador de no leídas aparece como badge en la entrada **Notificaciones** de la barra lateral (grupo OpenProject).

## Estructura de archivos
- `notification.routes.ts`: `notificationRoutes`, cargado por `dashboard.routes.ts` en `/dashboard/notifications`.
- `pages/notification/notification.page.{ts,html}`: página de notificaciones.
- API (fuera del módulo, en `core/`): `core/services/openproject/notification-api.service.ts` (`NotificationApiService`) e interfaces `OpenprojectNotification` / `OpenprojectNotificationPage` en `core/interfaces/openproject.interface.ts`.
- Backend: `src-tauri/src/service/notification.rs`, `command/notification.rs`, `model/notification.rs`. Comandos `fetch_notifications`, `fetch_unread_notification_count`, `set_notification_read`, `mark_all_notifications_read`.

## Flujo de usuario
- Cabecera: título con el total sin leer, `p-selectbutton` **Sin leer / Todas** (por defecto sin leer), `p-select` de motivo (mencionado, asignado, responsable, observando, comentado, creado, procesado, priorizado, programado, alerta de fecha, compartido), **Marcar todas como leídas** y refrescar.
- Cada notificación muestra punto de no leída, avatar del autor (iniciales), `#id asunto` del ticket, motivo · autor · proyecto y la fecha relativa (`Intl.RelativeTimeFormat` en el idioma de la app; la fecha completa en el `title`).
- Clic (o `Enter`) en una notificación: la marca como leída y abre `/dashboard/tickets/:id?returnUrl=/dashboard/notifications…`, así **volver** regresa a la lista. El botón de sobre alterna leída / no leída sin abrir el ticket.
- Paginación en servidor (`p-paginator`, 20 / 50 / 100 por página; `offset` de OpenProject es el número de página). Una notificación marcada como leída se queda en la página actual (atenuada) hasta refrescar o cambiar de página, como en OpenProject.

## Estado reactivo y servicios
- `notifications` es un `resource()` cuyos parámetros son `unreadOnly`, `reason`, la página (`first` / `rows`) y el tamaño; cambiar un filtro vuelve a la primera página. `patchRead` actualiza el estado de lectura en la página cargada sin volver a pedirla.
- `NotificationApiService.unreadCount` (signal compartida) alimenta el badge de la barra lateral (`99+` como máximo). `DashboardPage` llama a `startUnreadPolling()` al iniciarse (cuenta inmediata y luego cada 60 s) y `stopUnreadPolling()` al destruirse. Marcar como leída/no leída o todas vuelve a contar.
- En escritorio cada llamada usa su comando Tauri; en web, `fetch` contra `/api/v3/notifications` con la misma forma de datos.
