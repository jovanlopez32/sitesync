# sitesync — guía rápida

Tres comandos: `init` baja un sitio, `dev` lo sirve en local con recarga automática, `upload` sube solo lo que cambiaste.

Todos se corren **desde la carpeta `sitesync`**, con `node src/cli.js` adelante.

```powershell
cd "C:\Users\jorge.linan\OneDrive - LeadVenture\Documents\sitesync\sitesync"
```

> **Ojo:** `sitesync dev` a secas **no funciona** todavía — ese nombre no existe en el PATH. Es `node src/cli.js dev`. Si quieres el nombre corto, corre `npm link` una sola vez dentro de esta carpeta y a partir de ahí `sitesync dev` sirve desde cualquier lado.

## 1. Bajar un sitio

```powershell
node src/cli.js init stage fedtraining3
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

## 2. Trabajar en vivo

```powershell
node src/cli.js dev
```

Abre `http://localhost:3000`. Guardas un archivo y el navegador se recarga; si es `.css`, recarga solo el estilo y no pierdes el scroll. `Ctrl+C` para salir.

**Esto no ejecuta ASP.** Los sitios de ARI son Classic ASP, así que `index.asp` llega al navegador tal cual, con los `<!--#include-->` sin resolver, y se ve casi vacío. Sirve para CSS, LESS, JS e imágenes; para ver la página armada, hay que verla en el servidor.

## 3. Subir los cambios

```powershell
node src/cli.js upload
```

Sube **solo** lo que cambió desde la última sincronización, comparando hashes. Si no cambiaste nada, dice `Nothing to upload.`

Subir a **live** siempre pide confirmación, y ahí el default es `N`:

```
This uploads to PRODUCTION. Continue? (y/N)
```

## 4. Ver cómo está todo

```powershell
node src/cli.js status
```

Muestra el sitio activo y la configuración de cada entorno (host, protocolo, usuario, ruta remota).

## Atajos

Una vez que hay sitio activo, `dev` y `upload` no necesitan argumentos. Para cambiar de sitio o entorno sin reescribir todo:

```powershell
node src/cli.js dev stage              # stage, carpeta activa
node src/cli.js upload otro-sitio      # entorno activo, otra carpeta
node src/cli.js upload live fedtraining3
```

## Si algo falla

| Mensaje | Qué pasa |
|---|---|
| `sitesync : The term 'sitesync' is not recognized` | Falta el `node src/cli.js` adelante, o corre `npm link` una vez |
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
