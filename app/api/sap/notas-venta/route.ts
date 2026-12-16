
import { NextResponse } from "next/server";
import Papa from "papaparse";

const URL_NOTAS_VENTA =
  "https://docs.google.com/spreadsheets/d/e/2PACX-1vR2dwvhSGvvFFPBiRxUgF8Q99HkWJlyoFKLDo6Mmu4HvCH_hJtdyV_7WTrOjkUp6u0pMyAOf543M1UE/pub?output=csv";

function normalize(val: string) {
  return String(val ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[^\w_]/g, "")
    .replace(/^_+|_+$/g, "");
}

function normalizarEstado(value: unknown) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();
}

function toNumber(value: unknown) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }

  let limpio = String(value ?? "")
    .trim()
    .replace(/\s/g, "");

  if (!limpio) return 0;

  if (limpio.includes(",")) {
    limpio = limpio
      .replace(/\./g, "")
      .replace(",", ".");
  }

  const n = Number(limpio);

  return Number.isFinite(n) ? n : 0;
}

function parseFechaChile(value: any) {
  const s = String(value ?? "").trim();

  if (!s) return null;

  const parts = s.split(/[\/\-]/);

  if (parts.length !== 3) return null;

  const [dd, mm, yyyy] = parts.map(Number);

  if (!dd || !mm || !yyyy) return null;

  const fecha = new Date(yyyy, mm - 1, dd);

  fecha.setHours(0, 0, 0, 0);

  return fecha;
}

function validarApiKey(req: Request) {
  const apiKey = req.headers.get("x-api-key")?.trim();

  const expected =
    process.env.SPARTANONE_API_KEY?.trim();

  return Boolean(
    apiKey && expected && apiKey === expected
  );
}

export async function GET(req: Request) {
  try {
    // ==========================================
    // 1. SEGURIDAD
    // ==========================================

    if (!validarApiKey(req)) {
      return NextResponse.json(
        { ok: false, error: "No autorizado" },
        { status: 401 }
      );
    }

    // ==========================================
    // 2. LEER GOOGLE SHEETS
    // ==========================================

    const res = await fetch(URL_NOTAS_VENTA, {
      cache: "no-store",
    });

    if (!res.ok) {
      throw new Error(
        "No se pudo obtener el CSV de notas de venta"
      );
    }

    const text = await res.text();

    const parsed = Papa.parse(text, {
      header: true,
      skipEmptyLines: true,
    });

    if (!parsed.meta.fields) {
      throw new Error(
        "No se detectaron cabeceras en notas de venta"
      );
    }

    const headers =
      parsed.meta.fields.map(normalize);

    // IntegrarSAP es obligatorio para el integrador.
    // EstadoCobranza es solamente informativo.

    if (!headers.includes("integrarsap")) {
      throw new Error(
        "No se encontró la columna IntegrarSAP"
      );
    }

    const rows = (parsed.data as any[]).map((row) => {
      const obj: any = {};

      headers.forEach((h, i) => {
        const original =
          parsed.meta.fields?.[i] ?? "";

        obj[h] = (row[original] ?? "")
          .toString()
          .trim();
      });

      return obj;
    });

    // ==========================================
    // 3. RANGO DE FECHAS
    // ==========================================
    //
    // SI: conserva el rango habitual.
    // NO: sin límite de antigüedad.
    // ==========================================

    const hoy = new Date();

    hoy.setHours(0, 0, 0, 0);

    const hace3Dias = new Date(hoy);

    hace3Dias.setDate(hoy.getDate() - 3);

    // ==========================================
    // 4. AGRUPAR NOTAS DE VENTA COMPLETAS
    // ==========================================

    const agrupadas: Record<string, any> =
      Object.create(null);

    for (const r of rows) {
      const numeroNV = r.numero_nv ?? "";
      const codigoCliente = r.codigo_cliente ?? "";
      const rut = r.rut ?? "";
      const cliente = r.cliente ?? "";
      const ejecutivo = r.ejecutivo ?? "";

      if (!numeroNV) continue;

      const claveNV = [
        numeroNV,
        codigoCliente || rut || cliente,
        ejecutivo,
      ].join("__");

      const integrarSAP =
        normalizarEstado(r.integrarsap);

      const estadoCobranza =
        normalizarEstado(r.estadocobranza);

      if (!agrupadas[claveNV]) {
        agrupadas[claveNV] = {
          claveNV,
          numeroNV,

          fecha: r.fecha ?? "",

          fechaEntrega: String(
            r.fecha_entrega ?? ""
          ).trim(),

          ordenCompraCliente: String(
            r.orden_compra_cliente ?? ""
          ).trim(),

          cliente,
          rut,
          codigoCliente,
          ejecutivo,

          direccion: r.direccion ?? "",

          correoEjecutivo:
            r.correo_ejecutivo ?? "",

          comentarios: r.comentarios ?? "",

          subtotal: toNumber(r.subtotal),

          total: toNumber(r.total),

          emailCol: r.email_col ?? "",

          estadoIntegracion: "PENDIENTE",

          // Campos de Cobranzas.

          integrarSAP,

          estadoCobranza,

          // Control interno de consistencia.

          _datosConsistentes: true,

          lineas: [],
        };
      }

      const nv = agrupadas[claveNV];

      // ========================================
      // 5. VALIDAR CONSISTENCIA DE LA NV
      // ========================================
      //
      // SI y NO son valores válidos.
      //
      // El endpoint no decide si la NV
      // se integra a SAP.
      //
      // Solo verifica que todas las líneas
      // tengan el mismo valor de IntegrarSAP.
      //
      // EstadoCobranza es informativo.
      // ========================================

      const valorIntegracionValido =
        integrarSAP === "SI" ||
        integrarSAP === "NO";

      if (
        !valorIntegracionValido ||
        integrarSAP !== nv.integrarSAP ||
        String(r.fecha ?? "") !== nv.fecha
      ) {
        nv._datosConsistentes = false;
      }

      // ========================================
      // 6. INCORPORAR PRODUCTOS
      // ========================================

      nv.lineas.push({
        codigo: r.codigo ?? "",

        descripcion: r.descripcion ?? "",

        kg: toNumber(r.kg),

        cantidad: toNumber(r.cantidad),

        precioBase: toNumber(r.precio_base),

        descuento: toNumber(
          r.desc ??
          r._desc ??
          r.descuento ??
          r.porcentaje_descuento
        ),

        precioVenta: toNumber(r.precio_venta),

        totalItem: toNumber(r.total_item),
      });
    }

    // ==========================================
    // 7. SELECCIONAR NOTAS DE VENTA
    // ==========================================
    //
    // NO: todas las NV sin límite de antigüedad.
    //
    // SI: conserva el rango habitual de fechas.
    //
    // El integrador externo determina el destino
    // de cada nota mediante integrarSAP.
    // ==========================================

    const data = Object.values(agrupadas)
      .filter((nv) => {

        // Excluir notas con datos inconsistentes.

        if (!nv._datosConsistentes) {
          return false;
        }

        // Entregar todas las NV con NO,
        // independientemente de su antigüedad.

        if (nv.integrarSAP === "NO") {
          return true;
        }

        // Las NV con SI mantienen
        // el rango habitual de fechas.

        const fecha = parseFechaChile(nv.fecha);

        if (!fecha || fecha > hoy) {
          return false;
        }

        return fecha >= hace3Dias;
      })
      .map((nv) => {

        // Eliminar control interno de la respuesta.

        const {
          _datosConsistentes,
          ...notaVenta
        } = nv;

        return notaVenta;
      });

    // ==========================================
    // 8. RESPUESTA DEL ENDPOINT
    // ==========================================

    return NextResponse.json({
      ok: true,

      endpoint: "notas-venta",

      source: "google_sheets",

      filtro: "ultimos_3_dias_mas_retenidas",

      desde: hace3Dias.toISOString().slice(0, 10),

      hasta: hoy.toISOString().slice(0, 10),

      count: data.length,

      data,
    });

  } catch (err: any) {
    console.error(
      "Error /api/sap/notas-venta:",
      err
    );

    return NextResponse.json(
      {
        ok: false,

        error: "No se pudo leer Notas de Venta",

        details:
          err?.message || "Error inesperado",
      },
      { status: 500 }
    );
  }
}
