# Módulo: Setting (Configuración en modo completo)

El módulo `setting` muestra la configuración de **PocketProject** dentro del dashboard. No tiene secciones propias: usa el mismo panel que la ventana compacta (`SettingsPanelComponent` del módulo `setup`), así que ambos modos comparten exactamente las mismas pestañas, componentes y estado; solo cambia la disposición.

---

## 1. Ubicación y Estructura

- **Ruta del Módulo**: `src/app/modules/setting/`
- **Ruta de Navegación**: `/dashboard/settings` (con alias `/dashboard/setting` en `dashboard.routes.ts`)

```
src/app/modules/setting/
├── pages/
│   └── setting/setting.page.{ts,html,css}  # Título + <app-settings-panel layout="full" />, sincroniza ?tab=
└── setting.routes.ts                       # Enrutador del módulo con carga diferida
```

---

## 2. Panel compartido (`app-settings-panel`)

- **Ubicación**: `src/app/modules/setup/components/settings-panel/settings-panel.component.{ts,html}`.
- **Pestañas** (`SETTINGS_TABS`, `p-tabs` desplazable): Apariencia, Horario, Almuerzo, OpenProject, Actualizaciones y Servidor MCP & IA. Cada pestaña es el mismo componente de paso del setup (`appearance-step`, `schedule-step`, `lunch-step`, `openproject-step`, `update-section`, `mcp-section`).
- **Estado**: `SetupService` (borrador de toda la configuración). La página llama a `SetupService.init()` al entrar para cargar la configuración guardada.
- **Guardar**: un único botón guarda todas las pestañas.
  - `layout="compact"` (ventana compacta, `/setup?edit=true`): botón **Cerrar**; al guardar (`saveSettings()`) o cerrar, `WindowService.returnToCompact()` vuelve a `/compact` sin tocar el tamaño, la posición ni el maximizado de la ventana.
  - `layout="full"` (dashboard): sin botón Cerrar; `saveSettings()` guarda sin cambiar de ventana y muestra el toast `toast.settingsSaved`.
- **Cambio de URL o de token de OpenProject**: `StorageService.saveConfig()` lo detecta (sin contar la barra final ni `/api/v3`), borra el nombre de usuario y las búsquedas recientes de la cuenta anterior y, al terminar de guardar, `WindowService.reloadInterface()` recarga la interfaz. Así se descartan todas las cachés en memoria (tableros, proyectos, estados, versiones, imágenes, notificaciones). Las estadísticas del resumen guardadas en SQLite se ignoran si son de otra cuenta (ver `overview.md`). Las actividades y los favoritos pertenecen a una cuenta (`account_id` → `openproject_account`: servidor + usuario, no el token): al cambiar se ocultan los de la anterior, se pausan sus cronómetros y reaparecen al volver. Renovar el token de la misma cuenta no cambia nada. Si el servidor no responde al guardar, la cuenta se reconoce por el token y se une a la correcta en cuanto se conoce el usuario (`repository::account`). Los paquetes de trabajo y los enlaces de Bitbucket no se separan por cuenta. En modo navegador las actividades tampoco.
- **Notas de la versión**: el diálogo de actualización muestra como texto plano la nota que `scripts/release-notes.mjs` genera en el pipeline del tag (`.github/workflows/release.yml`) con los commits `feat`, `fix`, `perf` y los marcados con `!` desde el tag anterior. La misma nota es la de la Release de GitHub.
- **Responsive**: en compacto ocupa la ventana con contenido `max-w-4xl`; en completo se muestra como tarjeta con bordes dentro del dashboard, contenido `max-w-5xl` y la barra de pestañas con desplazamiento horizontal en anchos pequeños.

---

## 3. Pestaña en la URL y breadcrumb

- `?tab=` acepta `appearance`, `schedule`, `lunch`, `openproject`, `update` o `mcp` (`SETTINGS_TABS[].key`). Al entrar con `?tab=` se activa esa pestaña; al cambiar de pestaña la URL se actualiza (`replaceUrl`).
- El breadcrumb del dashboard muestra `Configuración > {pestaña}` usando las etiquetas `setup.step1`…`setup.step6`.
- El menú de cuenta del pie de la barra lateral abre **Horario** (`?tab=schedule`) y **Configuración** (`?tab=appearance`).
