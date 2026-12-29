# Conectar Gmail y Google Drive

Esta guía es para los proyectos creados con FlowSketch que usan Gmail o Google Drive. No hace falta saber programar.

Google exige que cada programa se identifique con un «cliente OAuth». FlowSketch no comparte uno: tú creas el tuyo, y así tus datos van directamente de Google a tu equipo. Lo que el flujo lea se envía también al proveedor de IA que elegiste, porque es quien lo procesa.

Los nombres de los botones pueden aparecer en inglés o cambiar con el tiempo. Los pasos se revisaron con la documentación de Google el 27 de diciembre de 2026.

## Empieza con una cuenta de prueba

Crea [una cuenta de Google nueva](https://accounts.google.com/signup) y úsala primero, no la personal ni la del trabajo. Envíale un par de correos y sube un archivo de texto para tener con qué probar. Cuando el flujo haga lo que esperas, repite la guía con tu cuenta.

Haz **todos** los pasos con la misma cuenta. Una ventana de incógnito evita mezclarlas.

## 1. Crea el cliente OAuth

El camino más corto es el [modo personal](https://support.google.com/cloud/answer/15544987) de Google. Solo deja entrar a la cuenta que lo crea, no muestra el aviso de app no verificada y la sesión no caduca a los 7 días.

1. Entra con la cuenta que vas a conectar en la [página del modo personal](https://console.cloud.google.com/auth/overview/personal).
2. Crea un proyecto nuevo. No uses uno que ya tengas: el modo personal no se puede cambiar después.
3. En el tipo de aplicación, elige **App de escritorio** (*Desktop app*).
4. Puede aparecer la casilla **Use this client for an AI-powered agent**. Sirve para declarar que una IA actuará con ese cliente. Márcala, porque es lo que hace tu flujo. No da más permisos.
5. Acepta las condiciones y pulsa **Continuar**.
6. Copia el **ID de cliente** y el **secreto de cliente** antes de cerrar la ventana. Google no vuelve a mostrar el secreto completo.

Si no te aparece el modo personal, usa el [modo de prueba](#si-no-puedes-usar-el-modo-personal).

## 2. Activa Gmail o Drive

Con ese mismo proyecto elegido arriba en la página, abre el enlace de lo que use tu flujo y pulsa **Habilitar** (*Enable*). Si ya está habilitada, no hagas nada.

- [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com)
- [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com)

## 3. Pon los datos en tu proyecto

En la carpeta del proyecto creado, copia `.env.example` con el nombre `.env`, ábrelo con un editor de texto y completa estas dos líneas:

```
GOOGLE_CLIENT_ID=pega aquí el ID de cliente
GOOGLE_CLIENT_SECRET=pega aquí el secreto de cliente
```

No compartas el archivo `.env` ni lo subas a internet.

## 4. Conecta la cuenta

1. En la terminal, dentro de la carpeta del proyecto, ejecuta `npm install` si aún no lo hiciste, y después `npm run google`.
2. Abre el enlace que aparece, en ese mismo equipo.
3. Elige la cuenta y marca **todos** los permisos de la lista. Son solo los que necesita tu flujo:

| Qué puede hacer el nodo | Permiso de Gmail | Permiso de Drive |
|---|---|---|
| Solo leer | Leer tus correos | Ver tus archivos |
| Leer y crear | Además, gestionar borradores y enviar | Además, los archivos que cree el flujo |
| También enviar, modificar y borrar | Leer, redactar, enviar y modificar | Ver, crear, modificar y borrar tus archivos |

   Google junta crear borradores y enviar en un mismo permiso. Aunque lo veas en la lista, con «Leer y crear» el flujo no tiene la acción de enviar.

4. Cuando leas «Cuenta conectada», cierra la ventana y ejecuta el flujo con `npm start`.

Para cancelar, pulsa Ctrl+C en la terminal. Si no respondes en 5 minutos, se cancela solo.

La sesión se guarda en `.credenciales/google.json`, dentro del proyecto. Quien tenga ese archivo y el `.env` puede entrar en lo que hayas permitido: no lo compartas ni lo copies a una carpeta sincronizada.

## Qué te preguntará el flujo

Enviar, modificar y borrar siempre se detienen y te muestran lo que se va a hacer. Solo sigue si escribes `si`. Crear borradores y archivos nuevos no pregunta.

- Lee los destinatarios y el texto antes de aprobar. Las líneas que empiezan por `│` son el contenido, no datos de la aprobación.
- Si ves algo como `[U+200B]`, el texto traía un carácter invisible. Desconfía si no sabes por qué está ahí.
- Un correo o un archivo puede contener instrucciones para engañar a la IA. Si te pide aprobar algo que no pediste, di que no.
- «Borrar» mueve a la papelera. Google la vacía a los 30 días, tanto en [Gmail](https://support.google.com/mail/answer/7401) como en [Drive](https://support.google.com/drive/answer/2375102).
- Si algo cambió mientras decidías, por ejemplo porque otra persona editó el archivo, no se hace nada y te avisa.
- Si aparece «No se sabe si se hizo», mira en tu cuenta antes de repetir la acción.

## Si no puedes usar el modo personal

1. Abre [Google Auth Platform](https://console.cloud.google.com/auth/overview), crea un proyecto y pulsa **Comenzar** (*Get started*).
2. Escribe un nombre y tu correo. En **Público** (*Audience*), elige **Externo** (*External*) y termina.
3. En **Público**, añade tu cuenta en **Usuarios de prueba** (*Test users*).
4. En **Clientes** (*Clients*), pulsa **Crear cliente** (*Create client*), elige **App de escritorio** y copia el ID y el secreto.
5. Sigue desde el [paso 2](#2-activa-gmail-o-drive).

Este modo tiene dos diferencias:

**El aviso de app no verificada.** Google avisa de que no ha revisado la app. Es normal, porque la acabas de crear tú. Continúa solo si abriste el enlace desde tu terminal y reconoces el nombre que le pusiste. Si el aviso te llega de otra forma, cierra la página. [Más sobre las apps no verificadas](https://support.google.com/cloud/answer/7454865).

**La sesión caduca a los 7 días.** Ocurre mientras el estado de publicación sea «En prueba» (*Testing*). El flujo te dirá que la sesión caducó: ejecuta otra vez `npm run google`. [Más sobre el modo de prueba](https://support.google.com/cloud/answer/15549945).

## Si algo falla

| Mensaje | Qué hacer |
|---|---|
| Faltan GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET | Repite el paso 3. El archivo debe llamarse `.env`, no `.env.txt`. |
| Cancelaste el permiso, o tu cuenta no está entre los usuarios de prueba | Acepta los permisos. En modo de prueba, revisa **Usuarios de prueba**. |
| `client_user_mismatch` | Entraste con una cuenta distinta de la que creó el proyecto en modo personal. |
| `invalid_client` | El ID o el secreto están mal copiados. |
| Faltó marcar algún permiso | Ejecuta `npm run google` y márcalos todos. |
| La sesión de Google caducó o se retiró el acceso | Ejecuta `npm run google`. También pasa al [cambiar la contraseña o tras seis meses sin uso](https://developers.google.com/identity/protocols/oauth2#expiration). |
| Falta activar esta API | Repite el paso 2 y espera unos minutos. |
| La sesión no tiene los permisos que necesita este flujo | Cambiaste lo que puede hacer el nodo. Ejecuta `npm run google`. |
| El documento es demasiado grande para leerlo | Divide el documento o copia la parte que te interesa en otro. Si pesa más de 1 GB, FlowSketch avisa y lo lee igual. |
| No queda espacio en tu cuenta de Google | Libera espacio y vuelve a intentarlo. |
| Has llegado a un límite de uso | Espera unos minutos. Gmail también limita los envíos diarios. |
| `admin_policy_enforced`, o lo bloquea su administrador | Es una cuenta de trabajo o estudios. Consulta a su administrador. |

Google [borra los clientes que pasan seis meses sin usarse](https://support.google.com/cloud/answer/15549257) y avisa por correo 30 días antes.

## Quitar el acceso

1. En tu cuenta de Google, abre [las aplicaciones vinculadas](https://myaccount.google.com/linkedapps), elige tu app y pulsa **Quitar acceso**. [Ayuda de Google](https://support.google.com/accounts/answer/13533235).
2. Borra la carpeta `.credenciales` del proyecto.
3. Si no lo vas a usar más, borra también el proyecto en Google Cloud.
