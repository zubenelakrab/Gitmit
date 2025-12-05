# Gitmit

CLI para generar mensajes de commit usando **StarCoder2 3B ejecutado localmente**.

No requiere API keys ni conexión a internet (después de descargar el modelo).

## Requisitos

- Node.js >= 18
- ~6GB de espacio en disco (para el modelo)
- RAM: 8GB mínimo, 16GB recomendado
- GPU (opcional): WebGPU compatible para aceleración

## Instalación

```bash
# Clonar e instalar
git clone <repo>
cd gitmit
npm install
npm run build

# Instalar globalmente
npm link
```

## Uso

```bash
# Añade archivos al staging
git add .

# Genera mensaje y hace commit (auto-detecta GPU/CPU)
gitmit

# Forzar uso de CPU
gitmit --cpu

# Forzar uso de GPU (WebGPU)
gitmit --gpu

# Solo analiza sin hacer commit
gitmit analyze

# Commit directo sin confirmación
gitmit commit -y

# Editar mensaje antes de commit
gitmit commit -e

# Ver configuración
gitmit config show
```

## Comandos

| Comando | Descripción |
|---------|-------------|
| `gitmit` | Analiza staged, genera mensaje, confirma y hace commit |
| `gitmit --cpu` | Forzar inferencia en CPU |
| `gitmit --gpu` | Forzar inferencia en GPU (WebGPU) |
| `gitmit commit -y` | Commit sin confirmación |
| `gitmit commit -e` | Abre editor para modificar mensaje |
| `gitmit commit -d` | Dry-run, solo muestra mensaje |
| `gitmit analyze` | Solo analiza y muestra mensaje |
| `gitmit config set` | Configura dispositivo por defecto |
| `gitmit config show` | Muestra configuración actual |
| `gitmit config reset` | Elimina configuración |

## Primera Ejecución

La primera vez que ejecutes `gitmit`, descargará el modelo StarCoder2 3B (~6GB).
El modelo se guarda en `.cache/models/` del directorio actual.

```bash
$ gitmit
🤖 Descargando modelo bigcode/starcoder2-3b...
   Descargando model.safetensors: 45.2%
   ...
```

Las ejecuciones posteriores cargarán el modelo desde caché.

## CPU vs GPU

| Dispositivo | Velocidad | Requisitos |
|-------------|-----------|------------|
| CPU | ~30-60s | 8GB+ RAM |
| GPU | ~5-15s | WebGPU compatible, 6GB+ VRAM |

Para verificar si tienes WebGPU disponible:
```bash
# En Node.js con @xenova/transformers se usa ONNX Runtime
# GPU requiere CUDA en Linux/Windows o Metal en macOS
```

## Formato de Commits

Gitmit genera mensajes siguiendo [Conventional Commits](https://conventionalcommits.org):

```
type(scope): descripción corta

Descripción detallada del cambio.
```

Tipos soportados:
- `feat`: Nueva funcionalidad
- `fix`: Corrección de bug
- `docs`: Documentación
- `style`: Formato (sin cambios de código)
- `refactor`: Refactorización
- `perf`: Mejora de rendimiento
- `test`: Tests
- `build`: Sistema de build
- `ci`: CI/CD
- `chore`: Tareas de mantenimiento

## Estructura del Proyecto

```
gitmit/
├── src/
│   ├── index.ts           # CLI entry point
│   ├── commands/
│   │   ├── commit.ts      # Comando de commit
│   │   └── config.ts      # Gestión de configuración
│   ├── lib/
│   │   └── starcoder.ts   # Inferencia local con Transformers.js
│   └── utils/
│       └── git.ts         # Operaciones git
├── dist/                  # Código compilado
└── .cache/models/         # Modelos descargados
```

## Licencia

MIT
