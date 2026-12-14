import { Router } from "express";
import Empresa from "../models/Empresa.js";
import Tenant from "../models/plataforma/Tenant.js";
import { MODULOS, MODULOS_ACTIVABLES } from "../config/modulos.js";
import { asegurarSeries, consultarSeriesNumeracion } from "../services/numeracion.js";
import { METODOS_PAGO_DEFECTO } from "../services/metodos-pago.js";
import { contextoTrasSubida } from "../middleware/empresa.js";
import { requiereRol } from "../middleware/auth.js";
import { tieneRestricciones, empresaParaRestringido } from "../config/permisos.js";
import { uploadMemoria, guardarSubida, borrarSubida } from "../middleware/upload.js";

const router = Router();

// Rellena el catálogo de métodos de pago si la empresa aún no tiene (migración).
function asegurarMetodosPago(obj) {
  if (!Array.isArray(obj.metodosPago) || obj.metodosPago.length === 0) {
    obj.metodosPago = METODOS_PAGO_DEFECTO.map((m) => ({ ...m }));
  }
  return obj.metodosPago;
}

const TIPOS_LOGO = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" };

async function borrarLogosAnteriores(empresa) {
  if (!empresa?.logoUrl) return;
  await borrarSubida(empresa.logoUrl).catch(() => {});
}

router.get("/", async (req, res, next) => {
  try {
    const empresa = await Empresa.findOne();
    if (!empresa) return res.status(404).json({ error: "No hay empresa configurada" });
    const obj = empresa.toObject();
    asegurarSeries(obj); // decora sin guardar: series migradas al vuelo
    asegurarMetodosPago(obj); // ídem con los métodos de pago
    // Marca "demo" para que el cliente avise en pantalla (evita meter datos
    // de prueba en una empresa real, y viceversa). Es demo si el tenant tiene
    // ese estado o si su slug lo indica.
    try {
      const tenant = await Tenant.findOne({ slug: req.contextoEmpresa?.slug }).lean();
      const slug = String(tenant?.slug ?? req.contextoEmpresa?.slug ?? "").toLowerCase();
      obj.demo = tenant?.estado === "demo" || slug.startsWith("demo") || slug.includes("demo");
    } catch {
      obj.demo = false;
    }
    // Un usuario con secciones limitadas solo recibe los datos básicos:
    // nada de IBAN, correo, certificado ni configuración fiscal.
    res.json(tieneRestricciones(req.usuario) ? empresaParaRestringido(obj) : obj);
  } catch (err) {
    next(err);
  }
});

router.get("/series", async (req, res, next) => {
  try {
    const empresa = await Empresa.findOne();
    if (!empresa) return res.status(404).json({ error: "No hay empresa configurada" });
    const obj = empresa.toObject();
    asegurarMetodosPago(obj);
    res.json({ ...await consultarSeriesNumeracion(obj), metodosPago: obj.metodosPago });
  } catch (err) {
    next(err);
  }
});

router.get("/series", async (req, res, next) => {
  try {
    const empresa = await Empresa.findOne();
    if (!empresa) return res.status(404).json({ error: "No hay empresa configurada" });
    const obj = empresa.toObject();
    asegurarMetodosPago(obj);
    res.json({ ...await consultarSeriesNumeracion(obj), metodosPago: obj.metodosPago });
  } catch (err) {
    next(err);
  }
});

// Guarda las series de numeración (Sistema → Series).
// Solo administradores: cambiar prefijos/años afecta a la numeración fiscal.
router.put("/series", requiereRol("admin"), async (req, res, next) => {
  try {
    const empresa = await Empresa.findOne();
    if (!empresa) return res.status(404).json({ error: "No hay empresa configurada" });

    const limpiar = (lista, campos) => {
      if (!Array.isArray(lista) || lista.length === 0) {
        throw new Error("Debe haber al menos una serie de cada tipo");
      }
      if (lista.length > 20) throw new Error("Demasiadas series (máx. 20)");
      const nombres = new Set();
      const limpias = lista.map((s) => {
        const nombre = String(s.nombre ?? "").trim().toUpperCase();
        if (!nombre) throw new Error("Todas las series necesitan nombre");
        if (nombre.length > 10) throw new Error(`Serie demasiado larga: ${nombre}`);
        if (nombres.has(nombre)) throw new Error(`Serie repetida: ${nombre}`);
        nombres.add(nombre);
        const out = { nombre, defecto: Boolean(s.defecto) };
        for (const c of campos) {
          const n = Math.trunc(Number(s[c]));
          out[c] = Number.isFinite(n) && n >= 1 ? n : 1;
        }
        return out;
      });
      // Exactamente una serie por defecto.
      const primera = limpias.findIndex((s) => s.defecto);
      limpias.forEach((s, i) => (s.defecto = i === (primera === -1 ? 0 : primera)));
      return limpias;
    };

    let seriesVenta, seriesCompra;
    try {
      seriesVenta = limpiar(req.body.seriesVenta, [
        "proxPresupuesto",
        "proxAlbaran",
        "proxFactura",
      ]);
      seriesCompra = limpiar(req.body.seriesCompra, [
        "proxPresupuesto",
        "proxPedido",
        "proxAlbaran",
      ]);
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
    empresa.seriesVenta = seriesVenta;
    empresa.seriesCompra = seriesCompra;
    // Métodos de pago (opcional en la misma llamada).
    if (req.body.metodosPago !== undefined) {
      try {
        empresa.metodosPago = limpiarMetodosPago(req.body.metodosPago);
      } catch (e) {
        return res.status(400).json({ error: e.message });
      }
    }
    await empresa.save();
    res.json({
      ...await consultarSeriesNumeracion(empresa),
      metodosPago: empresa.metodosPago,
    });
  } catch (err) {
    next(err);
  }
});

// Valida y normaliza la lista de métodos de pago:
// nombre obligatorio y sin duplicados, plazos = días enteros positivos,
// exactamente un método por defecto.
function limpiarMetodosPago(lista) {
  if (!Array.isArray(lista) || lista.length === 0) {
    throw new Error("Debe haber al menos un método de pago");
  }
  if (lista.length > 30) throw new Error("Demasiados métodos de pago (máx. 30)");
  const nombres = new Set();
  const limpios = lista.map((m) => {
    const nombre = String(m.nombre ?? "").trim();
    if (!nombre) throw new Error("Todos los métodos de pago necesitan nombre");
    if (nombre.length > 40) throw new Error(`Método de pago demasiado largo: ${nombre}`);
    const clave = nombre.toLowerCase();
    if (nombres.has(clave)) throw new Error(`Método de pago repetido: ${nombre}`);
    nombres.add(clave);
    const plazos = (Array.isArray(m.plazos) ? m.plazos : [])
      .map((d) => Math.trunc(Number(d)))
      .filter((d) => Number.isFinite(d) && d > 0 && d <= 3650)
      .sort((a, b) => a - b);
    return { nombre, plazos, defecto: Boolean(m.defecto) };
  });
  const primera = limpios.findIndex((m) => m.defecto);
  limpios.forEach((m, i) => (m.defecto = i === (primera === -1 ? 0 : primera)));
  return limpios;
}

// Actualiza datos fiscales y SEPA. Las series y contadores no se tocan aquí.
// Si la instalación aún no tiene empresa (primera configuración del
// asistente), se crea con estos datos.
// Solo administradores: NIF, razón social, IBAN y módulos contratados.
router.put("/", requiereRol("admin"), async (req, res, next) => {
  try {
    let empresa = await Empresa.findOne();
    if (!empresa) empresa = new Empresa();
    const { nombre, nif, telefono, email, direccion, logoUrl, sepa, modulos, moduloInicio, taller, compras } = req.body;
    if (nombre !== undefined) empresa.nombre = nombre;
    if (nif !== undefined) empresa.nif = nif;
    if (telefono !== undefined) empresa.telefono = telefono;
    if (email !== undefined) empresa.email = email;
    if (direccion !== undefined) empresa.direccion = direccion;
    if (logoUrl !== undefined) empresa.logoUrl = logoUrl;
    if (modulos !== undefined) {
      if (!Array.isArray(modulos)) {
        return res.status(400).json({ error: "modulos debe ser una lista" });
      }
      const desconocidos = modulos.filter((m) => !MODULOS[m]);
      const noDisponibles = modulos.filter((m) => MODULOS[m] && !MODULOS[m].disponible);
      if (desconocidos.length > 0) {
        return res.status(400).json({ error: `Sistemas desconocidos: ${desconocidos.join(", ")}` });
      }
      if (noDisponibles.length > 0) {
        return res.status(400).json({
          error: `Sistemas todavía no disponibles: ${noDisponibles.join(", ")}`,
        });
      }

      // Solo se pueden activar módulos contratados en el tenant.
      // El superadmin y la instalación local (bootstrap) pueden configurar libremente.
      const esLocal = req.contextoEmpresa?.slug === "local";
      const esSuperAdmin = !!req.usuario?.superadmin;
      if (!esLocal && !esSuperAdmin) {
        const tenant = await Tenant.findOne({ slug: req.contextoEmpresa.slug }).lean();
        const contratados = tenant?.modulos ?? [];
        const activados = modulos.filter((m) => !empresa.modulos?.includes(m));
        const noContratados = activados.filter((m) => !contratados.includes(m));
        if (noContratados.length > 0) {
          const nombres = noContratados
            .map((m) => MODULOS[m]?.nombre ?? m)
            .join(", ");
          return res.status(403).json({
            error: `No están contratados: ${nombres}. Contacta con FILANEX para ampliar la licencia.`,
          });
        }
      }

      empresa.modulos = modulos.filter((m) => MODULOS_ACTIVABLES.includes(m));
    }
    if (sepa !== undefined) {
      empresa.sepa = {
        iban: sepa.iban?.replace(/\s/g, "").toUpperCase() || undefined,
        idAcreedor: sepa.idAcreedor?.replace(/\s/g, "").toUpperCase() || undefined,
      };
    }
    if (taller !== undefined) {
      const numero = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0);
      empresa.taller = {
        precioHoraChapa: numero(taller.precioHoraChapa),
        precioHoraPintura: numero(taller.precioHoraPintura),
        precioHoraMecanica: numero(taller.precioHoraMecanica),
        festivos: (taller.festivos ?? [])
          .filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(String(f?.fecha ?? "")))
          .map((f) => ({ fecha: f.fecha, nombre: String(f.nombre ?? "").trim().slice(0, 60) })),
      };
    }
    if (compras !== undefined) {
      const margen = Number(compras.margenVentaPct);
      empresa.compras = {
        margenVentaPct: Number.isFinite(margen) && margen >= 0 ? margen : 0,
        margenesPorFamilia: (compras.margenesPorFamilia ?? [])
          .filter((m) => m?.familia?.trim())
          .map((m) => ({
            familia: m.familia.trim(),
            margenPct: Number.isFinite(Number(m.margenPct)) && Number(m.margenPct) >= 0 ? Number(m.margenPct) : 0,
          })),
      };
    }
    // Se valida después de aplicar "modulos": permite activar un sistema y
    // ponerlo como inicio en la misma petición.
    if (moduloInicio !== undefined) {
      const validos = ["panel", "agenda", ...(empresa.modulos ?? [])];
      if (!validos.includes(moduloInicio)) {
        return res.status(400).json({ error: "El sistema de inicio debe ser el panel, la agenda o un sistema activo" });
      }
      empresa.moduloInicio = moduloInicio;
    }
    await empresa.save();
    res.json(empresa);
  } catch (err) {
    next(err);
  }
});

// Catálogo de sistemas (para la pantalla de configuración).
router.get("/modulos", async (req, res) => {
  const esLocal = req.contextoEmpresa?.slug === "local";
  const esSuperAdmin = !!req.usuario?.superadmin;
  let contratados = [];
  if (!esLocal && !esSuperAdmin) {
    const tenant = await Tenant.findOne({ slug: req.contextoEmpresa?.slug }).lean();
    contratados = tenant?.modulos ?? [];
  }
  res.json(
    Object.entries(MODULOS).map(([clave, m]) => ({
      clave,
      ...m,
      contratado: esLocal || esSuperAdmin || contratados.includes(clave),
    }))
  );
});

// Sube el logo de la empresa (PNG, JPG o WEBP, máx. 600 KB). Aparece en los documentos.
// Solo administradores: sale en facturas y documentos oficiales.
router.post("/logo", [requiereRol("admin"), uploadMemoria.single("archivo"), contextoTrasSubida], async (req, res, next) => {
  try {
    const empresa = await Empresa.findOne();
    if (!empresa) return res.status(404).json({ error: "No hay empresa configurada" });
    if (!req.file) return res.status(400).json({ error: "Falta el archivo" });
    const ext = TIPOS_LOGO[req.file.mimetype];
    if (!ext) return res.status(400).json({ error: "Formato no válido: usa PNG, JPG o WEBP" });
    await borrarLogosAnteriores(empresa);
    const logoUrl = await guardarSubida(req, "logos", "logo-empresa");
    empresa.logoUrl = logoUrl;
    await empresa.save();
    res.json({ logoUrl: empresa.logoUrl });
  } catch (err) {
    next(err);
  }
});

// Quita el logo de la empresa. Solo administradores.
router.delete("/logo", requiereRol("admin"), async (req, res, next) => {
  try {
    const empresa = await Empresa.findOne();
    if (!empresa) return res.status(404).json({ error: "No hay empresa configurada" });
    await borrarLogosAnteriores(empresa);
    empresa.logoUrl = undefined;
    await empresa.save();
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
