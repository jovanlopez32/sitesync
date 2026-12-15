# sitesync — guía rápida

Cuatro comandos, y **todos llevan el nombre del sitio**: (más `sitesync platform`, que se corre una vez al instalar)

```powershell
sitesync init fedtraining3      # bajarlo
sitesync dev fedtraining3       # trabajarlo en vivo (abre Chrome)
sitesync upload fedtraining3    # subir lo que cambiaste
sitesync pull fedtraining3      # ver si el servidor tiene cambios
```

No hay sitio "activo" ni nada que se quede guardado entre comandos: cada uno actúa sobre el sitio que le nombras, y lo primero que imprime es cuál es.

```
Site: stage/fedtraining3   (stage (testing))
```

## 0. Instalar (una sola vez)

Hace falta **Node.js 22.18 o más nuevo**:

```powershell
node -v
```

Ya con eso, parado dentro de la carpeta del proyecto:

```powershell
npm install
```

La herramienta está escrita en TypeScript y corre **sin compilar**: Node le quita
los tipos solo, así que tanto el comando `sitesync` como `npm run dev`,
`npm run pull` y los demás ejecutan `src/*.ts` directo. Lo que acabas de editar
es lo que corre en el comando siguiente, sin paso intermedio y sin nada que
refrescar después.

`npm run build` no hace falta para nada del día a día: compila `dist/`, que solo
serviría si esto se publicara algún día en un registro.

```powershell
copy .env.example .env
```

Abre el `.env` y pon tu contraseña en `SITESYNC_PASSWORD`; el usuario y los hosts ya vienen puestos. Ese archivo no se sube a git.

Y por último, el enlace que hace que exista el comando corto:

```powershell
npm link
```

Eso escribe un `sitesync.cmd` en la carpeta global de npm (`%APPDATA%\npm`), que **el instalador de Node ya deja en el PATH**. Por eso no hay que crear ni editar ninguna variable de entorno a mano: con `npm link` alcanza.

Para comprobarlo, sal de la carpeta del proyecto y corre:

```powershell
cd C:\; sitesync status
```

Si imprime los sitios y los dos entornos, listo: **`sitesync` funciona desde cualquier carpeta**.

### Si dice que no reconoce el comando

Entonces esa carpeta global sí quedó fuera del PATH. Mira cuál es:

```powershell
npm prefix -g
```

Y si aparece en el PATH:

```powershell
$env:Path -split ';' | Select-String npm
```

Si no sale nada, agrégala. Esto es solo para tu usuario, no pide permisos de administrador:

```powershell
[Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path','User') + ';' + (npm prefix -g), 'User')
```

Cierra PowerShell y ábrelo de nuevo para que tome el cambio.

### La forma larga, sin instalar nada

`node src/cli.ts <comando>` hace exactamente lo mismo y funciona aunque nadie haya corrido `npm link`, pero hay que estar parado en la carpeta del proyecto:

```powershell
cd "C:\Users\jorge.linan\OneDrive - LeadVenture\Documents\sitesync\sitesync"; node src/cli.ts status
```

### Para quitar el enlace

```powershell
npm unlink -g sitesync
```

### El LESS de la plataforma

Los estilos del sitio salen de `less/custom.less`, y ese archivo importa el core de la plataforma, que **no** está en la carpeta del sitio: vive una sola vez en el servidor. Hay que bajarlo una vez:

```powershell
sitesync platform
```

Son 272 archivos (2.1 MB) y quedan en `sites\_platform\less\`, fuera de cualquier sitio, así que nunca entran en un `upload`. Si vuelves a correrlo, solo baja lo que cambió:

```
Platform LESS: live/src/less -> ...\sites\_platform\less
Up to date (272 file(s)).
```

Sin esto, `dev` no puede compilar y te lo dice al arrancar.

## 1. Bajar un sitio

```powershell
sitesync init fedtraining3
```

El nombre es el de la carpeta en el servidor. Queda en `sites\stage\fedtraining3\`.

Si el sitio **ya está bajado**, `init` no hace nada y te manda al comando correcto, para que una descarga nunca se lleve por delante tu trabajo:

```
Error: fedtraining3 is already downloaded in ...\sites\stage\fedtraining3
  To check it against the server:  sitesync pull fedtraining3
  To download it again from zero:  sitesync init fedtraining3 --force
```

## 2. Trabajar en vivo

```powershell
sitesync dev fedtraining3
```

Levanta `http://127.0.0.1:3000` y **abre Chrome solo**. Guardas un archivo y el
cambio aparece en la página **sin recargarla**: el markup se parchea en sitio, el
CSS se cambia sin tocar el resto, y una imagen se sustituye sola. Medido en el
navegador: **de 24 a 33 ms** desde que guardas hasta que lo ves. No pierdes el
scroll ni lo que tengas abierto. `Ctrl+C` para salir.

Puedes tener dos sitios abiertos a la vez: el segundo `dev` ve el 3000 ocupado y se pasa al 3001.

**`dev` no sube nada, nunca.** Hacia el servidor es de solo lectura: el FTP lo usan `init`, `pull` y `upload`, y `dev` ni siquiera importa ese módulo, así que no puede abrir una conexión. Lo único que sale a la red son peticiones GET al sitio publicado. Para que tus cambios lleguen al servidor hay que correr `upload` a mano.

| Opción | Para qué |
|---|---|
| `-p 3005` | Usar otro puerto |
| `--no-open` | No abrir el navegador |

### Los estilos

El navegador no pide tu LESS: pide `/styles/styles.css`, que es el **compilado**. Por eso guardar un `.less` no se veía en pantalla. Ahora `dev` compila `less/custom.less` al arrancar y otra vez cada vez que guardas cualquier `.less`, y recarga solo las hojas de estilo:

```
LESS compiled: less/custom.less -> 758185 bytes, 125 import(s), 974 ms
[change] less/themes/fedtraining4/main.less
[less] compiled in 1598 ms (758184 bytes)
```

No se recarga la página: el scroll y lo que tengas abierto se quedan donde están. La hoja nueva se mete al lado de la vieja y la vieja se quita cuando la nueva ya cargó, así que no hay parpadeo sin estilos.

### Y el HTML tampoco recarga

Guardar un `.asp` o un `.inc` tampoco recarga la página. El servidor vuelve a
armar la página y el navegador **cambia solo el trozo que tocaste**.

Para saber qué cambiaste, compara el HTML que armó *antes* de guardar contra el
que arma *después*. No compara contra la página viva, y eso es a propósito: en
estos sitios DS-Carousel clona slides, multislider añade clases y `stdlib.js`
mete divs al principio del `<body>`, así que la página viva ya trae unos 50
nodos que el servidor nunca mandó. Comparar contra ella haría que cada guardado
destrozara los carruseles.

Antes de cambiar nada comprueba que ese trozo de la página viva siga **idéntico**
a lo que mandó el servidor. Si no lo está, ahí metió mano un plugin y entonces sí
recarga, en vez de romperlo; en la consola dice qué elemento fue. Probado en el
sitio real: al cambiar `<h3>Featured Vehicles</h3>`, que vive dentro del bloque
donde jQuery inyecta los precios, cambió el titular en 20 ms y **los 12 precios
que había inyectado jQuery siguieron ahí**.

Y si al final hay que recargar (un `.js`, o un cambio que trae un `<script>`,
que por innerHTML no se ejecutaría), al menos **no pierdes el scroll**: se guarda
antes de recargar y se vuelve a poner al cargar.

**No es instantáneo como Astro, y tiene razón de ser.** Astro recompila el archivito que tocaste; aquí `custom.less` arrastra los 2 MB del core de la plataforma (125 imports) y hay que rearmar los 760 KB de CSS completos. Medido en esta máquina: **el aviso sale a los 0.4 s del guardado y el estilo nuevo está en pantalla a los 2–3.5 s.** Por eso aparece una pastilla abajo a la derecha:

- gris, `compiling styles...`, apenas guardas;
- verde, `styles updated`, cuando el CSS ya está aplicado, y se desvanece sola.

Si alguna vez tarda mucho más, casi siempre es que hay dos `dev` compilando a la vez o la máquina está ocupada.

Si el LESS tiene un error no se cae nada. Se queda el CSS anterior y el error sale en una barra abajo del navegador, con archivo y línea:

```
[less] less\themes\fedtraining4\main.less:31: variable @no-existe is undefined
```

Lo arreglas, guardas, y la barra se va sola.

**El compilado NO toca `styles/styles.css` ni se sube.** Se escribe en `.sitesync-preview.css`, un archivo interno, y `dev` lo sirve cuando la página pide `/styles/styles.css`. El `styles.css` que bajaste del servidor se queda intacto.

Y es a propósito: **la plataforma reconstruye ese CSS sola en el servidor**. Se midió en fedtraining4: tu `main.less` llegó a las 17:47 GMT y el `styles.css` del servidor apareció reconstruido a las 17:51 GMT, cuatro minutos después, con el formato de ellos (889 KB, con BOM) y no con el nuestro (760 KB minificado). Si subiéramos el nuestro, su build lo reemplazaría igual. Tú subes `.less`; el CSS lo arma el servidor.

Lo que sí hace `upload` es **compilar para revisar** cuando mandas algún `.less`. Si no compila, no sube nada, para que no te enteres del error hasta ver el sitio roto:

```
LESS failed, nothing was uploaded: less\themes\fedtraining4\main.less:31: variable @no-existe is undefined
```

**Los `#include` sí se resuelven.** En estos sitios el `<head>` no está en `index.asp` sino en `includes/stdHeaderStart.inc`, y ahí va el `<link>` del CSS. El servidor local arma la página siguiendo esos includes, así que los estilos cargan y la maqueta se ve como en el servidor. En la consola te dice cuántos armó:

```
[page] index.asp  9 include(s) resolved, 11 not downloaded
        not downloaded with the site: /src/includes/layout/globalHeadStart.inc
```

Los que faltan son los `/src/...`: viven en la raíz del servidor, no dentro de la carpeta del sitio, y no se bajan con ella. Son librerías de datos, así que la página se arma igual.

**Lo que no hay es ASP**, así que lo que no está en tu carpeta se le pide al sitio publicado. El código `<% %>` no se ejecuta (se quita antes de mandar la página, para que no salga impreso ni rompa un `src="<%=...%>"`), pero todo lo demás sí llega:

```
Anything not here is fetched from https://fedtraining1.clients.dealerspike.net
[proxy] /src/js/stdlib.js -> 200 (40932 bytes)
[proxy] /src/util/xxFeaturedSurveys.asp?amount=4 -> 200 (1024 bytes)
```

Lo que está en tu carpeta **siempre** se sirve de local: tus cambios mandan. Lo que no está (el `/src` de la plataforma, las imágenes del CDN, los endpoints `*-json.asp`) se trae del sitio real. Por eso ya funcionan jQuery, `DSP`, los testimonios y el calendario, con los mismos datos que el servidor.

| Opción | Para qué |
|---|---|
| `--no-proxy` | No pedirle nada al sitio publicado |
| `--upstream <url>` | Pedírselo a otro sitio |
| `--endpoints <url>` | Cambiar de dónde salen los datos de backend |

### Los bloques que son puro backend

Hay llamadas que solo el servidor puede responder porque leen la base de datos. Esas se mandan a los endpoints de **fedtraining1**, que sirven de referencia para cualquier sitio:

```
Backend-only blocks come from https://fedtraining1.clients.dealerspike.net
[page] index.asp  9 include(s) resolved, 11 not downloaded, 2 snippet(s) from the endpoints, 10 featured unit(s)
```

| En la página | Se resuelve con |
|---|---|
| `<%=txtRetriever("landing","Content1")%>` | `snippet-html.asp?page=landing&key=Content1` |
| `<%Response.Write(RenderFeatured(oPromos,"invFeaturedElement"))%>` | `inventory-json.asp` |
| `<%=GetSlideShowResponsive("Promo-SlideShow")%>` | `slideshow-html.asp?name=Promo-SlideShow` |

El del inventario no solo trae los datos: arma el mismo markup que genera el servidor —el carrusel `#invFeaturedElement`, los slides de 4, las `li.featuredVehicle` con sus clases— para que el CSS del sitio lo tome sin tocar nada. Medido contra fedtraining4 real, la tarjeta mide **413×408 px en los dos**.

También se inyectan los `div` vacíos con que la plataforma mide el viewport (`.dvSIZECONTROL` y `.device-xs`...`.device-xl`). Vienen de los includes globales que no se bajan, y sin ellos el carrusel arma slides de una tarjeta en vez de cuatro. Eso solo se agrega a la respuesta del preview: **tu carpeta no se toca**.

**Los datos son de fedtraining1**, no del sitio que estás viendo: es inventario de referencia para ver la maqueta. Si el sitio tiene sus propios endpoints subidos, lo apuntas a sí mismo:

```powershell
sitesync dev fedtraining4 --endpoints https://fedtraining4.clients.dealerspike.net
```

Las imágenes de esos fragmentos vienen con rutas relativas (`/images/slideshow/...`). Si los datos salen del **mismo** sitio que estás viendo, se dejan tal cual y manda tu copia local. Si vienen de otro, se apuntan a donde sí existen, porque en tu carpeta no están.

**Lo que sigue faltando** es el título de la página, que sale de la base de datos, y los textos sueltos que la plataforma arma con otras funciones de `/src`.

## 3. Subir los cambios

`upload` manda **solo los archivos que editaste tú**: los que cambiaron desde la última vez que sincronizaste, incluidos los que creaste de nuevo (y las carpetas que haga falta crear en el servidor). Nada generado: el CSS compilado no va, porque lo arma la plataforma.

```powershell
sitesync upload fedtraining3
```

Sube **solo** lo que cambió desde la última sincronización, comparando hashes. Si no cambiaste nada, dice `Nothing to upload.`

Subir a **live** siempre pide confirmación, y ahí el default es `N`:

```
This uploads to PRODUCTION. Continue? (y/N)
```

## 4. Ver si el servidor tiene cambios

```powershell
sitesync pull fedtraining3
```

Compara tu copia contra el servidor y, si alguien movió algo allá, lo lista y pregunta:

```
The server has changes:
  1 new file(s):
   - nuevo.js
  2 outdated file(s):
   - index.asp
   - styles/styles.css

Do you want to update them? (Y/n)
```

Enter o `Y` baja **solo** esos archivos. `N` deja lo local intacto. Si no hay nada, dice `Up to date with the server`.

Si editaste algo en local y el servidor también lo cambió, avisa antes de pisarlo:

```
  ⚠ 1 of those are files you edited locally and have not uploaded.
    Updating will overwrite your local changes in:
   - index.asp
```

| Opción | Para qué |
|---|---|
| `-n` | Solo informa, no baja nada |
| `-y` | Responde `Y` solo, sin preguntar |

## 5. Ver qué tienes bajado

```powershell
sitesync status
```

```
Sites downloaded in ...\sites
  live   (none)
  stage  fedtraining1, fedtraining2, fedtraining3
  _platform  270 shared .less file(s), used to compile custom.less
```

Y `sitesync status fedtraining3` te dice de qué entorno es y en qué carpeta local está. La línea `_platform` es el LESS compartido: si dice `not downloaded`, corre `sitesync platform`.

## stage y live

El entorno **no se repite en cada comando**: sale de dónde está ya el sitio. Lo que bajaste de stage vive en `sites\stage\<sitio>` y lo de live en `sites\live\<sitio>`, así que nunca se pisan aunque la carpeta se llame igual.

- Sitio nuevo, sin bajar → **stage** (se cambia con `SITESYNC_DEFAULT_ENV` en el `.env`).
- Sitio ya bajado → el entorno de donde lo bajaste.
- Bajado en los dos → el comando se detiene y pide `--stage` o `--live`.

Para traer uno desde producción:

```powershell
sitesync init fedtraining3 --live
```

De ahí en adelante `sitesync dev fedtraining3` ya sabe que ese es de live, sin repetir la bandera.

## Si algo falla

| Mensaje | Qué pasa |
|---|---|
| `sitesync : The term 'sitesync' is not recognized` | Estás en otra máquina, o se perdió el enlace. Mira la sección 0 |
| `error: missing required argument 'site'` | Falta el nombre del sitio: `sitesync dev fedtraining3` |
| `fedtraining3 is already downloaded in ...` | Para actualizarlo usa `pull`, no `init` |
| `fedtraining3 is not downloaded yet` | Primero `sitesync init fedtraining3` |
| `Remote folder /stage/x does not exist` | El nombre está mal, o es el entorno equivocado (`live` cuelga de `/WebSites`, `stage` de `/stage`) |
| `is downloaded from both environments` | Lo tienes de stage y de live: agrega `--stage` o `--live` |
| `unable to get local issuer certificate` | El Node de esa terminal no lee el almacén de Windows. Ya viene resuelto con `ca/ari-ca.pem`; si reaparece, mira la sección de TLS del README |
| `550 This file is banned on server!` | El servidor no deja bajar ese archivo (`web.config`). No es un error: se salta y sigue con el resto |
| `Missing in ...\.env: STAGE_PASSWORD` | Falta la contraseña en el `.env` |

## Dónde queda cada cosa

```
sitesync/
├── .env                  tus credenciales (NO se sube a git)
├── ca/ari-ca.pem         la CA interna, para que TLS no falle
├── sites/
│   ├── stage/<sitio>/    copia local de stage
│   ├── live/<sitio>/     copia local de live
│   └── _platform/less/   el LESS compartido de la plataforma (sitesync platform)
└── src/                  el código
```

Dentro de cada sitio hay dos archivos de control que no se tocan a mano: `.sitesync-manifest.json` (qué había la última vez que sincronizaste, para saber qué subir) y `.sitesync-remote.json` (qué hay en el servidor, para saber qué bajar). Con `dev` aparece un tercero, `.sitesync-preview.css`, que es el LESS compilado para el navegador; tampoco se toca ni se sube.
