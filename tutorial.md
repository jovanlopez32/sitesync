# sitesync — guía rápida

Tres comandos: `init` baja un sitio, `dev` lo sirve en local con recarga automática, `upload` sube solo lo que cambiaste.

## 0. Instalar (una sola vez)

Hace falta **Node.js 18 o más nuevo**:

```powershell
node -v
```

Ya con eso, parado dentro de la carpeta del proyecto:

```powershell
npm install
```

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

Si imprime los dos entornos, listo: **`sitesync` funciona desde cualquier carpeta**.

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

`node src/cli.js ...` hace exactamente lo mismo y funciona aunque nadie haya corrido `npm link`, pero hay que estar parado en la carpeta del proyecto:

```powershell
cd "C:\Users\jorge.linan\OneDrive - LeadVenture\Documents\sitesync\sitesync"; node src/cli.js status
```

Esa es la que imprime la herramienta en sus mensajes, porque funciona siempre. En esta guía uso la corta.

### Para quitar el enlace

```powershell
npm unlink -g sitesync
```

## 1. Bajar un sitio

```powershell
sitesync init stage fedtraining3
```

`stage` o `live`, y luego el nombre de la carpeta en el servidor. Queda en `sites\stage\fedtraining3\` y pasa a ser el **sitio activo**.

Si la carpeta ya está, no sobrescribe a ciegas: compara contra el servidor y pregunta.

```
Folder fedtraining3 already exists locally, but the server has changes:
  1 new file(s):
   - nuevo.js
  2 outdated file(s):
   - index.asp
   - styles/styles.css

Do you want to update them? (Y/n)
```

Enter o `Y` baja **solo** esos archivos. `N` deja lo local intacto. Si no hay nada nuevo, dice `is already here and up to date` y no toca nada.

Si editaste algo en local y el servidor también lo cambió, avisa antes de pisarlo:

```
  ⚠ 1 of those are files you edited locally and have not uploaded.
    Updating will overwrite your local changes in:
   - index.asp
```

| Opción | Para qué |
|---|---|
| `-y` | Responde `Y` solo, sin preguntar (para scripts) |
| `-f` | Rebaja todo desde cero, sin preguntar |

## Cuál sitio usan `dev` y `upload`

`init` anota el último sitio que bajaste en `state.json`, en la raíz del proyecto:

```json
{
  "activeSite": "fedtraining3",
  "activeEnv": "stage"
}
```

Eso es el **sitio activo**, y es lo que usan `dev` y `upload` cuando los corres sin argumentos. Si tienes bajados `fedtraining1`, `2` y `3`, `sitesync dev` a secas abre **el que bajaste al último**, no el 1 ni el 2. Para ver cuál es antes de arrancar:

```powershell
sitesync status
```

La primera línea dice `Active site: stage/fedtraining3`.

Para trabajar en otro hay dos caminos, y la diferencia importa:

```powershell
sitesync dev fedtraining1
```

Le pasas la carpeta y la usa **solo en esa corrida**. El sitio activo sigue siendo el 3, así que el siguiente `sitesync upload` sin argumentos sube el 3. Sirve para una revisada rápida.

```powershell
sitesync init stage fedtraining1
```

Esto sí **cambia el sitio activo** al 1, y de ahí en adelante `dev` y `upload` ya apuntan ahí. Como la carpeta ya está bajada no vuelve a descargar todo: compara contra el servidor y, si no hay cambios, dice `is already here and up to date`. Esta es la forma de cambiarte de sitio de verdad.

El entorno funciona igual, y las copias nunca se pisan: lo de stage vive en `sites\stage\<sitio>` y lo de live en `sites\live\<sitio>`, aunque la carpeta se llame igual en los dos.

## 2. Trabajar en vivo

```powershell
sitesync dev
```

Abre `http://localhost:3000`. Guardas un archivo y el navegador se recarga; si es `.css`, recarga solo el estilo y no pierdes el scroll. `Ctrl+C` para salir.

**Esto no ejecuta ASP.** Los sitios de ARI son Classic ASP, así que `index.asp` llega al navegador tal cual, con los `<!--#include-->` sin resolver, y se ve casi vacío. Sirve para CSS, LESS, JS e imágenes; para ver la página armada, hay que verla en el servidor.

## 3. Subir los cambios

```powershell
sitesync upload
```

Sube **solo** lo que cambió desde la última sincronización, comparando hashes. Si no cambiaste nada, dice `Nothing to upload.`

Subir a **live** siempre pide confirmación, y ahí el default es `N`:

```
This uploads to PRODUCTION. Continue? (y/N)
```

## 4. Ver cómo está todo

```powershell
sitesync status
```

Muestra el sitio activo y la configuración de cada entorno (host, protocolo, usuario, ruta remota).

## Atajos

El entorno y la carpeta se pueden pasar en cualquier orden, o solo uno de los dos:

```powershell
sitesync dev stage              # stage, carpeta activa
sitesync upload otro-sitio      # entorno activo, otra carpeta
sitesync upload live fedtraining3
```

## Si algo falla

| Mensaje | Qué pasa |
|---|---|
| `sitesync : The term 'sitesync' is not recognized` | Estás en otra máquina, o se perdió el enlace. Corre `npm link` dentro de la carpeta `sitesync`, o usa `node src/cli.js ...` |
| `Remote folder /stage/x does not exist` | El nombre de la carpeta está mal, o es el entorno equivocado (`live` cuelga de `/WebSites`, `stage` de `/stage`) |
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
│   └── live/<sitio>/     copia local de live
└── src/                  el código
```

Dentro de cada sitio hay dos archivos de control que no se tocan a mano: `.sitesync-manifest.json` (qué había la última vez que sincronizaste, para saber qué subir) y `.sitesync-remote.json` (qué hay en el servidor, para saber qué bajar).
