import "dotenv/config";
import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connectDB } from "./config/db.js";
import apiRouter from "./routes/index.js";
import uploadsRouter from "./routes/uploads.js";
import whatsappWebhook from "./routes/whatsapp-webhook.js";
import backupsAgente from "./routes/backups-agente.js";
import { iniciarReintentoVerifactu } from "./services/verifactu-reintento.js";
import { iniciarSondeoCorreosCampanas } from "./services/energia-correo.js";
import { iniciarColaWhatsApp } from "./services/whatsapp-cola.js";
import { iniciarCopiasSeguridad } from "./services/backup.js";
import { iniciarVigilanciaIa, estadoSaludIa } from "./services/ia-salud.js";
import { asegurarTareaCopiaWindows, asegurarArranqueWindows } from "./services/backup-tarea.js";

import { cerrarPoolPdf } from "./services/pdfRenderer.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Red de seguridad: un error no capturado en una tarea de fondo (IMAP,
// IA, WhatsApp...) no debe tirar toda la API. Se registra y se sigue.
process.on("uncaughtException", (e) => {
  console.error("[uncaughtException] (controlado, el servidor sigue en marcha):", e?.stack || e);
});
process.on("unhandledRejection", (e) => {
  console.error("[unhandledRejection] (controlado, el servidor sigue en marcha):", e?.stack || e);
});

const app = express();

// Cabeceras de seguridad en todas las respuestas (equivalente a helmet
// sin añadir dependencias): anti-clickjacking, anti-sniffing de MIME y
// política de referidos. La app es una SPA propia, no se incrusta en iframes.
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
  next();
});

// Detrás de Nginx (producción): sin esto Express ve siempre la IP del proxy
// (127.0.0.1) y el rate limiting agruparía a TODOS los clientes en el mismo
// cupo, de forma que un usuario podría bloquear el login de los demás.
app.set("trust proxy", 1);

// CORS restringido al frontend permitido y orígenes locales.
const permitidos = new Set([
  process.env.FRONTEND_URL,
  "http://localhost:4700",
  "http://localhost:5173",
  "http://127.0.0.1:4700",
  "http://127.0.0.1:5173",
].filter(Boolean));
app.use(cors({
  origin(origin, cb) {
    if (!origin || permitidos.has(origin)) return cb(null, true);
    const error = new Error("Origen no permitido");
    error.status = 403;
    cb(error);
  },
  credentials: true,
}));

app.use(express.json({
  limit: "2mb",
  verify(req, res, buffer) {
    if (req.originalUrl.startsWith("/api/whatsapp/webhook")) req.rawBody = Buffer.from(buffer);
  },
}));

app.use("/api/whatsapp/webhook", whatsappWebhook);
app.use("/api/backups-agente", backupsAgente);

// Rate limiting: protege login, bootstrap y la API en general.
const limitadorAuth = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiados intentos. Espera unos minutos." },
});
const limitadorApi = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minuto
  max: process.env.STRESS_TEST === "true" ? 100000 : Number(process.env.API_RATE_LIMIT_MAX) || 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiadas peticiones. Ralentiza un poco." },
});

// Archivos: el backend actúa como proxy frente a S3/R2 o disco local.
// El router sirve tanto /uploads/* como /cert/*.
app.use(uploadsRouter);

// Health check: debe responder incluso cuando se sirve el frontend compilado.
// `entorno` permite al cliente avisar cuando no está en producción (local o
// pruebas), para que nadie trabaje por error sobre datos que no son reales.
const responderHealth = (req, res) => {
  // "ia" refleja la última comprobación del vigilante (arranque o diaria):
  // ok / error / pendiente (aún no se ha probado). Un vigilante externo puede
  // alertar buscando "ia":"error".
  const ia = estadoSaludIa();
  res.json({
    ok: true,
    servicio: "nexospro-api",
    version: "0.1.0",
    entorno: process.env.ENTORNO || "local",
    ia: ia.ok === null ? "pendiente" : ia.ok ? "ok" : "error",
  });
};
app.get("/health", responderHealth);
app.get("/api/health", responderHealth);

// Versión del cliente compilado: el hash del bundle principal que se está
// sirviendo. La app lo consulta para avisar al usuario cuando hay un
// despliegue nuevo, aunque lleve días con la aplicación abierta.
let versionBuildCache = { t: 0, build: "dev" };
app.get("/api/version", (req, res) => {
  try {
    if (Date.now() - versionBuildCache.t > 30000) {
      const html = fs.readFileSync(
        path.resolve(__dirname, "../../client/dist/index.html"),
        "utf8",
      );
      const m = html.match(/\/assets\/index-([A-Za-z0-9_-]+)\.js/);
      versionBuildCache = { t: Date.now(), build: m ? m[1] : "dev" };
    }
  } catch {
    // Sin build del cliente (desarrollo): se responde "dev".
  }
  res.setHeader("Cache-Control", "no-store");
  res.json({ build: versionBuildCache.build });
});

// API protegida por rate limiting general.
app.use("/api", limitadorApi, apiRouter);

// Descarga pública del agente de copia local: el instalador que se le lleva
// al cliente. Solo es un ZIP con un script, sin datos ni claves dentro.
const agenteZip = path.resolve(__dirname, "../agente/filanex-agente-copia.zip");
if (fs.existsSync(agenteZip)) {
  app.get("/agente/filanex-agente-copia.zip", (req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Content-Disposition", "attachment; filename=\"filanex-agente-copia.zip\"");
    res.sendFile(agenteZip);
  });
}

// Producción: la API sirve también el cliente compilado (client/dist).
// Así todo NEXOSPRO corre en un único puerto y un único proceso.
const distDir = path.resolve(__dirname, "../../client/dist");
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir, {
    setHeaders(res, filePath) {
      // El index.html nunca se cachea: así cada recarga trae la última versión
      // (los assets JS/CSS llevan hash y sí se cachean con seguridad).
      // El service worker y el manifiesto tampoco: si el navegador guardase un
      // sw.js viejo, la app se quedaría anclada a una versión anterior.
      const nombre = path.basename(filePath);
      if (nombre === "index.html" || nombre === "sw.js" || nombre === "manifest.webmanifest") {
        res.setHeader("Cache-Control", "no-cache, must-revalidate");
      }
    },
  }));
  app.get(/^\/(?!api\/|uploads\/|cert\/).*/, (req, res) => {
    res.setHeader("Cache-Control", "no-cache, must-revalidate");
    res.sendFile(path.join(distDir, "index.html"));
  });
}

app.use((err, req, res, next) => {
  if (err?.name === "MongooseError") {
    return res.status(503).json({ error: "Base de datos no disponible" });
  }
  // ID malformado en la URL (findById con texto que no es ObjectId):
  // es un error del cliente, no del servidor.
  if (err?.name === "CastError" && err?.kind === "ObjectId") {
    return res.status(400).json({ error: "Identificador no válido" });
  }
  // Subidas demasiado grandes (documentos de clientes, facturas por OCR…):
  // el mensaje genérico de multer es en inglés y poco claro para el usuario.
  if (err?.name === "MulterError") {
    const mensaje =
      err.code === "LIMIT_FILE_SIZE"
        ? "El archivo es demasiado grande: el máximo por archivo es de 30 MB (las fotos pesadas se comprimen solas al subirlas). Si es un PDF escaneado muy pesado, súbelo a menor calidad o en partes."
        : err.code === "LIMIT_FILE_COUNT"
          ? "Demasiados archivos en una sola subida: el máximo es de 6."
          : "No se pudo recibir el archivo. Vuelve a intentarlo.";
    return res.status(413).json({ error: mensaje });
  }
  if (err?.status === 403) {
    return res.status(403).json({ error: err.message });
  }
  // Errores de validación con estado propio (p. ej. líneas de factura
  // absurdas): se devuelve el mensaje claro al usuario, no un 500.
  if (Number.isInteger(err?.status) && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: err.message, ...(err.codigo ? { codigo: err.codigo } : {}), ...(err.candidatos ? { candidatos: err.candidatos } : {}) });
  }
  console.error(err?.stack || err?.message || err);
  res.status(500).json({ error: "Error interno del servidor" });
});

const PORT = process.env.PORT || 4700;
connectDB()
  .then(() => {
    iniciarReintentoVerifactu();
    iniciarSondeoCorreosCampanas();
    iniciarColaWhatsApp();
    iniciarCopiasSeguridad();
    iniciarVigilanciaIa();
    asegurarTareaCopiaWindows();
    asegurarArranqueWindows();
  })
  .finally(() => {
    const server = app.listen(PORT, () => {
      console.log(`NEXOSPRO API escuchando en http://localhost:${PORT}`);
    });

    function cerrar(salir = false) {
      cerrarPoolPdf().finally(() => {
        server.close(() => {
          if (salir) process.exit(0);
        });
      });
    }

    process.on("SIGINT", () => cerrar(true));
    process.on("SIGTERM", () => cerrar(true));
  });
