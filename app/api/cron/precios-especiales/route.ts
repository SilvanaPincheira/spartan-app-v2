import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Resend } from "resend";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const TAMANO_PAGINA = 500;
const TAMANO_LOTE = 100;
const MAX_ANTIGUEDAD_MINUTOS = 30;
const DIA_MS = 86_400_000;

type RegistroVencimiento = {
  codigoSN: string;
  nombreSN: string;
  articulo: string;
  descripcion: string;
  precioEspecial: number;
  fechaVencimiento: string;
  diasRestantes: number;
  ejecutivo: string;
  correoEjecutivo: string;
};

type PrecioSap = {
  codigo_cliente: string;
  nombre_cliente: string | null;
  codigo_articulo: string;
  descripcion_articulo: string | null;
  precio_especial: number;
  fecha_vencimiento: string;
};

type ClienteAutorizado = {
  nombre: string;
  correo: string;
  ejecutivo: string;
};

function respuesta(data: object, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function fechaChile(ahora = new Date()): string {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santiago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(ahora);
  const parte = (tipo: string) =>
    partes.find((p) => p.type === tipo)?.value ?? "";
  return [parte("year"), parte("month"), parte("day")].join("-");
}

function fechaCalendarioMs(fecha: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
    throw new Error("Fecha SAP inválida");
  }
  const ms = Date.parse(fecha + "T00:00:00Z");
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== fecha) {
    throw new Error("Fecha SAP inválida");
  }
  return ms;
}

function sumarDias(fecha: string, dias: number) {
  return new Date(fechaCalendarioMs(fecha) + dias * DIA_MS)
    .toISOString()
    .slice(0, 10);
}

function money(value: number) {
  return Number(value || 0).toLocaleString("es-CL", {
    style: "currency",
    currency: "CLP",
    maximumFractionDigits: 2,
  });
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizarCorreo(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function correoValido(correo: string): boolean {
  return /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(correo);
}

async function ultimaSincronizacion(db: SupabaseClient): Promise<string | null> {
  const { data, error } = await db
    .from("precios_especiales")
    .select("sincronizado_en")
    .eq("presente_sap", true)
    .order("sincronizado_en", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data?.sincronizado_en ?? null;
}

function sincronizacionVigente(sync: string | null): sync is string {
  if (!sync) return false;
  const minutos = (Date.now() - Date.parse(sync)) / 60000;
  return Number.isFinite(minutos) && minutos >= 0 &&
    minutos <= MAX_ANTIGUEDAD_MINUTOS;
}

// Ejecutivos activos y sus correspondencias SAP validadas.
async function leerAutorizaciones(db: SupabaseClient) {
  const ejecutivos = new Map<string, string>();
  const correspondencias = new Map<string, Set<number>>();

  for (let desde = 0; ; desde += TAMANO_PAGINA) {
    const { data, error } = await db
      .from("ejecutivos")
      .select("id,nombre,email")
      .eq("activo", true)
      .order("id", { ascending: true })
      .range(desde, desde + TAMANO_PAGINA - 1);
    if (error) throw error;

    for (const row of data ?? []) {
      const correo = normalizarCorreo(row.email);
      if (!correoValido(correo) || !row.nombre) continue;
      if (ejecutivos.has(correo)) {
        throw new Error("Existe un correo duplicado entre ejecutivos activos");
      }
      ejecutivos.set(correo, row.nombre);
    }
    if (!data || data.length < TAMANO_PAGINA) break;
  }

  for (let desde = 0; ; desde += TAMANO_PAGINA) {
    const { data, error } = await db
      .from("ejecutivos_correspondencias")
      .select("email_ejecutivo,slpcode")
      .eq("validado", true)
      .order("email_ejecutivo", { ascending: true })
      .order("slpcode", { ascending: true })
      .range(desde, desde + TAMANO_PAGINA - 1);
    if (error) throw error;

    for (const row of data ?? []) {
      const correo = normalizarCorreo(row.email_ejecutivo);
      if (!ejecutivos.has(correo) || !Number.isInteger(row.slpcode)) continue;
      if (!correspondencias.has(correo)) {
        correspondencias.set(correo, new Set<number>());
      }
      correspondencias.get(correo)!.add(row.slpcode);
    }
    if (!data || data.length < TAMANO_PAGINA) break;
  }
  return { ejecutivos, correspondencias };
}

// Solo próximos a vencer, tal como el cron original (no vencidos ni sin fecha).
async function leerPrecios(db: SupabaseClient, sync: string, hoy: string) {
  const precios: PrecioSap[] = [];
  const limite = sumarDias(hoy, 60);

  for (let desde = 0; ; desde += TAMANO_PAGINA) {
    const { data, error } = await db
      .from("precios_especiales")
      .select("codigo_cliente,nombre_cliente,codigo_articulo,descripcion_articulo,precio_especial,fecha_vencimiento")
      .eq("presente_sap", true)
      .eq("sincronizado_en", sync)
      .gte("fecha_vencimiento", hoy)
      .lte("fecha_vencimiento", limite)
      .order("codigo_cliente", { ascending: true })
      .order("codigo_articulo", { ascending: true })
      .range(desde, desde + TAMANO_PAGINA - 1);
    if (error) throw error;

    precios.push(...((data ?? []) as PrecioSap[]));
    if (!data || data.length < TAMANO_PAGINA) break;
  }
  return precios;
}

// La asignación del correo se obtiene de clientes_sn, no del nombre del
// vendedor en precios ni de una planilla. Mismo criterio que la Nota de Venta.
async function leerClientesAutorizados(
  db: SupabaseClient,
  precios: PrecioSap[],
  ejecutivos: Map<string, string>,
  correspondencias: Map<string, Set<number>>
) {
  const clientes = new Map<string, ClienteAutorizado>();
  const codigos = [...new Set(precios.map((p) => p.codigo_cliente))];

  for (let i = 0; i < codigos.length; i += TAMANO_LOTE) {
    const lote = codigos.slice(i, i + TAMANO_LOTE);

    for (let desde = 0; ; desde += TAMANO_PAGINA) {
      const { data, error } = await db
        .from("clientes_sn")
        .select("codigo_cliente,nombre_cliente,email_ejecutivo,slpcode")
        .eq("activo", true)
        .in("codigo_cliente", lote)
        .order("codigo_cliente", { ascending: true })
        .range(desde, desde + TAMANO_PAGINA - 1);
      if (error) throw error;

      for (const row of data ?? []) {
        const correo = normalizarCorreo(row.email_ejecutivo);
        const ejecutivo = ejecutivos.get(correo);
        if (
          !ejecutivo ||
          !correspondencias.get(correo)?.has(row.slpcode)
        ) continue;

        clientes.set(row.codigo_cliente, {
          nombre: row.nombre_cliente ?? "",
          correo,
          ejecutivo,
        });
      }
      if (!data || data.length < TAMANO_PAGINA) break;
    }
  }
  return clientes;
}

function agruparPrecios(
  precios: PrecioSap[],
  clientes: Map<string, ClienteAutorizado>,
  hoy: string
) {
  const agrupados = new Map<string, RegistroVencimiento[]>();
  let omitidos = 0;

  for (const p of precios) {
    const cliente = clientes.get(p.codigo_cliente);
    if (!cliente) {
      omitidos++;
      continue;
    }

    const diasRestantes =
      (fechaCalendarioMs(p.fecha_vencimiento) - fechaCalendarioMs(hoy)) / DIA_MS;
    if (diasRestantes < 0 || diasRestantes > 60) continue;

    const precioEspecial = Number(p.precio_especial);
    if (!Number.isFinite(precioEspecial)) {
      throw new Error("Precio SAP inválido");
    }

    const registro: RegistroVencimiento = {
      codigoSN: p.codigo_cliente,
      nombreSN: cliente.nombre || p.nombre_cliente || "",
      articulo: p.codigo_articulo,
      descripcion: p.descripcion_articulo ?? "",
      precioEspecial,
      fechaVencimiento: p.fecha_vencimiento.split("-").reverse().join("-"),
      diasRestantes,
      ejecutivo: cliente.ejecutivo,
      correoEjecutivo: cliente.correo,
    };
    if (!agrupados.has(cliente.correo)) agrupados.set(cliente.correo, []);
    agrupados.get(cliente.correo)!.push(registro);
  }

  for (const registros of agrupados.values()) {
    registros.sort((a, b) =>
      a.diasRestantes - b.diasRestantes ||
      a.codigoSN.localeCompare(b.codigoSN) ||
      a.articulo.localeCompare(b.articulo)
    );
  }

  return { agrupados, omitidos };
}

function construirHtml(
  ejecutivo: string,
  registros: RegistroVencimiento[]
) {
  const filas = registros
    .map(
      (registro) => `
        <tr>
          <td style="padding:8px;border:1px solid #ddd;">
            ${escapeHtml(registro.nombreSN)}
          </td>

          <td style="padding:8px;border:1px solid #ddd;">
            ${escapeHtml(registro.codigoSN)}
          </td>

          <td style="padding:8px;border:1px solid #ddd;">
            ${escapeHtml(registro.articulo)}
          </td>

          <td style="padding:8px;border:1px solid #ddd;">
            ${escapeHtml(registro.descripcion)}
          </td>

          <td style="padding:8px;border:1px solid #ddd;text-align:right;">
            ${money(registro.precioEspecial)}
          </td>

          <td style="padding:8px;border:1px solid #ddd;text-align:center;">
            ${escapeHtml(registro.fechaVencimiento)}
          </td>

          <td style="padding:8px;border:1px solid #ddd;text-align:center;">
            ${registro.diasRestantes}
          </td>
        </tr>
      `
    )
    .join("");

  return `
    <div style="font-family:Arial,sans-serif;color:#222;">
      <p>Hola ${escapeHtml(ejecutivo || "Ejecutivo")},</p>

      <p>
        Tienes <strong>${registros.length}</strong>
        precio(s) especial(es) que vencen dentro de los
        próximos 60 días.
      </p>

      <p>
        Debes revisarlos y solicitar su regularización antes
        de la fecha de vencimiento.
      </p>

      <p>
        Una vez vencidos, SpartanOne bloqueará la emisión de la
        Nota de Venta que incluya ese precio especial hasta
        que se regularice en SAP.
      </p>

      <table
        style="border-collapse:collapse;width:100%;font-size:12px;"
      >
        <thead>
          <tr style="background:#f4f4f5;">
            <th style="padding:8px;border:1px solid #ddd;text-align:left;">
              Cliente
            </th>

            <th style="padding:8px;border:1px solid #ddd;text-align:left;">
              Código SN
            </th>

            <th style="padding:8px;border:1px solid #ddd;text-align:left;">
              Artículo
            </th>

            <th style="padding:8px;border:1px solid #ddd;text-align:left;">
              Descripción
            </th>

            <th style="padding:8px;border:1px solid #ddd;text-align:right;">
              Precio especial
            </th>

            <th style="padding:8px;border:1px solid #ddd;text-align:center;">
              Vencimiento
            </th>

            <th style="padding:8px;border:1px solid #ddd;text-align:center;">
              Días
            </th>
          </tr>
        </thead>

        <tbody>
          ${filas}
        </tbody>
      </table>

      <p style="margin-top:20px;color:#666;font-size:12px;">
        Mensaje automático de SpartanOne.
      </p>
    </div>
  `;
}


export async function GET(request: NextRequest) {
  try {
    // El cron conserva su URL y autenticación existente.
    // Si CRON_SECRET falta, se rechaza cualquier solicitud.
    const secret = process.env.CRON_SECRET;
    if (!secret || request.headers.get("authorization") !== "Bearer " + secret) {
      return respuesta({ ok: false, error: "No autorizado" }, 401);
    }

    // Simulación segura: calcula destinatarios y totales, pero no envía correos.
    const dryRun = request.nextUrl.searchParams.get("dryRun") === "true";
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error("Falta configuración de Supabase");

    const db = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const sync = await ultimaSincronizacion(db);
    if (!sincronizacionVigente(sync)) {
      return respuesta({
        ok: false,
        error: "Precios especiales sin sincronización reciente; no se envió ningún correo.",
      }, 503);
    }

    const hoy = fechaChile();
    const { ejecutivos, correspondencias } = await leerAutorizaciones(db);
    const precios = await leerPrecios(db, sync, hoy);
    const clientes = await leerClientesAutorizados(db, precios, ejecutivos, correspondencias);
    const { agrupados, omitidos } = agruparPrecios(precios, clientes, hoy);

    // No enviar un informe incompleto si cambió el snapshot durante la lectura.
    const syncFinal = await ultimaSincronizacion(db);
    if (syncFinal !== sync || !sincronizacionVigente(syncFinal)) {
      return respuesta({
        ok: false,
        error: "Los precios se están sincronizando; no se envió ningún correo. Reintentar.",
      }, 503);
    }

    const grupos = [...agrupados.entries()].sort(([a], [b]) => a.localeCompare(b));
    const totalAlertas = grupos.reduce((n, [, registros]) => n + registros.length, 0);

    const base = {
      source: "supabase",
      ultimaSincronizacion: sync,
      ejecutivos: grupos.length,
      totalAlertas,
      omitidosSinCarteraValidada: omitidos,
    };

    if (dryRun) {
      return respuesta({
        ok: true,
        dryRun: true,
        ...base,
        resultados: grupos.map(([correo, registros]) => ({
          correo,
          total: registros.length,
          enviado: false,
          detalle: "Simulación: no se envió correo",
        })),
      });
    }

    if (!grupos.length) {
      return respuesta({ ok: true, dryRun: false, ...base, resultados: [] });
    }

    const resendApiKey = process.env.RESEND_API_KEY;
    if (!resendApiKey) throw new Error("Falta RESEND_API_KEY");
    const resend = new Resend(resendApiKey);

    // Envío exclusivo de alertas. NO utiliza /api/send-notaventa:
    // esa ruta exige un PDF y agrega destinatarios de SAC.
    const resultados: {
      correo: string;
      total: number;
      enviado: boolean;
      detalle: string;
    }[] = [];

    for (const [correo, registros] of grupos) {
      if (resultados.length) {
        // Separar envíos para reducir el riesgo de alcanzar el límite del proveedor.
        await new Promise<void>((resolve) => setTimeout(resolve, 650));
      }

      try {
        const { data, error } = await resend.emails.send({
          from: "SpartanOne — Alertas de precios <no-reply@spartan.cl>",
          to: [correo],
          replyTo: "no-reply@spartan.cl",
          subject: "Precios especiales próximos a vencer",
          html: construirHtml(registros[0].ejecutivo, registros),
        }, {
          // Resend retiene la clave durante 24 horas; evita repetir el
          // mismo informe diario si el cron se ejecuta nuevamente.
          idempotencyKey: "precios-especiales/" + hoy + "/" + correo,
        });

        if (error || !data?.id) {
          resultados.push({
            correo,
            total: registros.length,
            enviado: false,
            detalle: error?.message ?? "Resend no confirmó el envío",
          });
        } else {
          resultados.push({
            correo,
            total: registros.length,
            enviado: true,
            detalle: "OK",
          });
        }
      } catch (error) {
        resultados.push({
          correo,
          total: registros.length,
          enviado: false,
          detalle: error instanceof Error ? error.message : "Error de envío",
        });
      }
    }

    const fallidos = resultados.filter((r) => !r.enviado).length;

    return respuesta({
      ok: fallidos === 0,
      dryRun: false,
      ...base,
      enviados: resultados.length - fallidos,
      fallidos,
      resultados,
    }, fallidos ? 502 : 200);
  } catch (error: unknown) {
    console.error("Error cron precios especiales:", error);
    return respuesta({
      ok: false,
      error: "No se pudo ejecutar el proceso de alertas de precios",
    }, 500);
  }
}

